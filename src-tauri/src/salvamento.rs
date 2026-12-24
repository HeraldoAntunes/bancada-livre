// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Salvamento automático em arquivo, além do localStorage, para resistir a queda de energia ou do programa no meio da
// gravação: escreve num temporário, força a ida ao disco e só então troca pelo definitivo (a troca é atômica no NTFS).
// A versão anterior fica guardada à parte. Cada gravação usa um temporário com nome próprio (processo e contador): duas
// gravações nunca escrevem no mesmo arquivo. Quem escolhe a cópia que abre é a página, pela revisão gravada dentro do
// próprio circuito (`salvamento.revisao`): este módulo só guarda e devolve os bytes, e nunca decide pela data do arquivo
// (auditoria de 30/10/2026, BL-NR-03-R e BL-NR-04). A única exceção é `migrar`, que a página pede depois que a pessoa
// escolhe entre cópias sem envelope: ela guarda tudo em `copias-preservadas` antes de converter (rc.6, BL-MIG-01).
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::UNIX_EPOCH;

pub const ATUAL: &str = "circuito.json";
pub const ANTERIOR: &str = "circuito-anterior.json";
const PREFIXO_TEMPORARIO: &str = "circuito.json.";
/// Sobras da 2.1.1-rc.4, que copiava o atual para um temporário antes de virar a reserva: também são entregues.
const PREFIXO_RESERVA: &str = "circuito-anterior.json.";
/// Só nos testes da tabela de estados, que gravam milhares de vezes: não espera cada gravação ir ao disco.
#[cfg(test)]
pub static SEM_ESPERAR_O_DISCO: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
fn ir_ao_disco(f: &fs::File) -> io::Result<()> {
    #[cfg(test)]
    if SEM_ESPERAR_O_DISCO.load(Ordering::SeqCst) { return Ok(()); }
    f.sync_all()
}
static GRAVACOES: AtomicU64 = AtomicU64::new(0);

/// O temporário e a reserva provisória da próxima gravação. O Windows reaproveita o número do processo: um nome já usado por
/// uma sobra de outra abertura é pulado, para nada ser escrito por cima dela.
fn temporario(pasta: &Path) -> (PathBuf, PathBuf, u64) {
    loop {
        let n = GRAVACOES.fetch_add(1, Ordering::SeqCst);
        let nome = |prefixo: &str| pasta.join(format!("{prefixo}{}-{n}.tmp", std::process::id()));
        let (tmp, provisoria) = (nome(PREFIXO_TEMPORARIO), nome(PREFIXO_RESERVA));
        if ![&tmp, &provisoria].iter().any(|p| fs::symlink_metadata(p).is_ok()) { return (tmp, provisoria, n); }
    }
}

/// De que gravações um envelope descende: a parte de `linhagem` que serve de prova (src/state/linhagem.ts). `vistas` não
/// entra: são versões que a pessoa conhece, e não antepassadas.
struct Linhagem { id: String, n: u64, veio: Vec<(String, u64)> }
fn linhagem(bytes: &[u8]) -> Option<Linhagem> {
    use serde_json::Value;
    let v: Value = serde_json::from_slice(bytes).ok()?;
    let l = v.get("linhagem")?;
    let veio = l.get("veio")?.as_array()?.iter()
        .map(|m| Some((m.get(0)?.as_str()?.to_string(), m.get(1)?.as_u64()?))).collect::<Option<Vec<_>>>()?;
    Some(Linhagem { id: l.get("id")?.as_str()?.to_string(), n: l.get("n")?.as_u64()?, veio })
}
/// `velha` ficou para trás de `nova` na mesma linha. Sem linhagem nas duas, não há prova.
fn superada(velha: &[u8], nova: Option<&Linhagem>) -> bool {
    let (Some(v), Some(n)) = (linhagem(velha), nova) else { return false };
    (v.id == n.id && v.n < n.n) || n.veio.iter().any(|(id, k)| *id == v.id && *k >= v.n)
}

/// O que `gravar` já pôs no disco desde a última abertura, por pasta: é uma linha só, e a gravação seguinte a supera.
static GRAVADAS: std::sync::Mutex<Vec<(PathBuf, u64)>> = std::sync::Mutex::new(Vec::new());
fn gravadas() -> std::sync::MutexGuard<'static, Vec<(PathBuf, u64)>> { GRAVADAS.lock().unwrap_or_else(|e| e.into_inner()) }

/// O único caminho para tirar ou trocar uma cópia do circuito, na gravação e na migração (auditorias da 2.2.1, F5-01 e F6-01).
/// Só sai sem ser guardada a cópia igual à que está sendo gravada, a superada na mesma linha ou a que esta abertura gravou.
/// Todo o resto (de outra linha, sem linhagem, estragada, presa ao abrir, vinda de fora) vai antes para `copias-preservadas`,
/// mesmo que a página a tenha recebido. Se não puder ser lida ou guardada agora, não sai do lugar. Decide pelos bytes que
/// estão no disco na hora.
struct Porta<'a> {
    pasta: &'a Path,
    /// O circuito que está sendo gravado.
    texto: &'a [u8],
    linha: Option<Linhagem>,
    /// Conversões da migração, cujos originais já estão guardados.
    dispensa: &'a dyn Fn(&[u8]) -> bool,
    renomear: &'a dyn Fn(&Path, &Path) -> io::Result<()>,
}
impl Porta<'_> {
    fn guardar_bytes(&self, bytes: &[u8]) -> io::Result<()> {
        let guardadas = self.pasta.join(PRESERVADAS);
        fs::create_dir_all(&guardadas)?;
        preservar(&guardadas, bytes, self.renomear)
    }
    fn pode_sair(&self, b: &[u8]) -> bool {
        b == self.texto || (self.dispensa)(b) || gravadas().contains(&(self.pasta.to_path_buf(), impressao(b)))
            || superada(b, self.linha.as_ref())
    }
    fn guardar(&self, copia: &Path) -> io::Result<()> {
        match fs::read(copia) {
            Ok(b) if b.is_empty() || self.pode_sair(&b) => Ok(()),
            Ok(b) => self.guardar_bytes(&b),
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(e),
        }
    }
    fn tirar(&self, copia: &Path) -> io::Result<()> {
        self.guardar(copia)?;
        fs::remove_file(copia)
    }
    fn trocar(&self, de: &Path, para: &Path) -> io::Result<()> {
        self.guardar(para)?;
        (self.renomear)(de, para)
    }
}

fn hora_de(caminho: &Path) -> u64 {
    fs::metadata(caminho).and_then(|m| m.modified()).ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_millis() as u64).unwrap_or(0)
}

/// Os temporários que sobraram (de uma queda, ou de uma troca que falhou), dos dois tipos, em ordem de nome.
fn sobras(pasta: &Path) -> Vec<PathBuf> {
    let Ok(lista) = fs::read_dir(pasta) else { return Vec::new() };
    let mut achados: Vec<PathBuf> = lista.flatten().map(|e| e.path()).filter(|p| {
        p.file_name().map(|n| n.to_string_lossy().to_string()).is_some_and(|n| {
            (n.starts_with(PREFIXO_TEMPORARIO) || n.starts_with(PREFIXO_RESERVA)) && n.ends_with(".tmp")
        })
    }).collect();
    achados.sort();
    achados
}

/// Uma sobra (temporário novo ou reserva provisória) é mais velha que a gravação `n` deste processo quando é de outro
/// processo (de uma abertura anterior: o programa abre uma janela só por pasta, ver `sistema::janela_unica`) ou deste
/// processo com contador menor. Decide pelo nome, nunca pela data.
fn mais_velha(sobra: &Path, n: u64) -> bool {
    let nome = sobra.file_name().map(|n| n.to_string_lossy().to_string()).unwrap_or_default();
    let resto = nome.strip_prefix(PREFIXO_TEMPORARIO).or_else(|| nome.strip_prefix(PREFIXO_RESERVA));
    let Some(resto) = resto.and_then(|r| r.strip_suffix(".tmp")) else { return true };
    match resto.split_once('-').map(|(p, c)| (p.parse::<u32>(), c.parse::<u64>())) {
        Some((Ok(pid), Ok(c))) => pid != std::process::id() || c < n,
        _ => true,
    }
}

/// Íntegro: JSON que abre, com as listas de componentes e de fios, cada peça com id, tipo e posição e cada fio com id e
/// as duas pontas. É só um filtro de arquivo estragado: a conferência completa é a do simulador, que escolhe entre as
/// cópias. Por isso nada aqui apaga ou troca uma cópia por causa dele (auditoria de 30/10/2026, BL-NR-03-R).
pub fn integro(texto: &str) -> bool {
    use serde_json::Value;
    let Ok(v) = serde_json::from_str::<Value>(texto) else { return false };
    let texto_em = |o: &Value, campo: &str| o.get(campo).is_some_and(Value::is_string);
    let numero_em = |o: &Value, campo: &str| o.get(campo).and_then(Value::as_f64).is_some_and(f64::is_finite);
    let ponta = |o: &Value, campo: &str| o.get(campo).is_some_and(|p| texto_em(p, "comp") && texto_em(p, "pin"));
    let pecas_ok = v.get("components").and_then(Value::as_array).is_some_and(|lista| lista.iter().all(|c| {
        texto_em(c, "id") && texto_em(c, "type") && numero_em(c, "x") && numero_em(c, "y")
    }));
    let fios_ok = v.get("wires").and_then(Value::as_array).is_some_and(|lista| lista.iter().all(|w| {
        texto_em(w, "id") && ponta(w, "from") && ponta(w, "to")
    }));
    pecas_ok && fios_ok
}

/// Uma gravação por vez. A página já espera a anterior terminar antes de mandar outra; a trava garante o mesmo para
/// qualquer outro chamador (auditoria de 30/10/2026, N01/N23): o contrato é "chamadas a `gravar` podem vir ao mesmo
/// tempo, e cada uma acontece inteira, uma depois da outra".
static GRAVANDO: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Cópias que estavam presas por outro programa ao abrir: a página não as conhece, e a migração, que para diante de uma cópia
/// mudada por fora, não para diante destas. Quem guarda os bytes delas é a `Porta`. São caminhos inteiros: uma pasta de dados
/// só no programa, várias nos testes.
static PRESAS_AO_ABRIR: std::sync::Mutex<Vec<PathBuf>> = std::sync::Mutex::new(Vec::new());
fn presas_ao_abrir() -> std::sync::MutexGuard<'static, Vec<PathBuf>> {
    PRESAS_AO_ABRIR.lock().unwrap_or_else(|e| e.into_inner())
}

/// Grava o circuito que a página mandou (ela já o conferiu por inteiro). `recusadas`: cópias que ela não conseguiu abrir;
/// os bytes delas vão antes para `copias-preservadas`.
pub fn gravar(pasta: &Path, texto: &str, recusadas: &[String]) -> io::Result<()> {
    let mut lista = presas_ao_abrir();
    guardar_as_soltas(pasta, &mut lista);
    gravar_com(pasta, texto, recusadas, &|de, para| fs::rename(de, para))?;
    lista.retain(|p| *p != pasta.join(ATUAL));
    Ok(())
}

/// As cópias presas ao abrir que já foram soltas são guardadas na primeira gravação, mesmo que nada vá passar por cima delas.
/// A que segue presa, ou não pôde ser guardada, fica na lista; até lá, a `Porta` não deixa que ela saia do lugar.
fn guardar_as_soltas(pasta: &Path, lista: &mut Vec<PathBuf>) {
    let renomear = |de: &Path, para: &Path| fs::rename(de, para);
    let porta = Porta { pasta, texto: b"", linha: None, dispensa: &|_| false, renomear: &renomear };
    lista.retain(|c| {
        if c.parent() != Some(pasta) { return true; }
        match fs::read(c) {
            Ok(b) => {
                let guardada = porta.guardar_bytes(&b).is_ok();
                if guardada { conhecer(&b); }
                !guardada
            }
            Err(e) => e.kind() != io::ErrorKind::NotFound,
        }
    });
}

/// O arquivo principal existe e está preso por outro programa (não dá para ler agora). Insiste até `prazo`.
pub fn principal_preso(pasta: &Path, prazo: std::time::Duration) -> bool {
    let inicio = std::time::Instant::now();
    loop {
        match fs::File::open(pasta.join(ATUAL)) {
            Err(e) if e.kind() != io::ErrorKind::NotFound => {}
            _ => return false,
        }
        if inicio.elapsed() >= prazo { return true; }
        std::thread::sleep(std::time::Duration::from_millis(200));
    }
}

/// O arquivo principal existe e não chegou à página entre as `cópias`: ela avisa a pessoa.
pub fn principal_fora(pasta: &Path, copias: &[Copia]) -> bool {
    pasta.join(ATUAL).exists() && !copias.iter().any(|c| c.principal)
}
/// Alguma cópia que pode ser a mais nova não chegou à página: o principal, ou qualquer outra que estava presa ao abrir
/// (F5-01). A cópia cortada, fora o principal, fica só no `erro.log`: é o resto de uma gravação interrompida.
#[cfg(test)]
pub fn principal_pulado(pasta: &Path, copias: &[Copia]) -> bool {
    principal_fora(pasta, copias) || copia_presa(pasta)
}
/// Alguma cópia, qualquer uma, estava presa ao abrir: o que se gravar agora leva a marca de que ela não foi lida.
pub fn copia_presa(pasta: &Path) -> bool {
    presas_ao_abrir().iter().any(|c| c.parent() == Some(pasta))
}

/// Ordem, com `renomear` trocável nos testes (para falhar em cada passo):
/// 1. o temporário vai ao disco; as cópias recusadas pela página e o atual desconhecido ou estragado são guardados (se não
///    der, para aqui: o circuito novo fica no temporário, entre as cópias da próxima abertura, sem tocar no principal);
/// 2. o atual íntegro sai para uma reserva provisória (renomeação: guarda a data, nada é copiado);
/// 3. o temporário vira o atual; se falhar, a reserva provisória volta a ser o atual;
/// 4. só então a reserva provisória vira a reserva, no lugar da antiga, que até aqui ficou intacta (N16);
/// 5. as sobras mais velhas saem; a que está presa, ou não pôde ser guardada, fica para a próxima gravação.
///
/// Toda troca e toda retirada passam pela `Porta`, que guarda antes o que ninguém viu.
/// Se um passo falhar, o que já está no disco fica (o temporário novo, a reserva provisória) e segue entre os
/// `candidatos`: nenhuma cópia é apagada ou trocada sem a promoção confirmada.
fn gravar_com(pasta: &Path, texto: &str, recusadas: &[String], renomear: &dyn Fn(&Path, &Path) -> io::Result<()>)
    -> io::Result<()> {
    if !integro(texto) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "circuito incompleto: não gravado"));
    }
    let _vez = GRAVANDO.lock().unwrap_or_else(|e| e.into_inner());
    conhecer(texto.as_bytes());
    fs::create_dir_all(pasta)?;
    let porta = Porta { pasta, texto: texto.as_bytes(), linha: linhagem(texto.as_bytes()), dispensa: &|_| false, renomear };
    let (atual, (tmp, provisoria, n)) = (pasta.join(ATUAL), temporario(pasta));
    let mut f = fs::File::create_new(&tmp)?;     // fora do passo seguinte: só se apaga o temporário criado aqui
    let escrito = f.write_all(texto.as_bytes()).and_then(|_| ir_ao_disco(&f));
    drop(f);
    gravadas().push((pasta.to_path_buf(), impressao(texto.as_bytes())));
    if let Err(e) = escrito {
        let _ = fs::remove_file(&tmp);       // pela metade: não é cópia de nada
        return Err(e);
    }
    for r in recusadas { porta.guardar_bytes(r.as_bytes())?; }
    porta.guardar(&atual)?;
    // um atual estragado nunca substitui a reserva boa (auditoria de 29/10/2026): ele só é trocado pelo novo
    let provisoria = if fs::read_to_string(&atual).is_ok_and(|t| integro(&t)) {
        renomear(&atual, &provisoria)?;
        Some(provisoria)
    } else {
        None
    };
    if let Err(e) = porta.trocar(&tmp, &atual) {
        if let Some(p) = &provisoria { let _ = porta.trocar(p, &atual); }
        return Err(e);
    }
    reler(&atual, texto)?;
    if let Some(p) = &provisoria {
        porta.trocar(p, &pasta.join(ANTERIOR))?;
    }
    for velha in sobras(pasta).into_iter().filter(|s| mais_velha(s, n)) {
        let _ = porta.tirar(&velha);
    }
    Ok(())
}

/// A gravação nova só supera as outras depois de relida do disco, inteira.
fn reler(caminho: &Path, texto: &str) -> io::Result<()> {
    if fs::read(caminho)? == texto.as_bytes() { return Ok(()); }
    Err(io::Error::other("o circuito gravado não voltou igual do disco: nenhuma cópia foi tirada"))
}

/// Quantos arquivos há em `copias-preservadas`, e o tamanho deles. Nada lá é apagado pelo programa: a pessoa decide.
pub fn tamanho_das_preservadas(pasta: &Path) -> (u64, u64) {
    fs::read_dir(pasta.join(PRESERVADAS)).map(|l| l.flatten().filter_map(|e| e.metadata().ok()).filter(|m| m.is_file())
        .fold((0, 0), |(n, t), m| (n + 1, t + m.len()))).unwrap_or((0, 0))
}

/// Uma cópia entregue à página: os bytes, a data do arquivo (só informação) e de onde veio, para a pergunta da migração.
pub struct Copia {
    pub texto: String,
    pub hora: u64,
    pub principal: bool,
    pub origem: &'static str,
}

/// Todas as cópias íntegras (o atual, a reserva e os temporários que sobraram), com a data de cada arquivo. A página
/// confere cada uma por inteiro e abre a de maior revisão; a data vai só como informação.
///
/// Uma cópia que existe e não serve é pulada, e a causa vai para `anotar` (o `erro.log`).
pub fn candidatos(pasta: &Path, mut anotar: impl FnMut(&str)) -> Vec<Copia> {
    // abertura nova: o que a anterior gravou volta a precisar de prova para sair
    gravadas().retain(|(p, _)| p != pasta);
    let caminhos = [pasta.join(ATUAL), pasta.join(ANTERIOR)].into_iter().chain(sobras(pasta));
    caminhos.enumerate().filter_map(|(i, caminho)| {
        let causa = match fs::read_to_string(&caminho) {
            Ok(t) if integro(&t) => Ok(t),
            Ok(_) => Err("não é um circuito inteiro".to_string()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => return None,
            Err(e) if e.kind() == io::ErrorKind::InvalidData => Err("texto UTF-8 inválido".to_string()),
            Err(e) => {
                presas_ao_abrir().push(caminho.clone());
                Err(e.to_string())
            }
        };
        let texto = causa.map_err(|c| {
            let nome = caminho.file_name().unwrap_or_default().to_string_lossy();
            anotar(&format!("cópia do circuito pulada ao abrir ({nome}): {c}"));
        }).ok()?;
        conhecer(texto.as_bytes());
        let origem = match i { 0 => "Arquivo principal do programa", 1 => "Cópia anterior do programa",
            _ => "Gravação interrompida do programa" };
        Some(Copia { hora: hora_de(&caminho), texto, principal: i == 0, origem })
    }).collect()
}

/// Há cópia cortada ou ilegível fora do principal (`principal_fora` cuida dele). Só importa se nada mais abrir (F7-05).
fn copia_cortada(pasta: &Path) -> bool {
    [pasta.join(ANTERIOR)].into_iter().chain(sobras(pasta))
        .any(|c| fs::read(c).is_ok_and(|b| !b.is_empty() && !std::str::from_utf8(&b).is_ok_and(integro)))
}

/// A marca deste lugar: o computador, o caminho e a criação da pasta de dados. O que a pessoa viu ou decidiu aqui só vale aqui: a
/// pasta copiada, restaurada ou levada para outro computador tem outra marca (F7-04). É só uma impressão, e nada depende dela para
/// apagar: na dúvida, o programa pergunta de novo.
pub fn lugar(pasta: &Path) -> String {
    let caminho = fs::canonicalize(pasta).unwrap_or_else(|_| pasta.to_path_buf());
    let criada = fs::metadata(pasta).and_then(|m| m.created()).ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok()).map(|d| d.as_nanos()).unwrap_or(0);
    let computador = std::env::var("COMPUTERNAME").unwrap_or_default();
    format!("{:016x}", impressao(format!("{computador}|{}|{criada}", caminho.display()).as_bytes()))
}

/// O que a página recebe antes de carregar: as cópias como estão no disco e os sinais da abertura (`ProgramaWindows`, em
/// src/state/store.ts). A ponte de testes (examples/ponte.rs) usa a mesma função.
pub fn para_a_pagina(pasta: &Path, anotar: impl FnMut(&str)) -> String {
    use serde_json::{json, Value};
    let copias = candidatos(pasta, anotar);
    let (principal_fora, copia_presa) = (principal_fora(pasta, &copias), copia_presa(pasta));
    let (guardadas, bytes) = tamanho_das_preservadas(pasta);
    let (principal, outras): (Vec<_>, Vec<_>) = copias.into_iter().partition(|c| c.principal);
    let (salvo, hora) = principal.into_iter().next().map(|c| (c.texto, c.hora)).unwrap_or_default();
    let reservas: Vec<Value> = outras.into_iter()
        .map(|c| json!({ "texto": c.texto, "hora": c.hora, "origem": c.origem })).collect();
    format!("window.__BANCADA_CIRCUITO__ = {}; window.__BANCADA_CIRCUITO_HORA__ = {hora}; \
        window.__BANCADA_RESERVAS__ = {}; window.__BANCADA_REVISOES_REINICIADAS__ = {}; \
        window.__BANCADA_PERGUNTAR_MIGRACAO__ = {}; window.__BANCADA_PRINCIPAL_PULADA__ = {principal_fora}; \
        window.__BANCADA_COPIA_PRESA__ = {copia_presa}; window.__BANCADA_LUGAR__ = {}; \
        window.__BANCADA_COPIA_CORTADA__ = {}; \
        window.__BANCADA_PRESERVADAS__ = {{ arquivos: {guardadas}, bytes: {bytes} }};",
        Value::String(salvo), Value::Array(reservas), reinicios(pasta), perguntar_migracao(pasta), Value::String(lugar(pasta)), copia_cortada(pasta))
}

/// Regra do professor para as cópias sem envelope (30/10/2026): a migração é silenciosa, pelo `circuito.json`, e só
/// pergunta quando ele falta, não abre como circuito, ou quando há um temporário mais novo que ele. Aqui a data do
/// arquivo decide, porque cópia sem envelope não tem revisão. Temporário pela metade não conta. A página acrescenta o
/// caso do atual que o simulador recusa.
pub fn perguntar_migracao(pasta: &Path) -> bool {
    let atual = pasta.join(ATUAL);
    if !fs::read_to_string(&atual).is_ok_and(|t| integro(&t)) {
        return true;
    }
    let hora = hora_de(&atual);
    sobras(pasta).iter().any(|s| hora_de(s) > hora && fs::read_to_string(s).is_ok_and(|t| integro(&t)))
}

/// Cópias que este programa já conhece nesta abertura (as que entregou à página e as que gravou), pela impressão dos
/// bytes. Uma cópia ativa fora delas e fora do que a página mandou só pode ter vindo de outro programa: a migração não
/// passa por cima dela.
static CONHECIDAS: std::sync::Mutex<Vec<u64>> = std::sync::Mutex::new(Vec::new());

/// FNV-1a de 64 bits: estável entre versões do Rust, serve para reconhecer e para dar nome às cópias preservadas.
fn impressao(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| (h ^ u64::from(*b)).wrapping_mul(0x0100_0000_01b3))
}
fn conhecer(bytes: &[u8]) {
    CONHECIDAS.lock().unwrap_or_else(|e| e.into_inner()).push(impressao(bytes));
}
fn conhecida(bytes: &[u8]) -> bool {
    CONHECIDAS.lock().unwrap_or_else(|e| e.into_inner()).contains(&impressao(bytes))
}

/// Pasta das cópias guardadas pela migração. Nada nela volta a ser candidato ao abrir.
pub const PRESERVADAS: &str = "copias-preservadas";
/// Registro durável dos reinícios da contagem (ver `migrar`), entregue à página em `__BANCADA_REVISOES_REINICIADAS__`.
const REINICIOS: &str = "revisoes-reiniciadas.json";

/// Um circuito que a página recebeu (`original`, os bytes como chegaram) e a conversão dele com envelope.
pub struct Par {
    pub original: String,
    pub envelope: String,
}

/// Escreve num temporário, força a ida ao disco e troca pelo destino. Se falhar, o temporário sai.
fn escrever_e_trocar(tmp: &Path, destino: &Path, bytes: &[u8], renomear: &dyn Fn(&Path, &Path) -> io::Result<()>)
    -> io::Result<()> {
    let r = (|| {
        let mut f = fs::File::create(tmp)?;
        f.write_all(bytes)?;
        ir_ao_disco(&f)?;
        drop(f);
        renomear(tmp, destino)
    })();
    if r.is_err() { let _ = fs::remove_file(tmp); }
    r
}

/// Guarda os bytes em `copias-preservadas`, com nome tirado da impressão. Repetir não duplica nada.
fn preservar(pasta: &Path, bytes: &[u8], renomear: &dyn Fn(&Path, &Path) -> io::Result<()>) -> io::Result<()> {
    let base = format!("circuito-{:016x}", impressao(bytes));
    let mut k = 0u32;
    loop {
        let nome = if k == 0 { format!("{base}.json") } else { format!("{base}-{k}.json") };
        let destino = pasta.join(&nome);
        match fs::read(&destino) {
            Ok(b) if b == bytes => return Ok(()),
            Ok(_) => k += 1,
            Err(e) if e.kind() == io::ErrorKind::NotFound =>
                return escrever_e_trocar(&pasta.join(format!("{nome}.tmp")), &destino, bytes, renomear),
            Err(e) => return Err(e),
        }
    }
}

/// Junta os pares novos ao registro dos reinícios (o par novo de um mesmo original vale) e grava de uma vez.
fn registrar_reinicio(pasta: &Path, novos: &[&Par], renomear: &dyn Fn(&Path, &Path) -> io::Result<()>)
    -> io::Result<()> {
    use serde_json::{json, Value};
    let destino = pasta.join(REINICIOS);
    let mut lista: Vec<Value> = match fs::read(&destino) {
        Ok(b) => match serde_json::from_slice::<Value>(&b) {
            Ok(Value::Array(v)) => v,
            _ => { preservar(pasta, &b, renomear)?; Vec::new() }     // registro estragado: guardado, e recomeça
        },
        Err(e) if e.kind() == io::ErrorKind::NotFound => Vec::new(),
        Err(e) => return Err(e),
    };
    for par in novos {
        lista.retain(|r| r.get("original").and_then(Value::as_str) != Some(par.original.as_str()));
        lista.push(json!({ "original": par.original, "envelope": par.envelope }));
    }
    let texto = serde_json::to_string(&Value::Array(lista)).map_err(io::Error::other)?;
    escrever_e_trocar(&pasta.join(format!("{REINICIOS}.tmp")), &destino, texto.as_bytes(), renomear)
}

/// O registro dos reinícios, como a página espera; sem registro, ou estragado, a lista vazia.
pub fn reinicios(pasta: &Path) -> serde_json::Value {
    fs::read(pasta.join(PRESERVADAS).join(REINICIOS)).ok()
        .and_then(|b| serde_json::from_slice::<serde_json::Value>(&b).ok())
        .filter(serde_json::Value::is_array)
        .unwrap_or_else(|| serde_json::Value::Array(Vec::new()))
}

/// Migração das cópias sem envelope (e reinício da contagem), pedida pela página depois que a pessoa escolheu qual
/// circuito continua (contrato em docs/ARQUITETURA.md). `texto` é o escolhido, já com envelope; `pares`, cada cópia que
/// a página recebeu com a conversão dela. Ordem:
/// 1. confere que toda cópia ativa no disco é conhecida (veio da página, foi entregue a ela ou gravada por este
///    programa); se não, para sem mudar nada;
/// 2. guarda em `copias-preservadas` os bytes de toda cópia ativa e de todo original, e, no reinício, o registro dos
///    pares cujo original não está no disco (o do navegador), antes de publicar;
/// 3. troca a reserva pela conversão do atual de antes (ou da própria reserva);
/// 4. tira os temporários que sobraram (já guardados);
/// 5. publica o escolhido por último.
///
/// Repetir com os mesmos dados não muda nada; depois de uma falha no meio, repetir completa o que faltou.
pub fn migrar(pasta: &Path, texto: &str, pares: &[Par], reiniciar: bool) -> io::Result<()> {
    let mut lista = presas_ao_abrir();
    if let Err(e) = migrar_com(pasta, texto, pares, reiniciar, &lista, &|de, para| fs::rename(de, para)) {
        // como na gravação: o trabalho fica no temporário, entre as cópias da próxima abertura, sem tocar nas outras
        if integro(texto) { let _ = deixar_no_temporario(pasta, texto); }
        return Err(e);
    }
    // a que segue presa continua por ler: é guardada quando soltar
    lista.retain(|p| p.parent() != Some(pasta) || matches!(fs::File::open(p), Err(e) if e.kind() != io::ErrorKind::NotFound));
    Ok(())
}

/// Um temporário com o trabalho, se ainda não houver um igual (a página repete a tentativa a cada 5 s).
fn deixar_no_temporario(pasta: &Path, texto: &str) -> io::Result<()> {
    let _vez = GRAVANDO.lock().unwrap_or_else(|e| e.into_inner());
    if sobras(pasta).iter().any(|s| fs::read(s).is_ok_and(|b| b == texto.as_bytes())) { return Ok(()); }
    let (tmp, _, _) = temporario(pasta);
    let mut f = fs::File::create_new(&tmp)?;
    conhecer(texto.as_bytes());
    gravadas().push((pasta.to_path_buf(), impressao(texto.as_bytes())));
    f.write_all(texto.as_bytes()).and_then(|_| ir_ao_disco(&f))
}

fn migrar_com(pasta: &Path, texto: &str, pares: &[Par], reiniciar: bool, presas: &[PathBuf],
    renomear: &dyn Fn(&Path, &Path) -> io::Result<()>) -> io::Result<()> {
    if !integro(texto) || pares.iter().any(|p| !integro(&p.envelope)) {
        return Err(io::Error::new(io::ErrorKind::InvalidData, "migração com circuito incompleto: nada foi mudado"));
    }
    let _vez = GRAVANDO.lock().unwrap_or_else(|e| e.into_inner());
    fs::create_dir_all(pasta)?;
    let (atual, anterior) = (pasta.join(ATUAL), pasta.join(ANTERIOR));
    let mut ativas: Vec<(PathBuf, Vec<u8>)> = Vec::new();
    for c in [atual.clone(), anterior.clone()].into_iter().chain(sobras(pasta)) {
        match fs::read(&c) {
            Ok(b) => ativas.push((c, b)),
            Err(e) if e.kind() == io::ErrorKind::NotFound => {}
            // temporário ou reserva provisória que não dá para ler agora: não é tocado, e não para a migração
            Err(_) if c != atual && c != anterior => {}
            Err(e) => return Err(e),
        }
    }
    let da_pagina = |b: &[u8]| b == texto.as_bytes()
        || pares.iter().any(|p| b == p.original.as_bytes() || b == p.envelope.as_bytes());
    for (c, b) in &ativas {
        // presa ao abrir: a página não a viu, mas ela é guardada aqui embaixo, com as outras, antes de qualquer troca
        if presas.contains(c) { continue; }
        if std::str::from_utf8(b).is_ok_and(integro) && !da_pagina(b) && !conhecida(b) {
            let nome = c.file_name().unwrap_or_default().to_string_lossy();
            return Err(io::Error::other(format!("{nome} mudou fora do programa: a migração não seguiu")));
        }
    }
    for b in pares.iter().map(|p| p.envelope.as_str()).chain([texto]) { conhecer(b.as_bytes()); }
    let guardadas = pasta.join(PRESERVADAS);
    fs::create_dir_all(&guardadas)?;
    // o escolhido e as conversões saem do que já está guardado: não precisam de cópia
    let derivada = |b: &[u8]| b == texto.as_bytes() || pares.iter().any(|p| b == p.envelope.as_bytes());
    let porta = Porta { pasta, texto: texto.as_bytes(), linha: linhagem(texto.as_bytes()), dispensa: &derivada, renomear };
    let trocar = |de: &Path, para: &Path| porta.trocar(de, para);
    for b in ativas.iter().map(|(_, b)| b.as_slice()).filter(|b| !porta.pode_sair(b))
        .chain(pares.iter().map(|p| p.original.as_bytes())) {
        preservar(&guardadas, b, renomear)?;
    }
    if reiniciar {
        let fora: Vec<&Par> = pares.iter()
            .filter(|p| !ativas.iter().any(|(_, b)| b == p.original.as_bytes())).collect();
        if !fora.is_empty() { registrar_reinicio(&guardadas, &fora, renomear)?; }
    }
    let conteudo = |c: &Path| ativas.iter().find(|(p, _)| p == c).map(|(_, b)| b.as_slice());
    let convertida = |b: &[u8]| pares.iter().find_map(|p| {
        (p.original.as_bytes() == b || p.envelope.as_bytes() == b).then_some(p.envelope.as_bytes())
    });
    // quando o escolhido é o próprio atual (o caso da migração silenciosa), a reserva continua sendo a de antes, convertida
    let sem_envelope = |b: &[u8]| serde_json::from_slice::<serde_json::Value>(b).ok().map(|mut v| {
        if let Some(o) = v.as_object_mut() { o.remove("salvamento"); }
        v
    });
    let mesmo_circuito = |b: &[u8]| sem_envelope(b).is_some_and(|v| Some(v) == sem_envelope(texto.as_bytes()));
    let reserva = conteudo(&atual).filter(|b| !mesmo_circuito(b)).and_then(convertida)
        .or_else(|| conteudo(&anterior).and_then(convertida));
    let (tmp, _, _) = temporario(pasta);
    if let Some(r) = reserva.filter(|r| conteudo(&anterior) != Some(*r)) {
        escrever_e_trocar(&tmp, &anterior, r, &trocar)?;
    }
    for (c, _) in ativas.iter().filter(|(c, _)| *c != atual && *c != anterior) {
        porta.tirar(c)?;
    }
    if conteudo(&atual) != Some(texto.as_bytes()) {
        escrever_e_trocar(&tmp, &atual, texto.as_bytes(), &trocar)?;
    }
    reler(&atual, texto)?;
    gravadas().push((pasta.to_path_buf(), impressao(texto.as_bytes())));
    Ok(())
}

#[cfg(test)]
mod testes {
    use super::*;

    /// Pasta de teste na pasta temporária, apagada no fim do teste, também quando ele falha.
    struct Pasta(PathBuf);
    impl std::ops::Deref for Pasta {
        type Target = Path;
        fn deref(&self) -> &Path { &self.0 }
    }
    impl Drop for Pasta {
        fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); }
    }
    fn pasta(nome: &str) -> Pasta {
        let p = std::env::temp_dir().join(format!("bancada-teste-salvamento-{nome}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&p);
        fs::create_dir_all(&p).unwrap();
        Pasta(p)
    }
    fn nomes_das_sobras(p: &Path) -> Vec<String> {
        sobras(p).iter().map(|s| s.file_name().unwrap().to_string_lossy().to_string()).collect()
    }
    fn textos(p: &Path) -> Vec<String> { candidatos(p, |_| {}).into_iter().map(|c| c.texto).collect() }
    fn ler(p: &Path) -> Option<String> { fs::read_to_string(p.join(ATUAL)).ok() }
    const C1: &str = r#"{"version":1,"components":[{"id":"a","type":"LED","x":10,"y":20}],"wires":[]}"#;
    const C2: &str = r#"{"version":1,"components":[{"id":"a","type":"LED","x":10,"y":20},{"id":"b","type":"SWITCH","x":0,"y":0}],"wires":[{"id":"w","from":{"comp":"b","pin":"out"},"to":{"comp":"a","pin":"in"}}]}"#;
    /// Um circuito que passa no filtro daqui mas que o simulador recusa (tipo de peça que não existe).
    const TIPO_DESCONHECIDO: &str = r#"{"version":1,"components":[{"id":"z","type":"NAO_EXISTE","x":1,"y":1}],"wires":[]}"#;
    /// O atual que não deixa ser trocado (aberto sem permitir apagar), como um antivírus segurando o arquivo. Só no
    /// Windows: no Linux o arquivo aberto pode ser trocado, e a função do sistema não existe (validação da 2.1.1).
    #[cfg(windows)]
    fn prender(caminho: &Path) -> fs::File {
        use std::os::windows::fs::OpenOptionsExt;
        fs::OpenOptions::new().read(true).share_mode(1).open(caminho).unwrap()   // só FILE_SHARE_READ
    }

    #[test]
    fn copia_ilegivel_e_pulada_com_a_causa_anotada() {
        let p = pasta("ilegivel");
        let ver = || { let mut n = Vec::new(); let c = candidatos(&p, |t| n.push(t.to_string())); (c.len(), n) };
        assert_eq!(ver(), (0, vec![]), "sem cópia nenhuma não é erro");
        fs::write(p.join(ATUAL), [&C1.as_bytes()[..30], &[0xC3]].concat()).unwrap();   // UTF-8 cortado no meio de uma letra
        fs::write(p.join(ANTERIOR), &C1[..40]).unwrap();
        fs::write(p.join("circuito.json.1-1.tmp"), C2).unwrap();
        fs::create_dir(p.join("circuito.json.1-2.tmp")).unwrap();    // não dá para ler
        let (boas, notas) = ver();
        assert_eq!(boas, 1, "a cópia boa continua valendo");
        assert_eq!(notas.len(), 3);
        assert_eq!(notas[0], "cópia do circuito pulada ao abrir (circuito.json): texto UTF-8 inválido");
        assert_eq!(notas[1], "cópia do circuito pulada ao abrir (circuito-anterior.json): não é um circuito inteiro");
        assert!(notas[2].starts_with("cópia do circuito pulada ao abrir (circuito.json.1-2.tmp): "));
    }

    fn guardadas(p: &Path) -> Vec<Vec<u8>> {
        fs::read_dir(p.join(PRESERVADAS)).map(|l| l.flatten().map(|e| fs::read(e.path()).unwrap()).collect()).unwrap_or_default()
    }

    // o arquivo principal preso por outro programa ao abrir: antes, a cópia anterior abria sem aviso, e a gravação seguinte
    // passava por cima da mais nova
    #[cfg(windows)]
    #[test]
    fn principal_preso_e_percebido_e_guardado_antes_de_gravar_por_cima() {
        use std::os::windows::fs::OpenOptionsExt;
        use std::time::Duration;
        let p = pasta("principal-preso");
        gravar(&p, C1, &[]).unwrap();
        gravar(&p, C2, &[]).unwrap();
        assert!(!principal_preso(&p, Duration::ZERO));
        let trava = fs::OpenOptions::new().read(true).share_mode(0).open(p.join(ATUAL)).unwrap();
        assert!(principal_preso(&p, Duration::from_millis(300)));
        let copias = candidatos(&p, |_| {});
        assert!(principal_pulado(&p, &copias));
        assert_eq!(copias.iter().map(|c| c.texto.as_str()).collect::<Vec<_>>(), [C1]);
        // ainda preso: a gravação não passa por cima, e a página avisa que falhou
        assert!(gravar(&p, C1, &[]).is_err());
        assert_eq!(nomes_das_sobras(&p).len(), 1, "o circuito novo ficou no temporário");
        drop(trava);
        assert_eq!(ler(&p).as_deref(), Some(C2));
        gravar(&p, C1, &[]).unwrap();
        gravar(&p, C1, &[]).unwrap();
        assert_eq!(guardadas(&p), [C2.as_bytes()], "a mais nova ficou guardada, uma vez só");
        assert!(!principal_preso(&pasta("sem-principal"), Duration::ZERO), "sem arquivo não há o que esperar");
    }

    // achado na VM (22/12/2026): com cópias sem envelope, a gravação passa pela migração, que recusava para sempre o arquivo
    // que estava preso ao abrir, e o salvamento automático falhava a sessão inteira
    #[cfg(windows)]
    #[test]
    fn migracao_segue_depois_de_abrir_com_uma_copia_presa_e_guarda_os_bytes_dela() {
        use std::os::windows::fs::OpenOptionsExt;
        const NOVO: &str = r#"{"version":1,"components":[{"id":"n","type":"LED","x":1,"y":1}],"wires":[],"salvamento":{"hora":5,"revisao":1}}"#;
        const C1_ENV: &str = r#"{"version":1,"components":[{"id":"a","type":"LED","x":10,"y":20}],"wires":[],"salvamento":{"hora":1,"revisao":0}}"#;
        for presa in [ATUAL, ANTERIOR] {
            let p = pasta(&format!("migrar-presa-{presa}"));
            let outra = if presa == ATUAL { ANTERIOR } else { ATUAL };
            // conteúdo só deste caso: as cópias conhecidas são uma lista só para todos os testes
            let mais_nova = C2.replace("\"x\":0", &format!("\"x\":{}", 700 + presa.len()));
            fs::write(p.join(presa), &mais_nova).unwrap();
            fs::write(p.join(outra), C1).unwrap();
            let trava = fs::OpenOptions::new().read(true).share_mode(0).open(p.join(presa)).unwrap();
            assert_eq!(candidatos(&p, |_| {}).len(), 1);
            let pares = [Par { original: C1.to_string(), envelope: C1_ENV.to_string() }];
            assert!(migrar(&p, NOVO, &pares, false).is_err(), "{presa}: ainda preso, nada muda");
            drop(trava);
            assert_eq!(fs::read_to_string(p.join(presa)).unwrap(), mais_nova);
            migrar(&p, NOVO, &pares, false).unwrap();
            assert_eq!(ler(&p).as_deref(), Some(NOVO));
            assert!(guardadas(&p).contains(&mais_nova.clone().into_bytes()), "{presa}: a cópia que estava presa sumiu");
            // só vale para o que foi pulado ao abrir: uma mudança de fora, depois, continua barrada
            fs::write(p.join(ATUAL), mais_nova.replace("700", "900").replace("712", "912").replace("721", "921")).unwrap();
            assert!(migrar(&p, NOVO, &pares, false).is_err(), "{presa}: passou por cima de um arquivo que ninguém conhece");
        }
    }

    // irmãos do achado da VM: cópias dos dois formatos misturadas, qualquer uma presa ao abrir. A página usa `migrar` se alguma
    // cópia que recebeu não tem envelope, e `gravar` se todas têm; nos dois caminhos o salvamento volta quando o arquivo é solto
    #[cfg(windows)]
    #[test]
    fn formatos_misturados_com_uma_copia_presa_voltam_a_gravar_e_nada_se_perde() {
        use std::os::windows::fs::OpenOptionsExt;
        let circuito = |id: &str, env: Option<u32>| format!(r#"{{"version":1,"components":[{{"id":"{id}","type":"LED","x":1,"y":1}}],"wires":[]{}}}"#,
            env.map(|r| format!(r#","salvamento":{{"hora":{r},"revisao":{r}}}"#)).unwrap_or_default());
        for presa in [ATUAL, ANTERIOR] {
            for env_presa in [None, Some(7)] {
                for env_livre in [None, Some(6)] {
                    let caso = format!("{presa}-{}-{}", env_presa.is_some(), env_livre.is_some());
                    let p = pasta(&format!("mistura-{caso}"));
                    let livre = if presa == ATUAL { ANTERIOR } else { ATUAL };
                    let (texto_preso, texto_livre) = (circuito(&format!("preso-{caso}"), env_presa), circuito(&format!("livre-{caso}"), env_livre));
                    fs::write(p.join(presa), &texto_preso).unwrap();
                    fs::write(p.join(livre), &texto_livre).unwrap();
                    let trava = fs::OpenOptions::new().read(true).share_mode(0).open(p.join(presa)).unwrap();
                    let copias = candidatos(&p, |_| {});
                    assert_eq!(copias.iter().map(|c| c.texto.clone()).collect::<Vec<_>>(), [texto_livre.clone()], "{caso}");
                    let novo = circuito(&format!("novo-{caso}"), Some(8));
                    let salvar = || if env_livre.is_none() {
                        migrar(&p, &novo, &[Par { original: texto_livre.clone(), envelope: circuito(&format!("livre-{caso}"), Some(0)) }], false)
                    } else {
                        gravar(&p, &novo, &[])
                    };
                    // preso: pode falhar várias vezes, e o que estava preso não é tocado
                    for _ in 0..3 { assert!(salvar().is_err(), "{caso}: gravou com o arquivo preso"); }
                    drop(trava);
                    assert_eq!(fs::read_to_string(p.join(presa)).unwrap(), texto_preso, "{caso}");
                    salvar().unwrap_or_else(|e| panic!("{caso}: solto, não voltou a gravar: {e}"));
                    // o de agora é o principal, e a próxima abertura o encontra
                    assert_eq!(ler(&p).as_deref(), Some(novo.as_str()), "{caso}");
                    let depois = candidatos(&p, |_| {});
                    assert!(!principal_pulado(&p, &depois) && depois[0].principal && depois[0].texto == novo, "{caso}");
                    if presa == ATUAL {
                        assert!(guardadas(&p).contains(&texto_preso.clone().into_bytes()), "{caso}: a mais nova, que estava presa, sumiu");
                    }
                    // e a sessão continua gravando
                    let seguinte = circuito(&format!("seguinte-{caso}"), Some(9));
                    gravar(&p, &seguinte, &[]).unwrap();
                    assert_eq!(ler(&p).as_deref(), Some(seguinte.as_str()), "{caso}");
                    assert!(nomes_das_sobras(&p).is_empty(), "{caso}: sobrou temporário");
                }
            }
        }
    }

    #[cfg(windows)]
    #[test]
    fn principal_preso_por_um_instante_nao_pergunta() {
        use std::os::windows::fs::OpenOptionsExt;
        use std::time::Duration;
        let p = pasta("principal-instante");
        gravar(&p, C1, &[]).unwrap();
        let trava = fs::OpenOptions::new().read(true).share_mode(0).open(p.join(ATUAL)).unwrap();
        let fio = std::thread::spawn(move || { std::thread::sleep(Duration::from_millis(500)); drop(trava) });
        assert!(!principal_preso(&p, Duration::from_secs(5)));
        fio.join().unwrap();
    }

    #[test]
    fn copia_estragada_ou_recusada_fica_guardada_antes_da_gravacao() {
        let p = pasta("estragada-guardada");
        fs::write(p.join(ATUAL), &C1[..40]).unwrap();
        assert!(principal_pulado(&p, &candidatos(&p, |_| {})));
        gravar(&p, C2, &[TIPO_DESCONHECIDO.to_string()]).unwrap();
        let mut g = guardadas(&p);
        g.sort();
        let mut esperado = [C1.as_bytes()[..40].to_vec(), TIPO_DESCONHECIDO.as_bytes().to_vec()];
        esperado.sort();
        assert_eq!(g, esperado);
        assert_eq!(ler(&p).as_deref(), Some(C2));
        assert!(!principal_pulado(&p, &candidatos(&p, |_| {})));
        // numa abertura nova, a cópia sem linhagem (até a 2.2.1-rc.6) é guardada uma vez; daí em diante, gravar não guarda nada
        for t in [C1, C2, C1, C2] { gravar(&p, t, &[]).unwrap(); }
        assert_eq!(guardadas(&p).len(), 3);
    }

    #[test]
    fn grava_e_le_de_volta() {
        let p = pasta("simples");
        gravar(&p, C1, &[]).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(C1));
        gravar(&p, C2, &[]).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(C2));
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1);
        assert!(nomes_das_sobras(&p).is_empty());
    }

    #[test]
    fn atual_estragado_ainda_deixa_a_reserva_entre_as_copias() {
        let p = pasta("estragado");
        gravar(&p, C1, &[]).unwrap();
        gravar(&p, C2, &[]).unwrap();
        fs::write(p.join(ATUAL), &C2[..20]).unwrap();   // como se a energia caísse no meio da escrita
        assert_eq!(textos(&p), vec![C1.to_string()]);
    }

    #[test]
    fn temporario_pela_metade_nao_e_entregue_e_sai_na_gravacao_seguinte() {
        let p = pasta("temporario");
        gravar(&p, C1, &[]).unwrap();
        fs::write(p.join("circuito.json.99-0.tmp"), &C2[..10]).unwrap();   // de uma abertura anterior, pela metade
        assert_eq!(textos(&p), vec![C1.to_string()]);
        gravar(&p, C2, &[]).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(C2));
        assert!(nomes_das_sobras(&p).is_empty());
    }

    #[test]
    fn recusa_circuito_incompleto_e_pasta_vazia_nao_tem_nada() {
        let p = pasta("vazia");
        assert!(gravar(&p, "{\"components\":[", &[]).is_err());
        assert!(gravar(&p, "{}", &[]).is_err());
        assert!(textos(&p).is_empty());
    }

    // auditoria de 29/10/2026: duas gravações ao mesmo tempo (duas janelas, ou dois processos) usavam o mesmo
    // temporário, e uma podia trocar o arquivo pelo temporário que a outra ainda escrevia
    #[test]
    fn gravacoes_ao_mesmo_tempo_nunca_deixam_copia_ilegivel() {
        let p = pasta("concorrente");
        gravar(&p, C1, &[]).unwrap();
        let grande = |marca: usize| {
            let pecas: Vec<String> = (0..3000).map(|i| format!(r#"{{"id":"{marca}-{i}","type":"LED","x":{i},"y":0}}"#)).collect();
            format!(r#"{{"version":1,"components":[{}],"wires":[]}}"#, pecas.join(","))
        };
        let (a, b) = (grande(1), grande(2));
        let fios: Vec<_> = [a.clone(), b.clone()].into_iter().map(|texto| {
            let p = p.to_path_buf();
            std::thread::spawn(move || for _ in 0..40 { let _ = gravar(&p, &texto, &[]); })
        }).collect();
        let mut leituras = 0;
        while !fios.iter().all(|f| f.is_finished()) {
            if let Ok(t) = fs::read_to_string(p.join(ATUAL)) {
                assert!(integro(&t), "circuito.json ilegível no meio das gravações");
                leituras += 1;
            }
        }
        for f in fios { f.join().unwrap(); }
        gravar(&p, &a, &[]).unwrap();     // uma gravação confirmada no fim limpa o que sobrou das que falharam
        assert_eq!(ler(&p).as_deref(), Some(a.as_str()));
        assert!(nomes_das_sobras(&p).is_empty(), "sobrou temporário: {:?}", nomes_das_sobras(&p));
        assert!(leituras > 0);
    }

    // auditoria rodada 2 (29/10/2026): um atual estragado não pode virar a reserva
    #[test]
    fn atual_estragado_nao_substitui_a_reserva_boa() {
        let p = pasta("reserva");
        gravar(&p, C1, &[]).unwrap();
        gravar(&p, C2, &[]).unwrap();                       // reserva = C1, atual = C2
        fs::write(p.join(ATUAL), &C2[..20]).unwrap();  // o atual se estraga
        gravar(&p, C1, &[]).unwrap();
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1, "a reserva virou o atual estragado");
    }

    // BL-NR-03 (caso N09): um atual que abre como JSON mas tem `null` na lista não pode virar a reserva boa
    #[test]
    fn atual_com_peca_nula_nao_substitui_a_reserva_boa() {
        let p = pasta("semantica");
        fs::write(p.join(ATUAL), r#"{"version":1,"components":[null],"wires":[]}"#).unwrap();
        fs::write(p.join(ANTERIOR), C1).unwrap();
        gravar(&p, C2, &[]).unwrap();
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1);
        assert_eq!(ler(&p).as_deref(), Some(C2));
    }

    #[test]
    fn integro_confere_as_pecas_e_os_fios() {
        assert!(integro(C1) && integro(C2) && integro(TIPO_DESCONHECIDO));
        for ruim in [
            r#"{"components":[null],"wires":[]}"#,
            r#"{"components":[{"id":"a"}],"wires":[]}"#,
            r#"{"components":[{"id":"a","type":"LED","x":"1","y":0}],"wires":[]}"#,
            r#"{"components":[],"wires":[null]}"#,
            r#"{"components":[],"wires":[{"id":"w","from":{"comp":"a"},"to":{"comp":"b","pin":"in"}}]}"#,
        ] {
            assert!(!integro(ruim), "aceitou: {ruim}");
        }
    }

    // BL-NR-01 e BL-NR-03-R (casos N04, N05 e N11 do auditor): ao abrir não se promove, não se copia e não se apaga
    // nada. Atual com tipo desconhecido, reserva boa e dois temporários: a página recebe todas as cópias que abrem
    #[test]
    fn ao_abrir_todas_as_copias_vao_para_a_pagina_e_nada_e_apagado() {
        let p = pasta("abrir");
        fs::write(p.join(ATUAL), TIPO_DESCONHECIDO).unwrap();
        fs::write(p.join(ANTERIOR), C1).unwrap();
        fs::write(p.join("circuito.json.77-0.tmp"), C2).unwrap();
        fs::write(p.join("circuito-anterior.json.77-1.tmp"), C1).unwrap();     // sobra da rc.4
        let antes = nomes_das_sobras(&p);
        let c = textos(&p);
        assert_eq!(c.len(), 4);
        for t in [TIPO_DESCONHECIDO, C1, C2] { assert!(c.contains(&t.to_string())); }
        assert_eq!(nomes_das_sobras(&p), antes);
        assert_eq!(fs::read_to_string(p.join(ATUAL)).unwrap(), TIPO_DESCONHECIDO);
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1);
    }

    // BL-NR-01 (caso N05): a troca falha de verdade (há uma pasta no lugar do atual). O temporário novo fica no disco
    // e vai para a página; a gravação confirmada seguinte, quando a troca voltar a dar certo, limpa
    #[test]
    fn troca_que_falha_deixa_o_temporario_novo_entre_as_copias() {
        let p = pasta("promocao-falha");
        fs::create_dir_all(p.join(ATUAL)).unwrap();
        assert!(gravar(&p, C1, &[]).is_err());
        assert_eq!(textos(&p), vec![C1.to_string()]);
        assert_eq!(nomes_das_sobras(&p).len(), 1);
        fs::remove_dir(p.join(ATUAL)).unwrap();
        gravar(&p, C2, &[]).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(C2));
        assert!(nomes_das_sobras(&p).is_empty());
    }

    // BL-NR-04: a reserva vira reserva por renomeação, com a data dela; nada é copiado, e ela continua sendo a de antes
    #[test]
    fn reserva_por_renomeacao_guarda_a_data_do_atual_de_antes() {
        let p = pasta("data");
        gravar(&p, C1, &[]).unwrap();
        let data = fs::metadata(p.join(ATUAL)).unwrap().modified().unwrap();
        std::thread::sleep(std::time::Duration::from_millis(30));
        gravar(&p, C2, &[]).unwrap();
        assert_eq!(fs::metadata(p.join(ANTERIOR)).unwrap().modified().unwrap(), data);
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1);
    }

    // a troca final falha (atual preso): o atual e a reserva ficam como estavam, e o novo fica entre as cópias
    #[cfg(windows)]
    #[test]
    fn atual_preso_nao_perde_nenhuma_copia() {
        let p = pasta("troca-presa");
        gravar(&p, C1, &[]).unwrap();
        gravar(&p, C2, &[]).unwrap();                         // reserva = C1, atual = C2
        let trava = prender(&p.join(ATUAL));
        let novo = C2.replace("\"a\"", "\"novo\"").replace("comp\":\"a", "comp\":\"novo");
        assert!(gravar(&p, &novo, &[]).is_err());
        drop(trava);
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1);
        assert_eq!(fs::read_to_string(p.join(ATUAL)).unwrap(), C2);
        assert!(textos(&p).contains(&novo), "a gravação nova sumiu");
    }

    // N16 (auditoria da rc.5): com o atual que a página recusa, uma falha em qualquer renomeação não pode trocar a
    // reserva boa nem perder o circuito novo. Cada passo falha sozinho e, depois, junto com todos os seguintes (a volta
    // atrás também falha)
    #[test]
    fn falha_em_cada_renomeacao_nao_perde_a_reserva_nem_o_novo() {
        use std::cell::Cell;
        for passo in 1..=3 {
            for e_os_seguintes in [false, true] {
                let p = pasta(&format!("n16-{passo}-{e_os_seguintes}"));
                fs::write(p.join(ATUAL), TIPO_DESCONHECIDO).unwrap();
                fs::write(p.join(ANTERIOR), C1).unwrap();
                textos(&p);                     // entregues ao abrir: nenhuma renomeação a mais para guardar
                let chamada = Cell::new(0);
                let renomear = |de: &Path, para: &Path| {
                    chamada.set(chamada.get() + 1);
                    let falha = if e_os_seguintes { chamada.get() >= passo } else { chamada.get() == passo };
                    if falha { Err(io::Error::other("renomeação negada")) } else { fs::rename(de, para) }
                };
                let r = gravar_com(&p, C2, &[], &renomear);
                let caso = format!("passo {passo}, seguintes {e_os_seguintes}");
                assert!(r.is_err(), "{caso}: devia falhar");
                assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), C1, "{caso}: a reserva boa foi trocada");
                assert!(textos(&p).contains(&C2.to_string()), "{caso}: o circuito novo sumiu");
            }
        }
    }

    // N01/N23: chamadas ao mesmo tempo acontecem uma depois da outra; no fim, o atual é uma delas e a reserva, a outra
    #[test]
    fn duas_gravacoes_ao_mesmo_tempo_acontecem_uma_depois_da_outra() {
        let p = pasta("trava");
        gravar(&p, C1, &[]).unwrap();
        let fios: Vec<_> = [C1, C2].into_iter().map(|t| {
            let p = p.to_path_buf();
            std::thread::spawn(move || gravar(&p, t, &[]))
        }).collect();
        for f in fios { f.join().unwrap().unwrap(); }
        let (atual, reserva) = (ler(&p).unwrap(), fs::read_to_string(p.join(ANTERIOR)).unwrap());
        assert!(atual == C1 || atual == C2);
        assert!(reserva == C1 || reserva == C2);
        assert!(nomes_das_sobras(&p).is_empty());
    }

    // contrato com a página (rc.5): o envelope com `salvamento` (hora e revisão) é gravado e devolvido byte a byte
    #[test]
    fn envelope_da_pagina_vai_e_volta_sem_mudar_um_byte() {
        let p = pasta("envelope");
        let envelope = r#"{"version":1,"components":[{"id":"led1","type":"LED","x":0,"y":0}],"wires":[],"salvamento":{"hora":1793370000000,"revisao":8}}"#;
        gravar(&p, envelope, &[]).unwrap();
        assert_eq!(textos(&p), vec![envelope.to_string()]);
    }

    #[test]
    fn sobra_de_outra_abertura_e_mais_velha_que_qualquer_gravacao_desta() {
        let eu = std::process::id();
        assert!(mais_velha(Path::new("circuito.json.1-5.tmp"), 0) || eu == 1);
        assert!(mais_velha(Path::new(&format!("circuito.json.{eu}-3.tmp")), 4));
        assert!(!mais_velha(Path::new(&format!("circuito.json.{eu}-5.tmp")), 4));
        assert!(mais_velha(Path::new("circuito-anterior.json.9-0.tmp"), 0));
    }

    // migração (rc.6, BL-MIG-01): cada teste usa ids próprios, porque as cópias conhecidas valem para o processo todo
    fn legado(id: &str) -> String {
        format!(r#"{{"version":1,"components":[{{"id":"{id}","type":"LED","x":1,"y":2}}],"wires":[]}}"#)
    }
    fn com_envelope(texto: &str, revisao: u64) -> String {
        format!(r#"{},"salvamento":{{"hora":1793370000000,"revisao":{revisao}}}}}"#, &texto[..texto.len() - 1])
    }
    fn par(original: &str, revisao: u64) -> Par {
        Par { original: original.to_string(), envelope: com_envelope(original, revisao) }
    }
    fn preservadas(p: &Path) -> Vec<String> {
        let mut v: Vec<String> = fs::read_dir(p.join(PRESERVADAS)).map(|l| l.flatten()
            .filter(|e| e.file_name().to_string_lossy().starts_with("circuito-"))
            .map(|e| fs::read_to_string(e.path()).unwrap()).collect()).unwrap_or_default();
        v.sort();
        v
    }

    #[test]
    fn migracao_guarda_os_originais_converte_a_reserva_e_publica_o_escolhido() {
        let p = pasta("migra-simples");
        let (atual, reserva, sobra, local) = (legado("ma"), legado("mb"), legado("mc"), legado("md"));
        fs::write(p.join(ATUAL), &atual).unwrap();
        fs::write(p.join(ANTERIOR), &reserva).unwrap();
        fs::write(p.join("circuito.json.55-0.tmp"), &sobra).unwrap();
        let pares = [par(&atual, 0), par(&reserva, 0), par(&sobra, 0), par(&local, 0)];
        let escolhido = com_envelope(&reserva, 1);
        for vez in 0..2 {                                   // a repetição não muda nada
            migrar(&p, &escolhido, &pares, false).unwrap();
            assert_eq!(ler(&p).as_deref(), Some(escolhido.as_str()), "vez {vez}");
            assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), pares[0].envelope, "vez {vez}");
            assert!(nomes_das_sobras(&p).is_empty(), "vez {vez}");
            let mut esperado = vec![atual.clone(), reserva.clone(), sobra.clone(), local.clone()];
            esperado.sort();
            assert_eq!(preservadas(&p), esperado, "vez {vez}");
        }
        assert!(textos(&p).iter().all(|t| t.contains("\"salvamento\"")), "sobrou cópia sem envelope entre as ativas");
        assert!(reinicios(&p).as_array().unwrap().is_empty());
    }

    #[test]
    fn migracao_nao_passa_por_cima_de_copia_que_ninguem_conhece() {
        let p = pasta("migra-estranha");
        let estranha = legado("mestranha-de-outro-programa");
        fs::write(p.join(ATUAL), &estranha).unwrap();
        let local = legado("mf");
        assert!(migrar(&p, &com_envelope(&local, 1), &[par(&local, 0)], false).is_err());
        assert_eq!(ler(&p).as_deref(), Some(estranha.as_str()));
        assert!(!p.join(PRESERVADAS).exists());
    }

    // a página recusa o atual (tipo que não existe): ele não vem entre os pares, mas foi entregue a ela ao abrir
    #[test]
    fn copia_que_a_pagina_recusou_e_guardada_e_sai_das_ativas() {
        let p = pasta("migra-recusada");
        let recusada = TIPO_DESCONHECIDO.replace("\"z\"", "\"mrecusada\"");
        let reserva = legado("mg");
        fs::write(p.join(ATUAL), &recusada).unwrap();
        fs::write(p.join(ANTERIOR), &reserva).unwrap();
        assert_eq!(textos(&p).len(), 2);                    // a abertura entrega as duas
        let pares = [par(&reserva, 0)];
        let escolhido = com_envelope(&reserva, 1);
        migrar(&p, &escolhido, &pares, false).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(escolhido.as_str()));
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), pares[0].envelope);
        assert!(preservadas(&p).contains(&recusada));
    }

    // falha em cada renomeação: nenhum original some (ou está ativo, ou guardado) e repetir completa a migração
    #[test]
    fn falha_no_meio_da_migracao_nao_perde_original_e_a_repeticao_completa() {
        use std::cell::Cell;
        for passo in 1..=7 {
            let p = pasta(&format!("migra-falha-{passo}"));
            let (atual, reserva, sobra, local) =
                (legado(&format!("mh{passo}")), legado(&format!("mi{passo}")), legado(&format!("mj{passo}")), legado(&format!("mk{passo}")));
            fs::write(p.join(ATUAL), &atual).unwrap();
            fs::write(p.join(ANTERIOR), &reserva).unwrap();
            fs::write(p.join("circuito.json.66-0.tmp"), &sobra).unwrap();
            let pares = [par(&atual, 0), par(&reserva, 0), par(&sobra, 0), par(&local, 0)];
            let escolhido = com_envelope(&atual, 1);
            let chamada = Cell::new(0);
            let renomear = |de: &Path, para: &Path| {
                chamada.set(chamada.get() + 1);
                if chamada.get() == passo { Err(io::Error::other("renomeação negada")) } else { fs::rename(de, para) }
            };
            let r = migrar_com(&p, &escolhido, &pares, false, &[], &renomear);
            if r.is_ok() { assert!(passo > 6, "passo {passo}: devia falhar"); }
            let mut guardado = preservadas(&p);
            guardado.extend(textos(&p));
            for o in [&atual, &reserva, &sobra] {
                assert!(guardado.contains(o), "passo {passo}: o original sumiu: {o}");
            }
            migrar(&p, &escolhido, &pares, false).unwrap();
            assert_eq!(ler(&p).as_deref(), Some(escolhido.as_str()), "passo {passo}");
            assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), pares[1].envelope, "passo {passo}");
            assert!(nomes_das_sobras(&p).is_empty(), "passo {passo}");
            assert_eq!(preservadas(&p).len(), 4, "passo {passo}");
        }
    }

    // reinício da contagem: o par do que não está no disco (o do navegador) vai para o registro, que não duplica. Na
    // repetição, o atual de antes já saiu do disco e entra também: não atrapalha, a página só usa o par que bate
    #[test]
    fn reinicio_registra_o_par_do_navegador_e_a_repeticao_nao_duplica() {
        let p = pasta("migra-reinicio");
        let no_disco = com_envelope(&legado("ml"), 9_007_199_254_740_991);
        let no_navegador = com_envelope(&legado("mm"), 9_007_199_254_740_991);
        fs::write(p.join(ATUAL), &no_disco).unwrap();
        let pares = [Par { original: no_disco.clone(), envelope: com_envelope(&legado("ml"), 0) },
                     Par { original: no_navegador.clone(), envelope: com_envelope(&legado("mm"), 0) }];
        let escolhido = com_envelope(&legado("mm"), 1);
        migrar(&p, &escolhido, &pares, true).unwrap();
        let primeira = reinicios(&p);
        assert_eq!(primeira.as_array().unwrap().len(), 1);
        assert_eq!(primeira[0]["original"], no_navegador.as_str());
        assert_eq!(primeira[0]["envelope"], pares[1].envelope.as_str());
        for _ in 0..2 { migrar(&p, &escolhido, &pares, true).unwrap(); }
        let registro = reinicios(&p);
        let lista = registro.as_array().unwrap();
        assert_eq!(lista.len(), 2);
        assert_eq!(lista.iter().filter(|r| r["original"] == no_navegador.as_str()).count(), 1);
        assert_eq!(ler(&p).as_deref(), Some(escolhido.as_str()));
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), pares[0].envelope);
        assert!(textos(&p).iter().all(|t| !t.contains("9007199254740991")));
    }

    #[test]
    fn migracao_recusa_envelope_incompleto_sem_mudar_nada() {
        let p = pasta("migra-incompleta");
        let atual = legado("mn");
        fs::write(p.join(ATUAL), &atual).unwrap();
        let ruim = [Par { original: atual.clone(), envelope: "{\"components\":[".to_string() }];
        assert!(migrar(&p, &com_envelope(&atual, 1), &ruim, false).is_err());
        assert_eq!(ler(&p).as_deref(), Some(atual.as_str()));
        assert!(!p.join(PRESERVADAS).exists());
    }

    // migração silenciosa (professor, 30/10/2026): a página publica o próprio atual, com envelope. A reserva fica sendo
    // a de antes, convertida, e os dois originais vão para copias-preservadas
    #[test]
    fn migracao_silenciosa_pelo_atual_mantem_a_reserva_de_antes() {
        let p = pasta("migra-silenciosa");
        let (atual, reserva) = (legado("mq"), legado("mr"));
        fs::write(p.join(ATUAL), &atual).unwrap();
        fs::write(p.join(ANTERIOR), &reserva).unwrap();
        assert!(!perguntar_migracao(&p));
        let pares = [par(&atual, 0), par(&reserva, 0)];
        let escolhido = com_envelope(&atual, 1);
        migrar(&p, &escolhido, &pares, false).unwrap();
        assert_eq!(ler(&p).as_deref(), Some(escolhido.as_str()));
        assert_eq!(fs::read_to_string(p.join(ANTERIOR)).unwrap(), pares[1].envelope);
        let mut esperado = vec![atual, reserva];
        esperado.sort();
        assert_eq!(preservadas(&p), esperado);
    }

    // quando pergunta: atual que falta, que não abre, ou temporário íntegro mais novo que ele
    #[test]
    fn so_pergunta_sem_atual_bom_ou_com_temporario_mais_novo() {
        let p = pasta("pergunta");
        assert!(perguntar_migracao(&p), "sem atual");
        fs::write(p.join(ANTERIOR), legado("ms")).unwrap();
        assert!(perguntar_migracao(&p), "só a reserva");
        fs::write(p.join(ATUAL), "{\"components\":[").unwrap();
        assert!(perguntar_migracao(&p), "atual que não abre");
        fs::write(p.join(ATUAL), legado("mt")).unwrap();
        assert!(!perguntar_migracao(&p), "atual bom e reserva");
        let antes = std::time::SystemTime::now() - std::time::Duration::from_secs(60);
        let depois = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        let sobra = p.join("circuito.json.44-0.tmp");
        fs::write(&sobra, legado("mu")).unwrap();
        fs::File::options().write(true).open(&sobra).unwrap().set_modified(antes).unwrap();
        assert!(!perguntar_migracao(&p), "temporário mais velho");
        fs::File::options().write(true).open(&sobra).unwrap().set_modified(depois).unwrap();
        assert!(perguntar_migracao(&p), "temporário mais novo");
        fs::write(&sobra, "{\"comp").unwrap();
        fs::File::options().write(true).open(&sobra).unwrap().set_modified(depois).unwrap();
        assert!(!perguntar_migracao(&p), "temporário pela metade não conta");
    }

    // o Windows reaproveita o número do processo: uma sobra antiga com o nome que a próxima gravação usaria (o do temporário
    // ou o da reserva provisória) não é apagada nem trocada
    #[test]
    fn sobra_com_o_nome_da_proxima_gravacao_nao_some() {
        for prefixo in [PREFIXO_TEMPORARIO, PREFIXO_RESERVA] {
            let p = pasta(&format!("mesmo-nome-{prefixo}"));
            fs::write(p.join(ATUAL), legado("mbase")).unwrap();
            let inicio = GRAVACOES.load(Ordering::SeqCst);       // folga para os outros testes, que contam ao mesmo tempo
            let velhas: Vec<String> = (inicio..inicio + 40).map(|n| {
                let texto = legado(&format!("mesmo-{prefixo}-{n}"));
                fs::write(p.join(format!("{prefixo}{}-{n}.tmp", std::process::id())), &texto).unwrap();
                texto
            }).collect();
            for r in 1..3 { gravar(&p, &com_envelope(&legado("mnovo"), r), &[]).unwrap(); }
            let mut ha = preservadas(&p);
            ha.extend(sobras(&p).iter().map(|s| fs::read_to_string(s).unwrap()));
            for v in &velhas { assert!(ha.contains(v), "sumiu: {v}"); }
        }
    }

    #[test]
    fn so_a_linhagem_prova_que_uma_copia_ficou_para_tras() {
        let env = |l: &str| format!(r#"{{"version":1,"components":[],"wires":[],"salvamento":{{"hora":1,"revisao":99}},"linhagem":{l}}}"#);
        let nova = linhagem(env(r#"{"id":"b","n":4,"veio":[["a",3]],"vistas":[["z",9]]}"#).as_bytes());
        let sai = |l: &str| superada(env(l).as_bytes(), nova.as_ref());
        assert!(sai(r#"{"id":"b","n":3,"veio":[]}"#) && sai(r#"{"id":"a","n":3,"veio":[]}"#));
        assert!(!sai(r#"{"id":"a","n":4,"veio":[]}"#), "a origem andou depois da separação (backup, outro computador)");
        assert!(!sai(r#"{"id":"z","n":1,"veio":[]}"#), "conhecida pela pessoa não é antepassada");
        for torta in [r#"{"id":"b","n":3}"#, r#"{"id":"b","n":-1,"veio":[]}"#, r#"{"id":"b","n":3,"veio":[["a"]]}"#, "7"] { assert!(!sai(torta), "{torta}"); }
        assert!(!superada(C1.as_bytes(), nova.as_ref()) && !superada(C1.as_bytes(), None));
    }

    // achado no ensaio de dias de uso: com cópias antigas, uma presa fazia a migração falhar, e o trabalho não ia a lugar nenhum
    #[cfg(windows)]
    #[test]
    fn migracao_com_copia_presa_nao_perde_o_trabalho() {
        use std::os::windows::fs::OpenOptionsExt;
        for presa in [ATUAL, ANTERIOR, "circuito.json.9-9.tmp", "circuito-anterior.json.9-9.tmp"] {
            let p = pasta(&format!("migra-presa-{presa}"));
            let (aberta, original) = (legado(&format!("aberta-{presa}")), legado(&format!("original-{presa}")));
            fs::write(p.join(if presa == ATUAL { ANTERIOR } else { ATUAL }), &aberta).unwrap();
            fs::write(p.join(presa), &original).unwrap();
            let trava = fs::OpenOptions::new().read(true).share_mode(0).open(p.join(presa)).unwrap();
            assert_eq!(textos(&p), [aberta.clone()]);
            let para = |r: u64| migrar(&p, &com_envelope(&legado(&format!("novo-{presa}")), r), &[par(&aberta, 0)], false);
            let segue = presa != ATUAL && presa != ANTERIOR;
            for _ in 0..3 { assert_eq!(para(1).is_ok(), segue, "{presa}"); }
            assert!(textos(&p).contains(&com_envelope(&legado(&format!("novo-{presa}")), 1)), "{presa}: o trabalho não ficou no disco");
            assert!(nomes_das_sobras(&p).len() <= 1, "{presa}: um temporário por tentativa");
            drop(trava);
            assert_eq!(fs::read_to_string(p.join(presa)).unwrap(), original, "{presa}: tocou na que estava presa");
            para(2).unwrap_or_else(|e| panic!("{presa}: solta, não migrou: {e}"));
            assert!(preservadas(&p).contains(&original), "{presa}: a que estava presa sumiu");
        }
    }

    // F7-05: só há cópia cortada, e ela não é o principal
    #[test]
    fn a_pagina_sabe_que_ha_copia_cortada_fora_o_principal() {
        let sinal = |p: &Path| para_a_pagina(p, |_| {}).contains("window.__BANCADA_COPIA_CORTADA__ = true");
        for nome in [ANTERIOR, "circuito.json.9-9.tmp", "circuito-anterior.json.9-9.tmp"] {
            let p = pasta(&format!("cortada-{nome}"));
            assert!(!sinal(&p));
            fs::write(p.join(nome), b"").unwrap();
            assert!(!sinal(&p), "{nome}: vazio não tem nada para avisar");
            fs::write(p.join(nome), &C1[..30]).unwrap();
            assert!(sinal(&p), "{nome}");
            fs::write(p.join(nome), C1).unwrap();
            assert!(!sinal(&p), "{nome}: inteira");
        }
    }

    #[test]
    fn a_marca_do_lugar_muda_com_a_pasta() {
        let (a, b) = (pasta("lugar-a"), pasta("lugar-b"));
        assert_eq!(lugar(&a), lugar(&a));
        assert_ne!(lugar(&a), lugar(&b));
        gravar(&a, C1, &[]).unwrap();
        assert_eq!(lugar(&a), lugar(&a), "gravar não muda o lugar");
        assert!(para_a_pagina(&a, |_| {}).contains(&format!("window.__BANCADA_LUGAR__ = \"{}\";", lugar(&a))));
    }

    #[test]
    fn tamanho_do_que_esta_guardado() {
        let p = pasta("tamanho-guardadas");
        assert_eq!(tamanho_das_preservadas(&p), (0, 0));
        fs::create_dir_all(p.join(PRESERVADAS)).unwrap();
        for (n, t) in [("a.json", "12345"), ("b.json", "123")] { fs::write(p.join(PRESERVADAS).join(n), t).unwrap(); }
        assert_eq!(tamanho_das_preservadas(&p), (2, 8));
    }

    #[test]
    fn origem_de_cada_copia_entregue() {
        let p = pasta("origens");
        fs::write(p.join(ANTERIOR), legado("mo")).unwrap();
        fs::write(p.join("circuito.json.12-0.tmp"), legado("mp")).unwrap();
        let c = candidatos(&p, |_| {});
        assert_eq!(c.len(), 2);
        assert!(!c[0].principal && c[0].origem == "Cópia anterior do programa");
        assert_eq!(c[1].origem, "Gravação interrompida do programa");
    }
}
