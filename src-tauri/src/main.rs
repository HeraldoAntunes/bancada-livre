// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Programa do Windows: abre o simulador (o mesmo HTML único do navegador, embutido aqui) numa janela própria do
// WebView2, sem depender do navegador do dia a dia. Não tem rede. Além do localStorage, guarda o circuito em arquivo
// (salvamento.rs) e abre a página de versões pelo botão do Sobre. Aberto de fora da pasta de instalação, oferece se
// instalar (instalacao.rs).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod abertura;
mod instalacao;
#[cfg(all(test, windows))]
mod copias_presas;
mod salvamento;
mod sistema;
#[cfg(all(test, windows))]
mod tabela_de_estados;

use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};
use std::time::Duration;
use tauri::{Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};

/// Pasta dos dados deste usuário: o circuito salvo e os arquivos do WebView2.
struct Dados(PathBuf);

/// O WebView2, sozinho, conversa com servidores da Microsoft (atualização de componentes, telemetria, SmartScreen).
/// O programa não precisa de rede nenhuma: estes argumentos desligam esses serviços e mandam qualquer conexão que
/// sobrar para um proxy que não existe, então nada sai do computador. As três primeiras funções desligadas são as
/// que o Tauri já desliga por padrão.
const SEM_REDE: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,AutofillServerCommunication,\
OptimizationHints,MediaRouter,msEdgeTranslate --disable-background-networking --disable-component-update \
--disable-domain-reliability --disable-sync --no-pings --disable-client-side-phishing-detection \
--proxy-server=http://127.0.0.1:9 --proxy-bypass-list=<-loopback>";

/// O processo principal do WebView2 abre uma conexão com a Microsoft, fora do alcance de SEM_REDE, só quando o
/// arquivo `EBWebView\Local State` do perfil já registra o perfil (bisseção da gestão em 29/10/2026, documentada em
/// WEBVIEW2-REDE.md). Apagar só esse arquivo, só na pasta deste programa, antes de abrir a janela, evita a conexão; os
/// dados da página (localStorage e IndexedDB) ficam em outros arquivos e não são tocados. Sem o arquivo, nada a fazer.
fn sem_conexao_do_perfil(webview: &std::path::Path) {
    let _ = std::fs::remove_file(webview.join("EBWebView").join("Local State"));
}

fn pasta_de_dados() -> PathBuf {
    std::env::var_os("LOCALAPPDATA").map(PathBuf::from).unwrap_or_else(std::env::temp_dir).join("Bancada Livre")
}

#[tauri::command]
fn salvar_circuito(texto: String, recusadas: Option<Vec<String>>, dados: State<Dados>) -> Result<(), String> {
    salvamento::gravar(&dados.0, &texto, &recusadas.unwrap_or_default()).map_err(|e| e.to_string())
}

/// A página pede depois que a pessoa escolheu qual circuito continua (ver `salvamento::migrar`). Só responde `ok` com a
/// migração inteira no disco.
#[tauri::command]
fn migrar_circuitos(texto: String, copias: Vec<serde_json::Value>, reiniciar_revisao: bool, dados: State<Dados>)
    -> Result<serde_json::Value, String> {
    let campo = |c: &serde_json::Value, nome: &str| c.get(nome).and_then(serde_json::Value::as_str).map(str::to_string);
    let pares = copias.iter().map(|c| match (campo(c, "original"), campo(c, "envelope")) {
        (Some(original), Some(envelope)) => Ok(salvamento::Par { original, envelope }),
        _ => Err("cópia sem original ou sem envelope: nada foi mudado".to_string()),
    }).collect::<Result<Vec<_>, _>>()?;
    salvamento::migrar(&dados.0, &texto, &pares, reiniciar_revisao).map_err(|e| e.to_string())?;
    Ok(serde_json::json!({ "ok": true }))
}

/// A página chama quando pintou pela primeira vez: a tela de abertura pode sair (abertura.rs).
#[tauri::command]
fn abertura_pronta() {
    abertura::pagina_pronta();
}

#[tauri::command]
fn ver_versao_nova() {
    sistema::abrir_pagina_versoes();
}

/// Abre a pasta das cópias guardadas no Explorador: só a pessoa apaga o que está lá.
#[tauri::command]
fn abrir_preservadas(dados: State<Dados>) {
    sistema::abrir_pasta(&dados.0.join(salvamento::PRESERVADAS));
}

/// A página chama depois de gravar o circuito pendente (ver `ao_fechar`), com o número da tentativa de fechar. Resposta
/// de uma tentativa que já não vale (a pessoa disse Não, ou houve outro X depois) é ignorada (A-01 da auditoria da
/// 2.2.0-rc.1). Sem número, é o fechamento pedido pela própria página (adiar a recuperação): fecha.
#[tauri::command]
fn fechar(janela: WebviewWindow, tentativa: Option<u64>) {
    if tentativa.is_none_or(|t| FECHAMENTO.responder(t)) {
        let _ = janela.destroy();
    }
}

/// A página chama quando não conseguiu gravar o circuito: a pessoa decide se fecha assim mesmo. Resposta de tentativa
/// que já não vale é ignorada, como em `fechar`.
#[tauri::command]
fn fechar_sem_gravar(janela: WebviewWindow, tentativa: u64) {
    if FECHAMENTO.responder(tentativa) {
        fechar_se_a_pessoa_quiser(&FECHAMENTO, NAO_GRAVOU, perguntar_se_fecha, || { let _ = janela.destroy(); });
    }
}

const NAO_GRAVOU: &str = "O circuito não pôde ser gravado agora, e a última mudança pode se perder se o Bancada Livre \
    fechar.\n\nFechar assim mesmo?\n\nNão: a janela continua aberta. Use Salvar para guardar o circuito num arquivo.";
const DEMOROU: &str = "A gravação do circuito está demorando mais que o normal.\n\nFechar assim mesmo? A última mudança \
    pode se perder.\n\nNão: a janela continua aberta e a gravação segue.";
const SEM_CONFERIR: &str = "Não foi possível conferir se o circuito foi gravado.\n\nFechar assim mesmo? A última \
    mudança pode se perder.\n\nNão: a janela continua aberta. Use Salvar para guardar o circuito num arquivo.";

fn perguntar_se_fecha(texto: &str) -> bool {
    sistema::perguntar(texto, 0x4 | 0x30 | 0x100) == 6      // Sim/Não, alerta, "Não" já escolhido
}

/// Sem a página confirmar que gravou, a janela só fecha se a pessoa disser Sim; com Não, ela fica aberta e um novo X
/// volta a ser atendido. Nunca destrói a janela sem perguntar (auditoria de 30/10/2026, BL-NR-02).
fn fechar_se_a_pessoa_quiser(fechamento: &Fechamento, texto: &str, perguntar: impl FnOnce(&str) -> bool,
    destruir: impl FnOnce()) {
    if perguntar(texto) {
        destruir();
    } else {
        fechamento.cancelar();
    }
}

// Fechar a janela não pode perder trabalho: o X pede à página que espere a gravação em andamento e grave o que faltar,
// e ela responde chamando `fechar` (gravou) ou `fechar_sem_gravar` (não conseguiu: a pessoa decide). Se a página não
// responder em PRAZO_PARA_FECHAR, o programa avisa que a gravação está demorando e a pessoa decide. Mais cliques no X,
// enquanto isso, são ignorados (antes, o segundo clique fechava na hora e a gravação se perdia).
// Cada X que começa a fechar ganha um número, e a página responde com ele: depois de um Não, ou de um X novo, a resposta
// atrasada da tentativa anterior não fecha a janela nem volta a perguntar (A-01 da auditoria da 2.2.0-rc.1).
struct Fechamento(Mutex<EstadoDoFechamento>);

/// Conferir e marcar acontecem juntos, sob a mesma trava, que é solta antes de qualquer pergunta: uma rotina atrasada
/// não volta a marca de uma tentativa antiga (N-01 da auditoria da 2.2.0-rc.2).
struct EstadoDoFechamento {
    /// Há uma tentativa de fechar esperando a página ou a pessoa.
    fechando: bool,
    /// Número da tentativa mais recente.
    tentativa: u64,
    /// Número da última tentativa que a página respondeu.
    respondida: u64,
}

impl EstadoDoFechamento {
    fn vale(&self, t: u64) -> bool { self.fechando && self.tentativa == t && self.respondida != t }
}

impl Fechamento {
    const fn novo() -> Self {
        Self(Mutex::new(EstadoDoFechamento { fechando: false, tentativa: 0, respondida: 0 }))
    }
    fn estado(&self) -> std::sync::MutexGuard<'_, EstadoDoFechamento> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }
    /// Um X: devolve o número da nova tentativa, ou nada se já há uma esperando (o clique é ignorado).
    fn comecar(&self) -> Option<u64> {
        let mut e = self.estado();
        if e.fechando { return None; }
        e.fechando = true;
        e.tentativa += 1;
        Some(e.tentativa)
    }
    /// A tentativa `t` ainda espera resposta.
    fn vale(&self, t: u64) -> bool { self.estado().vale(t) }
    /// Resposta da página à tentativa `t`: `true` só para a tentativa vigente, uma vez.
    fn responder(&self, t: u64) -> bool { self.responder_e(t, || {}) }
    /// `responder`, com `durante` rodando entre conferir e marcar (nos testes, para forçar uma ordem de execução).
    fn responder_e(&self, t: u64, durante: impl FnOnce()) -> bool {
        let mut e = self.estado();
        let ok = e.vale(t);
        durante();
        if ok { e.respondida = t; }
        ok
    }
    /// A pessoa disse Não: a janela fica, nenhuma resposta antiga vale e o próximo X começa outra tentativa.
    fn cancelar(&self) {
        self.estado().fechando = false;
    }
}

static FECHAMENTO: Fechamento = Fechamento::novo();
const PRAZO_PARA_FECHAR: Duration = Duration::from_secs(8);

/// Pede à página que grave e responda com o número da tentativa. Sem a função da página, não dá para saber se gravou:
/// a resposta é `fechar_sem_gravar`, e a pessoa decide.
fn ao_fechar_js(tentativa: u64) -> String {
    format!("Promise.resolve(window.__bancadaAoFechar ? window.__bancadaAoFechar() : false)\
        .catch(() => false).then((gravou) => window.__TAURI__.core.invoke(gravou === true ? 'fechar' : 'fechar_sem_gravar', \
        {{ tentativa: {tentativa} }}))")
}

fn ao_fechar(janela: &tauri::Window, evento: &WindowEvent) {
    let WindowEvent::CloseRequested { api, .. } = evento else { return };
    let Some(pagina) = janela.app_handle().get_webview_window("principal") else { return };
    api.prevent_close();
    // já fechando (esperando a gravação): mais um clique no X é ignorado; se demorar, o programa pergunta no prazo
    let Some(tentativa) = FECHAMENTO.comecar() else { return };
    // não deu nem para pedir à página que grave: a pessoa decide, como quando a gravação falha
    if pagina.eval(ao_fechar_js(tentativa)).is_err() {
        FECHAMENTO.responder(tentativa);
        std::thread::spawn(move || fechar_se_a_pessoa_quiser(&FECHAMENTO, SEM_CONFERIR, perguntar_se_fecha,
            || { let _ = pagina.destroy(); }));
        return;
    }
    std::thread::spawn(move || {
        let inicio = std::time::Instant::now();
        while inicio.elapsed() < PRAZO_PARA_FECHAR {
            if !FECHAMENTO.vale(tentativa) { return; }
            std::thread::sleep(Duration::from_millis(100));
        }
        // a pergunta do prazo toma o lugar da resposta: uma resposta que chegue com ela aberta não abre outra
        if !FECHAMENTO.responder(tentativa) { return; }
        fechar_se_a_pessoa_quiser(&FECHAMENTO, DEMOROU, perguntar_se_fecha, || { let _ = pagina.destroy(); });
    });
}

fn main() {
    sistema::marcar_programa();
    instalacao::comandos();
    // sem WebView2, primeiro tenta o instalador oficial que vem no pacote "para escola sem internet"
    if !sistema::tem_webview2() && !sistema::instalar_webview2_ao_lado() {
        sistema::avisar_sem_webview2();
        return;
    }
    if let instalacao::Seguir::Sair = instalacao::ao_abrir() {
        return;
    }
    let dados = pasta_de_dados();
    // uma janela só por pasta de dados: a segunda abertura traz a primeira para a frente
    if !sistema::janela_unica(&dados, std::time::Duration::from_secs(4)) {
        return;
    }
    // sem pasta para o perfil do WebView2: aviso nosso e saída limpa, antes da tela de abertura e da janela
    if !perfil_da_janela_ok(&dados.join("WebView2")) {
        anotar_erro(&dados, "janela: a pasta do perfil do WebView2 não aceita gravação");
        sistema::avisar_erro(AVISO_PERFIL);
        return;
    }
    // o circuito preso por outro programa: abrir assim mesmo mostraria uma cópia anterior sem ninguém perceber
    while salvamento::principal_preso(&dados, ESPERA_DO_ARQUIVO_PRESO) {
        anotar_erro(&dados, "o arquivo do circuito está preso por outro programa");
        match sistema::perguntar_do_arquivo_preso(ARQUIVO_PRESO) {
            sistema::ArquivoPreso::TentarDeNovo => {}
            sistema::ArquivoPreso::Continuar => break,
            sistema::ArquivoPreso::Fechar => return,
        }
    }
    // a tela de abertura nasce aqui: depois de instalar, desinstalar e da segunda janela (que só traz a primeira para a
    // frente), e antes do WebView2
    abertura::mostrar();
    // todas as cópias do arquivo chegam à página antes de ela carregar, como estão no disco (nada é promovido, copiado
    // ou apagado ao abrir): o simulador confere cada uma e decide pela linhagem, entre elas e o localStorage
    // (o arquivo principal vai à parte só se existir: sem ele, a reserva não pode aparecer na pergunta como principal)
    let inicio = salvamento::para_a_pagina(&dados, |causa| anotar_erro(&dados, causa));
    let webview = dados.join("WebView2");
    // depois de uma queda, o WebView2 da vez anterior pode ter ficado órfão segurando o perfil (ver sistema.rs)
    let orfaos = sistema::encerrar_webview2_orfao(&webview.join("EBWebView"));
    if orfaos > 0 {
        anotar_erro(&dados, &format!("WebView2 órfão de uma queda anterior encerrado ({orfaos})"));
    }
    sem_conexao_do_perfil(&webview);
    registrar_erros_fatais(dados.clone());
    let resultado = tauri::Builder::default()
        .manage(Dados(dados.clone()))
        .invoke_handler(tauri::generate_handler![salvar_circuito, migrar_circuitos, ver_versao_nova, fechar, fechar_sem_gravar,
            abertura_pronta, abrir_preservadas])
        .on_window_event(ao_fechar)
        .setup(move |app| {
            // as tentativas de criar a janela saem da thread de eventos (achado da VM, resto-220): uma thread à parte
            // manda cada uma para lá, com prazo, e espera entre elas; a janela nasce invisível e só aparece pronta
            // (fechar antes da hora derrubava a criação do WebView2 no Giz Livre, 29/10/2026)
            let h = app.handle().clone();
            std::thread::spawn(move || {
                let hc = h.clone();
                let criar: Criar = std::sync::Arc::new(move |tentativa, vez| {
                    let r = ensaio_da_janela(tentativa)
                        .and_then(|()| criar_janela(&hc, &webview, &inicio, janela_visivel_ao_criar(tentativa), vez).map_err(|e| e.to_string()));
                    // vencida, a janela não é desfeita: sem janela nenhuma o programa sairia com o aviso ainda na tela
                    if r.is_err() && !vez.venceu() {
                        if let Some(j) = hc.get_webview_window("principal") { let _ = j.destroy(); }
                    }
                    r
                });
                let hm = h.clone();
                let perfil = dados.join("WebView2").join("EBWebView");
                let r = abrir_com_tentativas(&ESPERAS_DA_JANELA, PRAZO_POR_TENTATIVA,
                    move |tarefa| { let _ = hm.run_on_main_thread(tarefa); }, criar,
                    |tentativa, e| {
                        anotar_erro(&dados, &format!("janela: erro ao criar (tentativa {tentativa}): {e}"));
                        // o WebView2 desta tentativa pode ficar preso ao perfil e estragar as próximas
                        let presos = sistema::encerrar_webview2_deste_programa(&perfil);
                        if presos > 0 { anotar_erro(&dados, &format!("janela: WebView2 da tentativa encerrado ({presos})")); }
                    },
                    |ms| std::thread::sleep(Duration::from_millis(ms)));
                match r {
                    Ok(_) => abertura::janela_pronta(),
                    Err(f) => {
                        if let Falha::NaoVoltou(n) = f {
                            esconder_janela_atrasada();
                            anotar_erro(&dados, &format!("janela: a tentativa {n} não voltou em {} s", PRAZO_POR_TENTATIVA.as_secs()));
                        }
                        avisar_que_nao_abriu();
                        // a thread de eventos pode estar presa: sair daqui, sem depender dela
                        std::process::exit(1);
                    }
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!());
    if resultado.is_err() {
        avisar_que_nao_abriu();
    }
}

/// Como terminou a abertura da janela, tentativa por tentativa.
#[derive(Debug, PartialEq)]
enum Falha {
    /// Todas as tentativas deram erro.
    Erros,
    /// A tentativa `n` não voltou no prazo: a thread de eventos ficou presa nela.
    NaoVoltou(usize),
}

/// Quem decide uma tentativa: a criação (`ganhar`, antes de mostrar a janela) ou o prazo (`vencer`). O primeiro que
/// chega vale, uma vez só: depois do aviso de falha, uma criação atrasada não mostra a janela nem toma o foco (N-02 da
/// auditoria da 2.2.0-rc.4).
struct Vez(AtomicU8);
const ESPERANDO: u8 = 0;
const GANHOU: u8 = 1;
const VENCEU: u8 = 2;

impl Vez {
    const fn nova() -> Self { Self(AtomicU8::new(ESPERANDO)) }
    fn decidir(&self, como: u8) -> bool {
        self.0.compare_exchange(ESPERANDO, como, Ordering::SeqCst, Ordering::SeqCst).is_ok()
    }
    /// A janela ficou pronta: `true` se ainda pode aparecer.
    fn ganhar(&self) -> bool { self.decidir(GANHOU) }
    /// O prazo acabou: `true` se a janela ainda não tinha ficado pronta.
    fn vencer(&self) -> bool { self.decidir(VENCEU) }
    fn venceu(&self) -> bool { self.0.load(Ordering::SeqCst) == VENCEU }
}

type Criar = std::sync::Arc<dyn Fn(usize, &Vez) -> Result<(), String> + Send + Sync>;

/// Cria a janela em até `esperas.len() + 1` tentativas. Cada tentativa vai para a thread de eventos por `mandar` e tem
/// `prazo` para responder; a espera entre elas acontece aqui, fora da thread de eventos (que precisa ficar livre para
/// desfazer a janela da tentativa). Se uma tentativa não volta, a thread de eventos está presa nela: não adianta mandar
/// outra, e a resposta é `NaoVoltou` (o programa avisa e sai).
fn abrir_com_tentativas(esperas: &[u64], prazo: Duration, mandar: impl Fn(Box<dyn FnOnce() + Send>), criar: Criar,
    mut ao_falhar: impl FnMut(usize, &str), mut esperar: impl FnMut(u64)) -> Result<usize, Falha> {
    for tentativa in 1..=esperas.len() + 1 {
        let (tx, rx) = std::sync::mpsc::channel();
        let c = criar.clone();
        let vez = std::sync::Arc::new(Vez::nova());
        let v = vez.clone();
        // a tarefa que ainda estava na fila quando o prazo acabou nem começa a criar
        mandar(Box::new(move || if !v.venceu() { let _ = tx.send(c(tentativa, &v)); }));
        let mut resposta = rx.recv_timeout(prazo);
        // a janela ficou pronta em cima da hora e já está aparecendo: falta só a resposta
        if resposta.is_err() && !vez.vencer() { resposta = rx.recv_timeout(prazo); }
        match resposta {
            Ok(Ok(())) => return Ok(tentativa),
            Ok(Err(e)) => {
                ao_falhar(tentativa, &e);
                if let Some(ms) = esperas.get(tentativa - 1) { esperar(*ms); }
            }
            Err(_) => return Err(Falha::NaoVoltou(tentativa)),
        }
    }
    Err(Falha::Erros)
}

/// Espera antes de cada nova tentativa de criar a janela. Logo depois de instalar, a criação falhou com 0x80070578 em
/// várias aberturas seguidas (bateria da 2.1.1-rc.1, 29/10/2026); três tentativas em 1,6 s não bastaram. São 15 s no
/// total, com o aviso só no fim.
const ESPERAS_DA_JANELA: [u64; 4] = [500, 2_000, 5_000, 7_500];
/// Uma tentativa de criar a janela que não volta nesse tempo prendeu a thread de eventos (achado da VM, resto-220). A
/// criação normal leva poucos segundos, também numa máquina lenta; o limite da tela de abertura é de 25 s.
const PRAZO_POR_TENTATIVA: Duration = Duration::from_secs(20);

/// Ensaio da falha da janela, para a VM: com BANCADA_ENSAIO_JANELA=falha toda tentativa dá erro; com =trava a 1ª dá
/// erro e a 2ª prende a thread de eventos (o caso da rodada resto-220); com =lenta a 1ª dá erro e a 2ª só termina depois
/// do prazo, com a janela já criada e visível (N-02). Sem a variável, nada muda.
fn ensaio_da_janela(tentativa: usize) -> Result<(), String> {
    match std::env::var("BANCADA_ENSAIO_JANELA").as_deref() {
        Ok("falha") => Err("ensaio: falha forçada".into()),
        Ok("trava" | "lenta") if tentativa == 1 => Err("ensaio: falha forçada".into()),
        Ok("trava") => loop { std::thread::sleep(Duration::from_secs(3600)); },
        _ => Ok(()),
    }
}

/// VM-02 do Giz Livre, igual aqui (rodada resto-220): o WebView2 cria o perfil (EBWebView) na pasta de dados. Se não
/// pode (um arquivo no lugar da pasta, sem permissão, pendrive protegido), a criação da janela falhava. Agora a pasta é
/// conferida antes de tudo, com uma gravação de prova.
fn perfil_da_janela_ok(webview: &std::path::Path) -> bool {
    let eb = webview.join("EBWebView");
    if std::fs::create_dir_all(&eb).is_err() { return false; }
    // só um arquivo criado aqui: com o nome ocupado, tenta o próximo, sem mexer no que já existia (N-03 da auditoria da
    // 2.2.0-rc.4)
    for n in 0..NOMES_DA_PROVA {
        let prova = eb.join(nome_da_prova(n));
        match std::fs::File::create_new(&prova) {
            Ok(mut f) => {
                let ok = std::io::Write::write_all(&mut f, b"ok").is_ok();
                drop(f);
                let _ = std::fs::remove_file(&prova);
                return ok;
            }
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {}
            Err(_) => return false,
        }
    }
    false
}
const NOMES_DA_PROVA: u32 = 50;
fn nome_da_prova(n: u32) -> String { format!("bancada-prova-{}-{n}.tmp", std::process::id()) }

/// Um antivírus ou a cópia de segurança seguram o arquivo por um instante: só depois disto a pessoa é perguntada.
const ESPERA_DO_ARQUIVO_PRESO: Duration = Duration::from_secs(3);
const ARQUIVO_PRESO: &str = "O arquivo com o seu circuito (circuito.json) está aberto em outro programa e não pode ser lido \
    agora.\n\nTentar: feche esse programa antes.\nContinuar: abre uma cópia anterior, que pode não ter as últimas \
    mudanças. O arquivo de agora fica guardado.\nCancelar: fecha sem mudar nada.";

const AVISO_PERFIL: &str = "O Bancada Livre não conseguiu preparar a pasta de trabalho da janela.\n\nReinicie o computador e \
    abra o Bancada Livre de novo; se acontecer outra vez, instale de novo. Os circuitos salvos não foram afetados.";

const NAO_ABRIU: &str = "O Bancada Livre não conseguiu abrir a janela agora (o componente WebView2 da Microsoft pode estar \
    ocupado, por exemplo logo depois de o programa fechar de repente).\n\nAbra o Bancada Livre de novo em alguns segundos. \
    Os circuitos salvos não foram afetados. Se acontecer de novo, reinicie o computador.";

/// A janela não abriu: a tela de abertura some na hora e fica o aviso, uma vez só (o erro fatal e o fim do
/// `tauri::Builder::run` podem chegar os dois aqui).
fn avisar_que_nao_abriu() {
    abertura::sumir_na_hora();
    if !AVISOU_QUE_NAO_ABRIU.swap(true, Ordering::SeqCst) {
        sistema::avisar_erro(NAO_ABRIU);
    }
}
static AVISOU_QUE_NAO_ABRIU: AtomicBool = AtomicBool::new(false);

/// Uma tentativa não voltou e o programa vai avisar e sair. Da segunda em diante a janela nasce visível: enquanto o aviso
/// estiver na tela, ela sai de vista, já criada ou ainda por criar (resto do N-02 da auditoria da 2.2.0-rc.4).
fn esconder_janela_atrasada() {
    sistema::esconder_janela_deste_programa();
    std::thread::spawn(|| loop {
        std::thread::sleep(Duration::from_millis(20));
        sistema::esconder_janela_deste_programa();
    });
}

/// Só a primeira tentativa cria a janela invisível. Escondida, o WebView2 às vezes recusa a janela com 0x80070578 em
/// todas as tentativas (bateria da 2.1.1-rc.2, 29/10/2026; o Giz na Tela viu o mesmo): a partir da segunda, ela nasce
/// visível, como na 2.1.0.
fn janela_visivel_ao_criar(tentativa: usize) -> bool { tentativa > 1 }

fn criar_janela(app: &tauri::AppHandle, webview: &std::path::Path, inicio: &str, visivel: bool, vez: &Vez)
    -> tauri::Result<()> {
    let j = WebviewWindowBuilder::new(app, "principal", WebviewUrl::App("index.html".into()))
        .title("Bancada Livre")
        .inner_size(1366.0, 800.0)
        .min_inner_size(800.0, 500.0)
        .maximized(visivel)
        .visible(visivel)
        .data_directory(webview.to_path_buf())
        .additional_browser_args(SEM_REDE)
        .initialization_script(inicio)
        .build()?;
    if std::env::var("BANCADA_ENSAIO_JANELA").as_deref() == Ok("lenta") {
        std::thread::sleep(PRAZO_POR_TENTATIVA + Duration::from_secs(5));
    }
    // o prazo acabou durante a criação e o aviso de falha já está na tela: a janela fica escondida até o programa sair
    if !vez.ganhar() {
        let _ = j.hide();
        return Ok(());
    }
    j.maximize()?;
    j.show()?;
    let _ = j.set_focus();
    Ok(())
}

/// Erros guardados em `erro.log`, na pasta de dados (o programa não tem console).
fn anotar_erro(dados: &std::path::Path, texto: &str) {
    use std::io::Write;
    let quando = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0);
    let _ = std::fs::create_dir_all(dados);
    if let Ok(mut f) = std::fs::OpenOptions::new().create(true).append(true).open(dados.join("erro.log")) {
        let _ = writeln!(f, "{quando} {} {texto}", env!("CARGO_PKG_VERSION"));
    }
}

/// Um erro fatal (o programa encerra na hora) antes só sumia com a janela, sem aviso (visto ao reabrir logo depois de
/// uma queda forçada, 29/10/2026). Agora fica anotado em `erro.log` e a pessoa recebe um aviso em português.
fn registrar_erros_fatais(dados: PathBuf) {
    std::panic::set_hook(Box::new(move |info| {
        anotar_erro(&dados, &format!("erro fatal: {info}"));
        avisar_que_nao_abriu();
    }));
}

#[cfg(test)]
mod testes {
    use super::*;

    #[test]
    fn apaga_so_o_local_state_do_perfil() {
        // a pasta sai no fim do teste, também quando ele falha
        struct Faxina(std::path::PathBuf);
        impl Drop for Faxina {
            fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
        }
        let webview = std::env::temp_dir().join(format!("bancada-teste-perfil-{}", std::process::id()));
        let _faxina = Faxina(webview.clone());
        let perfil = webview.join("EBWebView");
        std::fs::create_dir_all(perfil.join("Default").join("Local Storage")).unwrap();
        std::fs::write(perfil.join("Local State"), b"{\"profile\":{\"info_cache\":{\"Default\":{}}}}").unwrap();
        std::fs::write(perfil.join("Default").join("Local Storage").join("000003.log"), b"circuito").unwrap();
        sem_conexao_do_perfil(&webview);
        assert!(!perfil.join("Local State").exists());
        assert!(perfil.join("Default").join("Local Storage").join("000003.log").exists());
        sem_conexao_do_perfil(&webview);       // sem o arquivo: nada a fazer, sem erro
    }

    // BL-NR-02 (caso N06 do auditor): sem a página confirmar a gravação, só fecha com o Sim da pessoa; com Não, a janela
    // fica e o próximo X volta a ser atendido. O ramo do erro ao pedir à página passa por essa decisão
    #[test]
    fn sem_confirmacao_da_pagina_a_janela_so_fecha_com_o_sim() {
        use std::cell::Cell;
        let f = Fechamento::novo();
        let (perguntas, destruida) = (Cell::new(0), Cell::new(false));
        assert_eq!(f.comecar(), Some(1));
        fechar_se_a_pessoa_quiser(&f, SEM_CONFERIR, |_| { perguntas.set(perguntas.get() + 1); false }, || destruida.set(true));
        assert!(!destruida.get() && perguntas.get() == 1 && !f.estado().fechando);
        assert_eq!(f.comecar(), Some(2), "depois do Não, o X volta a ser atendido");
        fechar_se_a_pessoa_quiser(&f, SEM_CONFERIR, |_| true, || destruida.set(true));
        assert!(destruida.get());
        let codigo = include_str!("main.rs");
        let ramo = &codigo[codigo.find("if pagina.eval(ao_fechar_js(tentativa)).is_err()").unwrap()..][..300];
        assert!(ramo.contains("fechar_se_a_pessoa_quiser(&FECHAMENTO, SEM_CONFERIR"), "o erro do eval não pergunta antes de fechar");
    }

    // N-C1 (auditoria do modelo nativo): resposta vazia, null ou estranha da página não fecha sem perguntar; A-02 da
    // auditoria da 2.2.0-rc.1: sem a função da página, também pergunta
    #[test]
    fn so_fecha_direto_quando_a_pagina_diz_que_gravou() {
        let js = ao_fechar_js(7);
        assert!(js.contains("gravou === true ? 'fechar' : 'fechar_sem_gravar'"));
        assert!(js.contains("window.__bancadaAoFechar() : false)"));
        assert!(js.contains("{ tentativa: 7 }"));
    }

    // A-01 (auditoria da 2.2.0-rc.1): depois do Não, a resposta atrasada da página (sucesso ou falha) não fecha a janela
    // nem volta a perguntar; depois de um X novo, só a resposta dele vale
    #[test]
    fn resposta_atrasada_de_tentativa_cancelada_e_ignorada() {
        let f = Fechamento::novo();
        let primeira = f.comecar().unwrap();
        assert_eq!(f.comecar(), None, "segundo X durante a espera é ignorado");
        // o prazo venceu: a pergunta do prazo toma o lugar da resposta, e a pessoa diz Não
        assert!(f.responder(primeira));
        fechar_se_a_pessoa_quiser(&f, DEMOROU, |_| false, || panic!("fechou depois do Não"));
        // a resposta atrasada da primeira tentativa chega: sucesso ou falha, nada acontece
        assert!(!f.responder(primeira), "a resposta atrasada valeu depois do Não");
        // X novo: a resposta antiga continua sem valer, e a nova vale uma vez só
        let segunda = f.comecar().unwrap();
        assert_ne!(segunda, primeira);
        assert!(!f.responder(primeira), "a resposta da tentativa antiga valeu no lugar da nova");
        assert!(f.responder(segunda));
        assert!(!f.responder(segunda), "a mesma resposta valeu duas vezes");
    }

    // A-01: Não na pergunta da falha, depois resposta repetida da mesma tentativa: não pergunta de novo
    #[test]
    fn nao_na_falha_nao_deixa_a_mesma_resposta_perguntar_de_novo() {
        let f = Fechamento::novo();
        let t = f.comecar().unwrap();
        assert!(f.responder(t));
        fechar_se_a_pessoa_quiser(&f, NAO_GRAVOU, |_| false, || panic!("fechou depois do Não"));
        assert!(!f.responder(t));
        assert!(!f.vale(t));
    }

    // N-01 (auditoria da 2.2.0-rc.2): a rotina do prazo conferia a tentativa 1 e só depois a marcava como respondida.
    // Se, nesse meio, a página respondesse a 1, a pessoa dissesse Não, viesse o X da 2 e outro Não, a rotina atrasada
    // voltava a marca para 1 e abria uma terceira pergunta.
    #[test]
    fn prazo_atrasado_nao_volta_a_marca_nem_pergunta_de_novo() {
        use std::sync::atomic::AtomicUsize;
        use std::sync::Arc;
        let f: &'static Fechamento = Box::leak(Box::new(Fechamento::novo()));
        let perguntas = Arc::new(AtomicUsize::new(0));
        assert_eq!(f.comecar(), Some(1));
        let outra = {
            let perguntas = perguntas.clone();
            move || std::thread::spawn(move || {
                // a página responde a 1 (falhou), Não; outro X (2), a página responde, Não
                if f.responder(1) { perguntas.fetch_add(1, Ordering::SeqCst); f.cancelar(); }
                let t = loop {
                    if let Some(t) = f.comecar() { break t; }
                    std::thread::sleep(Duration::from_millis(5));
                };
                if f.responder(t) { perguntas.fetch_add(1, Ordering::SeqCst); f.cancelar(); }
            })
        };
        let mut fio = None;
        // a rotina do prazo é interrompida entre conferir e marcar; a outra sequência roda nesse meio
        let prazo = f.responder_e(1, || {
            fio = Some(outra());
            std::thread::sleep(Duration::from_millis(300));
        });
        if prazo { perguntas.fetch_add(1, Ordering::SeqCst); f.cancelar(); }
        fio.unwrap().join().unwrap();
        assert_eq!(perguntas.load(Ordering::SeqCst), 2);
        assert!(!f.responder(1), "a tentativa 1 já foi respondida");
    }

    // Achado da VM (rodada resto-220, 16/12/2026): com a 1ª criação da janela falhando, a 2ª não voltava (o laço de
    // tentativas rodava na thread de eventos, que teria de atender o "desfazer" da tentativa); sem aviso, a tela de
    // abertura saía só pelo limite de 25 s e o processo ficava vivo. Agora cada tentativa tem prazo e a espera fica fora.
    #[test]
    fn criacao_que_nao_volta_vira_aviso_no_prazo() {
        let (tx, rx) = std::sync::mpsc::channel();
        std::thread::spawn(move || {
            let criar: Criar = std::sync::Arc::new(|t, _| {
                if t == 1 { return Err("0x80080005".into()); }
                loop { std::thread::sleep(Duration::from_secs(60)); }
            });
            let mut falhas = Vec::new();
            let r = abrir_com_tentativas(&[10, 10], Duration::from_secs(4),
                |tarefa| { std::thread::spawn(tarefa); }, criar, |t, e| falhas.push(format!("{t}: {e}")), |_| {});
            let _ = tx.send((r, falhas));
        });
        let (r, falhas) = rx.recv_timeout(Duration::from_secs(30)).expect("a criação presa segurou a abertura, sem aviso");
        assert_eq!(r, Err(Falha::NaoVoltou(2)));
        assert_eq!(falhas, ["1: 0x80080005"]);
    }

    // a ideia do Giz Livre (VM-02): perfil impossível é conferido antes, com aviso nosso, sem caminho
    #[test]
    fn perfil_impossivel_e_visto_antes_da_janela() {
        let pasta = std::env::temp_dir().join(format!("bancada-perfil-{}", std::process::id()));
        struct Limpa(PathBuf);
        impl Drop for Limpa { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }
        let _limpa = Limpa(pasta.clone());
        std::fs::create_dir_all(&pasta).unwrap();
        std::fs::write(pasta.join("WebView2"), b"arquivo no lugar da pasta").unwrap();
        assert!(!perfil_da_janela_ok(&pasta.join("WebView2")));
        assert!(perfil_da_janela_ok(&pasta.join("outra").join("WebView2")));
        assert!(std::fs::read_dir(pasta.join("outra").join("WebView2").join("EBWebView")).unwrap().next().is_none(), "a prova fica");
        for proibido in ["\\", "/", ".exe", "0x", "WebView2", "EBWebView"] {
            assert!(!AVISO_PERFIL.contains(proibido), "{proibido}");
        }
        let codigo = include_str!("main.rs");
        let m = &codigo[codigo.find("fn main()").unwrap()..];
        assert!(m.find("perfil_da_janela_ok(").unwrap() < m.find("abertura::mostrar()").unwrap(), "a conferência vem antes da tela");
    }

    // N-02 (auditoria da 2.2.0-rc.4): com o prazo vencido e o aviso de falha na tela, a criação atrasada ainda mostrava a
    // janela, que o programa fechava logo em seguida.
    #[test]
    fn criacao_atrasada_nao_mostra_a_janela() {
        let mostrou = std::sync::Arc::new(AtomicBool::new(false));
        let (m, (fim, acabou)) = (mostrou.clone(), std::sync::mpsc::channel());
        let criar: Criar = std::sync::Arc::new(move |_, vez| {
            std::thread::sleep(Duration::from_millis(2500));
            if vez.ganhar() { m.store(true, Ordering::SeqCst); }
            let _ = fim.send(());
            Ok(())
        });
        let r = abrir_com_tentativas(&[1], Duration::from_secs(1), |tarefa| { std::thread::spawn(tarefa); }, criar, |_, _| {}, |_| {});
        assert_eq!(r, Err(Falha::NaoVoltou(1)));
        acabou.recv_timeout(Duration::from_secs(30)).unwrap();
        assert!(!mostrou.load(Ordering::SeqCst), "a janela apareceu com o aviso de falha na tela");
        let codigo = include_str!("main.rs");
        let c = &codigo[codigo.find("fn criar_janela(").unwrap()..];
        assert!(c.find("vez.ganhar()").unwrap() < c.find("j.maximize()").unwrap() && c.find("j.maximize()").unwrap() < c.find("j.show()").unwrap());
    }

    #[test]
    fn tarefa_vencida_na_fila_nem_comeca() {
        let fila = std::cell::RefCell::new(Vec::new());
        let criou = std::sync::Arc::new(AtomicBool::new(false));
        let c = criou.clone();
        let criar: Criar = std::sync::Arc::new(move |_, _| { c.store(true, Ordering::SeqCst); Ok(()) });
        let r = abrir_com_tentativas(&[1], Duration::from_millis(50), |tarefa| fila.borrow_mut().push(tarefa), criar, |_, _| {}, |_| {});
        assert_eq!(r, Err(Falha::NaoVoltou(1)));
        for tarefa in fila.take() { tarefa(); }
        assert!(!criou.load(Ordering::SeqCst), "criou a janela depois do aviso de falha");
    }

    #[test]
    fn janela_pronta_em_cima_da_hora_nao_vira_aviso() {
        let criar: Criar = std::sync::Arc::new(|_, vez| {
            assert!(vez.ganhar());
            std::thread::sleep(Duration::from_millis(4500));
            Ok(())
        });
        let r = abrir_com_tentativas(&[1], Duration::from_secs(4), |tarefa| { std::thread::spawn(tarefa); }, criar, |_, _| {}, |_| {});
        assert_eq!(r, Ok(1));
    }

    // N-03 (auditoria da 2.2.0-rc.4): a prova usava um nome só, trocava o conteúdo do arquivo que já tivesse esse nome e
    // o apagava; com ele em uso, recusava uma pasta boa.
    #[test]
    fn prova_do_perfil_nao_mexe_em_arquivo_que_ja_existia() {
        let pasta = std::env::temp_dir().join(format!("bancada-prova-{}", std::process::id()));
        struct Limpa(PathBuf);
        impl Drop for Limpa { fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); } }
        let _limpa = Limpa(pasta.clone());
        let eb = pasta.join("EBWebView");
        std::fs::create_dir_all(&eb).unwrap();
        let alheios = [eb.join(format!("bancada-prova-{}.tmp", std::process::id())), eb.join(nome_da_prova(0))];
        for a in &alheios { std::fs::write(a, b"de outro").unwrap(); }
        assert!(perfil_da_janela_ok(&pasta), "nome ocupado não é pasta sem gravação");
        for a in &alheios { assert_eq!(std::fs::read(a).unwrap(), b"de outro"); }
        assert_eq!(std::fs::read_dir(&eb).unwrap().count(), 2, "a prova fica");
    }

    #[test]
    fn tentativas_com_erro_esperam_fora_e_acabam_em_aviso() {
        let vezes = std::sync::Arc::new(std::sync::atomic::AtomicUsize::new(0));
        let v = vezes.clone();
        let criar: Criar = std::sync::Arc::new(move |_, _| { v.fetch_add(1, std::sync::atomic::Ordering::SeqCst); Err("ocupado".into()) });
        let mut esperas = Vec::new();
        let r = abrir_com_tentativas(&[5, 6, 7], Duration::from_secs(2), |tarefa| { std::thread::spawn(tarefa); }, criar,
            |_, _| {}, |ms| esperas.push(ms));
        assert_eq!(r, Err(Falha::Erros));
        assert_eq!(vezes.load(std::sync::atomic::Ordering::SeqCst), 4);
        assert_eq!(esperas, [5, 6, 7]);
        let criar: Criar = std::sync::Arc::new(|t, _| if t < 3 { Err("ocupado".into()) } else { Ok(()) });
        let r = abrir_com_tentativas(&[1, 1, 1], Duration::from_secs(2), |tarefa| { std::thread::spawn(tarefa); }, criar,
            |_, _| {}, |_| {});
        assert_eq!(r, Ok(3));
    }

    #[test]
    fn manifesto_completo_e_so_ascii() {
        const MANIFESTO: &str = include_str!("../bancada.manifest");
        // um acento no manifesto quebra a abertura do exe (erro 14001, lado a lado)
        assert!(MANIFESTO.is_ascii());
        assert!(!MANIFESTO.contains("<!--"), "sem comentário no manifesto");
        for item in ["Microsoft.Windows.Common-Controls", r#"level="asInvoker""#, r#"uiAccess="false""#,
                     "{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}", "PerMonitorV2", "true/pm"] {
            assert!(MANIFESTO.contains(item), "falta {item}");
        }
        let build = include_str!("../build.rs");
        assert!(build.contains("app_manifest(include_str!(\"bancada.manifest\"))"));
        let cargo = include_str!("../Cargo.toml");
        assert!(cargo.contains("OriginalFilename = \"BancadaLivre.exe\"") && cargo.contains("InternalName = \"BancadaLivre\""));
    }

    #[test]
    fn so_a_primeira_tentativa_cria_a_janela_escondida() {
        assert!(!janela_visivel_ao_criar(1));
        assert!((2..=ESPERAS_DA_JANELA.len() + 1).all(janela_visivel_ao_criar));
    }

    #[test]
    fn tenta_criar_a_janela_por_15_segundos_esperando_cada_vez_mais() {
        assert!(ESPERAS_DA_JANELA.windows(2).all(|par| par[0] < par[1]));
        assert_eq!(ESPERAS_DA_JANELA.iter().sum::<u64>(), 15_000);
    }
}
