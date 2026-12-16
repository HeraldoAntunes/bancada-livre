// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Tela de abertura nativa (padrão dos Programas Livres, 15/12/2026). Aparece no clique, antes do WebView2, numa thread
// própria: uma janela Win32 pura desenhada com o GDI, sem WebView e sem crate nova (a técnica da tela do MC Livre e do
// Giz Livre; o desenho é do Bancada). Cartão de cantos redondos com o ícone, o nome, uma linha de descrição, a versão
// discreta, a etapa ("Montando a bancada…", "Separando os componentes…"), uma barra fina que corre sem fim e, ao
// fundo, os furos de uma protoboard com as linhas de alimentação, sumindo para a esquerda. Segue o tema claro ou escuro
// do Windows. Some num fade quando a janela foi criada e a página avisou que pintou (main.rs, `abertura_pronta`); se
// algo falhar, some na hora e o main.rs mostra o aviso. Não cria arquivo, não grava no registro e não usa a rede.
// As contas do desenho (cores, barra, fade, posição, etapa, furos) são funções puras, testadas sem janela no fim.
use std::ffi::c_void;
use std::sync::atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

pub const ETAPA_JANELA: &str = "Montando a bancada…";
pub const ETAPA_PAGINA: &str = "Separando os componentes…";
pub const NOME: &str = "Bancada Livre";
pub const DESCRICAO: &str = "Simulador de lógica digital";
/// Tamanho do cartão em pixels lógicos (96 dpi).
pub const LARGURA: i32 = 480;
pub const ALTURA: i32 = 260;
/// Duração do fade de saída, em ms.
pub const FADE_MS: u32 = 220;
/// Uma volta da barra, em ms.
pub const VOLTA_MS: u32 = 1600;
/// Segurança: a tela nunca fica mais que isto (a janela principal já está por baixo).
pub const LIMITE_MS: u32 = 25_000;
/// Distância entre os furos da protoboard, em pixels lógicos.
pub const PASSO_FURO: i32 = 14;

static JANELA: AtomicIsize = AtomicIsize::new(0);
static ESCALA: AtomicU32 = AtomicU32::new(96);
static JANELA_PRONTA: AtomicBool = AtomicBool::new(false);
static PAGINA_PRONTA: AtomicBool = AtomicBool::new(false);
static SUMIR: AtomicBool = AtomicBool::new(false);
/// Saída na hora pedida (falha): o próximo tique do temporizador fecha a tela, mesmo se o WM_CLOSE se perdeu.
static NA_HORA: AtomicBool = AtomicBool::new(false);
static ESCURO: AtomicBool = AtomicBool::new(false);
static INICIO: OnceLock<Instant> = OnceLock::new();
static FADE: Mutex<Option<Instant>> = Mutex::new(None);
static FIM: Fim = Fim::novo();
static THREAD_DA_TELA: OnceLock<std::thread::ThreadId> = OnceLock::new();
/// Quanto o aviso de erro do main.rs espera a tela acabar, no máximo.
const ESPERA_DA_TELA_AO_FALHAR: Duration = Duration::from_millis(1500);

/// Fim da thread da tela. Na falha, o aviso do main.rs espera por ele (com limite), para não aparecer com o cartão ainda
/// na frente (B-02 da auditoria da 2.2.0-rc.1).
struct Fim { iniciada: AtomicBool, acabou: Mutex<bool>, sinal: Condvar }

impl Fim {
    const fn novo() -> Self { Self { iniciada: AtomicBool::new(false), acabou: Mutex::new(false), sinal: Condvar::new() } }
    fn comecar(&self) { self.iniciada.store(true, Ordering::SeqCst); }
    fn terminar(&self) {
        *self.acabou.lock().unwrap_or_else(|e| e.into_inner()) = true;
        self.sinal.notify_all();
    }
    /// Espera a thread da tela acabar, até `limite`. Sem tela, não espera. `true`: acabou.
    fn esperar(&self, limite: Duration) -> bool {
        if !self.iniciada.load(Ordering::SeqCst) { return true; }
        let acabou = self.acabou.lock().unwrap_or_else(|e| e.into_inner());
        let (acabou, _) = self.sinal.wait_timeout_while(acabou, limite, |a| !*a).unwrap_or_else(|e| e.into_inner());
        *acabou
    }
}

/// Avisa o fim da thread da tela em qualquer saída do laço, também num erro.
struct AvisaAoAcabar;
impl Drop for AvisaAoAcabar {
    fn drop(&mut self) { FIM.terminar(); }
}

/// O recorte dos cantos fica com o Windows só se o `SetWindowRgn` deu certo; se não, é liberado aqui (B-03).
fn soltar_recorte(recorte: isize, aplicou: i32) -> bool { recorte != 0 && aplicou == 0 }

const CLASSE: &str = "BancadaLivreAbertura";
const WM_DESTROY: u32 = 0x0002;
const WM_PAINT: u32 = 0x000F;
const WM_CLOSE: u32 = 0x0010;
const WM_ERASEBKGND: u32 = 0x0014;
const WM_TIMER: u32 = 0x0113;
const WM_APP_ETAPA: u32 = 0x8001;
const WM_APP_SUMIR: u32 = 0x8002;

// ---------------------------------------------------------------- contas puras (testadas sem janela)

/// Cor em 0x00BBGGRR (COLORREF) a partir de #RRGGBB.
pub const fn rgb(hex: u32) -> u32 { ((hex & 0xFF) << 16) | (hex & 0xFF00) | ((hex >> 16) & 0xFF) }

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Cores { pub fundo: u32, pub borda: u32, pub texto: u32, pub texto2: u32, pub texto3: u32, pub furo: u32,
    pub trilho: u32, pub destaque: u32, pub linha_mais: u32, pub linha_menos: u32 }

/// Paleta neutra do padrão. O destaque é o azul do ícone (#14365c no claro, #4dabf7 no escuro). Os furos e as linhas de
/// alimentação (vermelha para o +, azul para o -, como nas protoboards) ficam perto do fundo: são enfeite.
pub fn cores(escuro: bool) -> Cores {
    if escuro {
        Cores { fundo: rgb(0x202020), borda: rgb(0x3a3a3a), texto: rgb(0xf3f3f3), texto2: rgb(0xc5c5c5),
            texto3: rgb(0x9a9a9a), furo: rgb(0x34404e), trilho: rgb(0x333333), destaque: rgb(0x4dabf7),
            linha_mais: rgb(0x4a3434), linha_menos: rgb(0x2f3f52) }
    } else {
        Cores { fundo: rgb(0xfdfdfb), borda: rgb(0xdcdcd6), texto: rgb(0x1d1d1b), texto2: rgb(0x55554f),
            texto3: rgb(0x6f6f68), furo: rgb(0xcbd6e2), trilho: rgb(0xebebe6), destaque: rgb(0x14365c),
            linha_mais: rgb(0xecc9c9), linha_menos: rgb(0xc6d6ea) }
    }
}

/// AppsUseLightTheme do registro: 0 é o tema escuro; sem o valor, claro.
pub fn tema_escuro(apps_claros: Option<u32>) -> bool { apps_claros == Some(0) }

/// Mistura duas cores COLORREF: `f` = 0 dá `a`, 1 dá `b`.
pub fn misturar(a: u32, b: u32, f: f64) -> u32 {
    let f = f.clamp(0.0, 1.0);
    let canal = |s: u32| {
        let (x, y) = (((a >> s) & 0xFF) as f64, ((b >> s) & 0xFF) as f64);
        ((x + (y - x) * f).round() as u32) << s
    };
    canal(0) | canal(8) | canal(16)
}

/// Luminância relativa (WCAG) de uma cor COLORREF, para os testes de contraste.
#[cfg(test)]
pub fn luminancia(c: u32) -> f64 {
    let lin = |v: u32| { let s = v as f64 / 255.0; if s <= 0.03928 { s / 12.92 } else { ((s + 0.055) / 1.055).powf(2.4) } };
    0.2126 * lin(c & 0xFF) + 0.7152 * lin((c >> 8) & 0xFF) + 0.0722 * lin((c >> 16) & 0xFF)
}
#[cfg(test)]
pub fn contraste(a: u32, b: u32) -> f64 {
    let (x, y) = (luminancia(a), luminancia(b));
    (x.max(y) + 0.05) / (x.min(y) + 0.05)
}

/// Barra sem fim conhecido: o trecho aceso no instante `t_ms`, de 0 a `largura` (início e fim; vazio quando iguais).
/// O trecho entra pela esquerda, acelera e freia no meio, e sai pela direita, como as barras do Windows 11.
pub fn trecho_da_barra(t_ms: u32, largura: i32) -> (i32, i32) {
    let p = (t_ms % VOLTA_MS) as f64 / VOLTA_MS as f64;
    let suave = if p < 0.5 { 4.0 * p * p * p } else { 1.0 - (-2.0 * p + 2.0).powi(3) / 2.0 };
    let l = largura as f64;
    let trecho = l * 0.38;
    let cabeca = suave * (l + trecho);
    let (e, d) = ((cabeca - trecho).max(0.0), cabeca.min(l));
    (e.round() as i32, d.round().max(e.round()) as i32)
}

/// Opacidade no fade de saída, `t_ms` depois de começar: 255 até 0.
pub fn alfa_do_fade(t_ms: u32) -> u8 {
    if t_ms >= FADE_MS { return 0; }
    let p = t_ms as f64 / FADE_MS as f64;
    (255.0 * (1.0 - p * p)).round() as u8
}

/// A etapa que aparece: a janela primeiro; com ela criada, a página.
pub fn etapa_atual(janela_pronta: bool) -> &'static str { if janela_pronta { ETAPA_PAGINA } else { ETAPA_JANELA } }

/// A tela sai quando as duas coisas ficaram prontas: a janela foi criada e a página pintou.
pub fn pode_sumir(janela_pronta: bool, pagina_pronta: bool) -> bool { janela_pronta && pagina_pronta }

/// Canto de cima à esquerda do cartão de `l` x `a`, centrado em (`cx`, `cy`) e inteiro dentro da área de trabalho.
pub fn posicao(area: (i32, i32, i32, i32), centro: Option<(i32, i32)>, l: i32, a: i32) -> (i32, i32) {
    let (e, t, d, b) = area;
    let (cx, cy) = centro.unwrap_or(((e + d) / 2, (t + b) / 2));
    let x = (cx - l / 2).clamp(e, (d - l).max(e));
    let y = (cy - a / 2).clamp(t, (b - a).max(t));
    (x, y)
}

/// O que há em cada fileira da protoboard, de cima para baixo: linhas de alimentação (2 em cima, 2 embaixo), dois
/// blocos de 5 furos e o canal do meio, onde os CIs ficam montados. `None` é espaço vazio.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Fileira { Mais, Menos, Furos }
pub const FILEIRAS: [Option<Fileira>; 18] = {
    use Fileira::*;
    [Some(Mais), Some(Menos), None, Some(Furos), Some(Furos), Some(Furos), Some(Furos), Some(Furos), None, None,
     Some(Furos), Some(Furos), Some(Furos), Some(Furos), Some(Furos), None, Some(Mais), Some(Menos)]
};

/// Quanto o motivo aparece na coluna `x` (de `inicio` a `fim`): 0 no começo, 1 na borda direita, sumindo para a esquerda.
pub fn forca_do_motivo(x: i32, inicio: i32, fim: i32) -> f64 {
    if fim <= inicio || x <= inicio { return 0.0; }
    let f = ((x - inicio) as f64 / (fim - inicio) as f64).min(1.0);
    f * f
}

// ---------------------------------------------------------------- a janela (Windows)

#[repr(C)]
struct ClasseJanela { tam: u32, estilo: u32, proc_: unsafe extern "system" fn(isize, u32, usize, isize) -> isize,
    extra_classe: i32, extra_janela: i32, instancia: isize, icone: isize, cursor: isize, fundo: isize,
    menu: *const u16, nome: *const u16, icone_pequeno: isize }
#[repr(C)]
struct Mensagem { hwnd: isize, msg: u32, w: usize, l: isize, tempo: u32, x: i32, y: i32, privado: u32 }
#[repr(C)]
#[derive(Clone, Copy, Default)]
struct Retangulo { esq: i32, topo: i32, dir: i32, baixo: i32 }

/// O pedaço do motivo `r` não encosta na faixa (com px(4) de margem): a faixa da versão fica lisa, e o texto discreto
/// dela mantém o contraste do fundo (B-01 da auditoria da 2.2.0-rc.1).
fn fora_da_faixa(r: Retangulo, faixa: Retangulo) -> bool {
    let m = px(4);
    r.dir <= faixa.esq - m || r.esq >= faixa.dir + m || r.baixo <= faixa.topo - m || r.topo >= faixa.baixo + m
}
#[repr(C)]
struct Pintura { hdc: isize, apagar: i32, rc: Retangulo, restaurar: i32, incremento: i32, reservado: [u8; 32] }
#[repr(C)]
struct InfoMonitor { tam: u32, monitor: Retangulo, trabalho: Retangulo, flags: u32 }
#[repr(C)]
struct Ponto { x: i32, y: i32 }

#[link(name = "user32")]
extern "system" {
    fn RegisterClassExW(c: *const ClasseJanela) -> u16;
    fn CreateWindowExW(ex: u32, classe: *const u16, titulo: *const u16, estilo: u32, x: i32, y: i32, l: i32, a: i32,
        pai: isize, menu: isize, inst: isize, p: *const c_void) -> isize;
    fn DefWindowProcW(h: isize, m: u32, w: usize, l: isize) -> isize;
    fn GetMessageW(m: *mut Mensagem, h: isize, min: u32, max: u32) -> i32;
    fn TranslateMessage(m: *const Mensagem) -> i32;
    fn DispatchMessageW(m: *const Mensagem) -> isize;
    fn PostMessageW(h: isize, m: u32, w: usize, l: isize) -> i32;
    fn DestroyWindow(h: isize) -> i32;
    fn PostQuitMessage(c: i32);
    fn ShowWindow(h: isize, c: i32) -> i32;
    fn UpdateWindow(h: isize) -> i32;
    fn BeginPaint(h: isize, p: *mut Pintura) -> isize;
    fn EndPaint(h: isize, p: *const Pintura) -> i32;
    fn FillRect(hdc: isize, r: *const Retangulo, pincel: isize) -> i32;
    fn DrawTextW(hdc: isize, t: *const u16, n: i32, r: *mut Retangulo, f: u32) -> i32;
    fn SetTimer(h: isize, id: usize, ms: u32, f: *const c_void) -> usize;
    fn KillTimer(h: isize, id: usize) -> i32;
    fn InvalidateRect(h: isize, r: *const Retangulo, apagar: i32) -> i32;
    fn LoadImageW(inst: isize, nome: *const u16, tipo: u32, l: i32, a: i32, f: u32) -> isize;
    fn DrawIconEx(hdc: isize, x: i32, y: i32, icone: isize, l: i32, a: i32, passo: u32, pincel: isize, f: u32) -> i32;
    fn DestroyIcon(i: isize) -> i32;
    fn GetDpiForSystem() -> u32;
    fn MonitorFromPoint(p: Ponto, f: u32) -> isize;
    fn GetMonitorInfoW(m: isize, i: *mut InfoMonitor) -> i32;
    fn GetClientRect(h: isize, r: *mut Retangulo) -> i32;
    fn LoadCursorW(inst: isize, nome: *const u16) -> isize;
    fn GetWindowLongW(h: isize, i: i32) -> i32;
    fn SetWindowLongW(h: isize, i: i32, v: i32) -> i32;
    fn SetLayeredWindowAttributes(h: isize, cor: u32, alfa: u8, f: u32) -> i32;
    fn SetWindowRgn(h: isize, rgn: isize, redesenhar: i32) -> i32;
}
#[link(name = "gdi32")]
extern "system" {
    fn CreateSolidBrush(cor: u32) -> isize;
    fn DeleteObject(o: isize) -> i32;
    fn SelectObject(hdc: isize, o: isize) -> isize;
    fn GetStockObject(i: i32) -> isize;
    fn SetBkMode(hdc: isize, m: i32) -> i32;
    fn SetTextColor(hdc: isize, c: u32) -> u32;
    fn CreateFontW(a: i32, l: i32, esc: i32, ori: i32, peso: i32, it: u32, sub: u32, ris: u32, cs: u32, prec: u32,
        clip: u32, qual: u32, fam: u32, nome: *const u16) -> isize;
    fn CreateCompatibleDC(hdc: isize) -> isize;
    fn CreateCompatibleBitmap(hdc: isize, l: i32, a: i32) -> isize;
    fn BitBlt(d: isize, x: i32, y: i32, l: i32, a: i32, o: isize, ox: i32, oy: i32, op: u32) -> i32;
    fn DeleteDC(hdc: isize) -> i32;
    fn RoundRect(hdc: isize, e: i32, t: i32, d: i32, b: i32, l: i32, a: i32) -> i32;
    fn CreateRoundRectRgn(e: i32, t: i32, d: i32, b: i32, l: i32, a: i32) -> isize;
}
#[link(name = "kernel32")]
extern "system" {
    fn GetModuleHandleW(nome: *const u16) -> isize;
}
#[link(name = "advapi32")]
extern "system" {
    fn RegGetValueW(chave: isize, sub: *const u16, valor: *const u16, flags: u32, tipo: *mut u32, dados: *mut u16,
        tam: *mut u32) -> i32;
}
#[link(name = "dwmapi")]
extern "system" {
    fn DwmSetWindowAttribute(h: isize, atributo: u32, valor: *const c_void, tam: u32) -> i32;
}
#[link(name = "shcore")]
extern "system" {
    fn GetDpiForMonitor(m: isize, tipo: u32, x: *mut u32, y: *mut u32) -> i32;
}

fn largo(s: &str) -> Vec<u16> { s.encode_utf16().chain(std::iter::once(0)).collect() }
fn px(v: i32) -> i32 { v * ESCALA.load(Ordering::Relaxed) as i32 / 96 }
fn ms_desde(i: Instant) -> u32 { i.elapsed().as_millis().min(u32::MAX as u128) as u32 }

/// O tema dos aplicativos no Windows (Configurações → Personalização → Cores). Só lê.
fn windows_no_escuro() -> bool {
    let mut v: u32 = 1;
    let mut tam = 4u32;
    let r = unsafe { RegGetValueW(0x8000_0001u32 as i32 as isize /* HKEY_CURRENT_USER */,
        largo("Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize").as_ptr(),
        largo("AppsUseLightTheme").as_ptr(), 0x10 /* RRF_RT_REG_DWORD */, std::ptr::null_mut(),
        &mut v as *mut u32 as *mut u16, &mut tam) };
    tema_escuro(if r == 0 { Some(v) } else { None })
}

/// Mostra a tela de abertura numa thread própria, no centro da tela principal (onde a janela maximizada nasce).
pub fn mostrar() {
    let _ = INICIO.set(Instant::now());
    FIM.comecar();
    std::thread::spawn(|| {
        let _fim = AvisaAoAcabar;
        let _ = THREAD_DA_TELA.set(std::thread::current().id());
        unsafe { laco(None) }
    });
}

/// A janela principal foi criada: a etapa passa para a página.
pub fn janela_pronta() {
    JANELA_PRONTA.store(true, Ordering::SeqCst);
    avisar_janela(WM_APP_ETAPA);
    talvez_sumir();
}

/// A página pintou (ela chamou `abertura_pronta`).
pub fn pagina_pronta() {
    PAGINA_PRONTA.store(true, Ordering::SeqCst);
    talvez_sumir();
}

fn talvez_sumir() {
    if pode_sumir(JANELA_PRONTA.load(Ordering::SeqCst), PAGINA_PRONTA.load(Ordering::SeqCst)) { sumir(); }
}

/// Começa o fade de saída. Pode ser chamada de qualquer thread, e mais de uma vez.
pub fn sumir() {
    SUMIR.store(true, Ordering::SeqCst);
    avisar_janela(WM_APP_SUMIR);
}

/// Algo falhou: a tela some na hora, sem fade, para o aviso do main.rs ficar sozinho na frente. Só volta quando a tela
/// acabou (ou no limite de ESPERA_DA_TELA_AO_FALHAR): o aviso não compete com o cartão (B-02). Na própria thread da
/// tela não espera.
pub fn sumir_na_hora() {
    SUMIR.store(true, Ordering::SeqCst);
    pedir_saida_na_hora(&JANELA, &NA_HORA, |h| unsafe { PostMessageW(h, WM_CLOSE, 0, 0) != 0 });
    if THREAD_DA_TELA.get() != Some(&std::thread::current().id()) {
        FIM.esperar(ESPERA_DA_TELA_AO_FALHAR);
    }
}

/// Pede à tela que feche já. O identificador fica até a própria tela fechar (no WM_CLOSE): se o Windows recusar a
/// mensagem, o próximo tique do temporizador fecha assim mesmo (B-02 da auditoria da 2.2.0-rc.2).
fn pedir_saida_na_hora(janela: &AtomicIsize, na_hora: &AtomicBool, postar: impl FnOnce(isize) -> bool) {
    na_hora.store(true, Ordering::SeqCst);
    let h = janela.load(Ordering::SeqCst);
    if h != 0 { postar(h); }
}

/// No tique do temporizador: fecha se a saída na hora foi pedida ou se o fade chegou ao fim.
fn fecha_no_temporizador(na_hora: bool, alfa: Option<u8>) -> bool { na_hora || alfa == Some(0) }

fn avisar_janela(m: u32) {
    let h = JANELA.load(Ordering::SeqCst);
    if h != 0 { unsafe { PostMessageW(h, m, 0, 0); } }
}

unsafe fn laco(centro: Option<(i32, i32)>) {
    let inst = GetModuleHandleW(std::ptr::null());
    ESCURO.store(windows_no_escuro(), Ordering::Relaxed);
    let nome = largo(CLASSE);
    let c = ClasseJanela { tam: std::mem::size_of::<ClasseJanela>() as u32, estilo: 0x0002_0000 /* CS_DROPSHADOW */,
        proc_: processar, extra_classe: 0, extra_janela: 0, instancia: inst, icone: 0,
        cursor: LoadCursorW(0, 32650 as *const u16 /* IDC_APPSTARTING */), fundo: 0, menu: std::ptr::null(),
        nome: nome.as_ptr(), icone_pequeno: 0 };
    RegisterClassExW(&c);
    // a tela mais perto do centro pedido (MONITOR_DEFAULTTONEAREST) ou a principal (MONITOR_DEFAULTTOPRIMARY)
    let (cx, cy) = centro.unwrap_or((0, 0));
    let m = MonitorFromPoint(Ponto { x: cx, y: cy }, if centro.is_some() { 2 } else { 1 });
    let (mut dx, mut dy) = (0u32, 0u32);
    let dpi = if GetDpiForMonitor(m, 0 /* MDT_EFFECTIVE_DPI */, &mut dx, &mut dy) == 0 && dx > 0 { dx } else { GetDpiForSystem() };
    ESCALA.store(dpi.max(96), Ordering::Relaxed);
    let mut info = InfoMonitor { tam: std::mem::size_of::<InfoMonitor>() as u32, monitor: Retangulo::default(), trabalho: Retangulo::default(), flags: 0 };
    let t = if GetMonitorInfoW(m, &mut info) != 0 { info.trabalho } else { Retangulo { esq: 0, topo: 0, dir: 1280, baixo: 720 } };
    let (l, a) = (px(LARGURA), px(ALTURA));
    let (x, y) = posicao((t.esq, t.topo, t.dir, t.baixo), centro, l, a);
    // WS_POPUP; WS_EX_TOPMOST (por cima da janela enquanto a página carrega), WS_EX_TOOLWINDOW (sem botão na barra de
    // tarefas) e WS_EX_NOACTIVATE (não tira o foco da janela principal)
    let h = CreateWindowExW(0x0000_0008 | 0x0000_0080 | 0x0800_0000, nome.as_ptr(), largo(NOME).as_ptr(), 0x8000_0000,
        x, y, l, a, 0, 0, inst, std::ptr::null());
    if h == 0 { return; }
    // cantos redondos do Windows 11 (DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_ROUND) e a borda na cor do tema; no
    // Windows 10 o atributo não existe e o recorte é feito aqui
    let redondo: u32 = 2;
    if DwmSetWindowAttribute(h, 33, &redondo as *const u32 as *const c_void, 4) == 0 {
        let borda = cores(ESCURO.load(Ordering::Relaxed)).borda;
        DwmSetWindowAttribute(h, 34, &borda as *const u32 as *const c_void, 4);
    } else {
        let recorte = CreateRoundRectRgn(0, 0, l + 1, a + 1, px(16), px(16));
        if soltar_recorte(recorte, SetWindowRgn(h, recorte, 0)) { DeleteObject(recorte); }
    }
    JANELA.store(h, Ordering::SeqCst);
    // o programa ficou pronto (ou falhou) antes de a tela nascer: ela não aparece. Sem temporizador, o fade e o limite
    // de tempo não andariam e a tela ficaria por cima da janela: também não aparece (M-04 da auditoria da 2.2.0-rc.1)
    if SUMIR.load(Ordering::SeqCst) || SetTimer(h, 1, 16, std::ptr::null()) == 0 {
        JANELA.store(0, Ordering::SeqCst);
        DestroyWindow(h);
        return;
    }
    ShowWindow(h, 4 /* SW_SHOWNOACTIVATE */);
    UpdateWindow(h);
    let mut msg: Mensagem = std::mem::zeroed();
    while GetMessageW(&mut msg, 0, 0, 0) > 0 {
        TranslateMessage(&msg);
        DispatchMessageW(&msg);
    }
}

unsafe extern "system" fn processar(h: isize, m: u32, w: usize, l: isize) -> isize {
    match m {
        WM_ERASEBKGND => 1,
        WM_PAINT => { pintar(h); 0 }
        WM_TIMER => {
            let inicio = *INICIO.get_or_init(Instant::now);
            if ms_desde(inicio) > LIMITE_MS { sumir(); }
            let fade = *FADE.lock().unwrap();
            let alfa = fade.map(|f| alfa_do_fade(ms_desde(f)));
            if fecha_no_temporizador(NA_HORA.load(Ordering::SeqCst), alfa) { return processar(h, WM_CLOSE, 0, 0); }
            if let Some(a) = alfa { SetLayeredWindowAttributes(h, 0, a, 0x2 /* LWA_ALPHA */); }
            InvalidateRect(h, std::ptr::null(), 0);
            0
        }
        WM_APP_ETAPA => { InvalidateRect(h, std::ptr::null(), 0); 0 }
        WM_APP_SUMIR => {
            let mut f = FADE.lock().unwrap();
            if f.is_none() {
                // GWL_EXSTYLE | WS_EX_LAYERED: só agora, para os cantos redondos do Windows valerem até o fade
                SetWindowLongW(h, -20, GetWindowLongW(h, -20) | 0x0008_0000);
                SetLayeredWindowAttributes(h, 0, 255, 0x2);
                *f = Some(Instant::now());
            }
            0
        }
        WM_CLOSE => { KillTimer(h, 1); let _ = JANELA.compare_exchange(h, 0, Ordering::SeqCst, Ordering::SeqCst); DestroyWindow(h); 0 }
        WM_DESTROY => { PostQuitMessage(0); 0 }
        _ => DefWindowProcW(h, m, w, l),
    }
}

unsafe fn retangulo(hdc: isize, r: Retangulo, cor: u32) {
    let p = CreateSolidBrush(cor);
    FillRect(hdc, &r, p);
    DeleteObject(p);
}

unsafe fn pilula(hdc: isize, r: Retangulo, cor: u32) {
    if r.dir <= r.esq { return; }
    let p = CreateSolidBrush(cor);
    let (pa, pp) = (SelectObject(hdc, p), SelectObject(hdc, GetStockObject(8 /* NULL_PEN */)));
    let alt = r.baixo - r.topo;
    RoundRect(hdc, r.esq, r.topo, r.dir + 1, r.baixo + 1, alt, alt);
    SelectObject(hdc, pa);
    SelectObject(hdc, pp);
    DeleteObject(p);
}

unsafe fn texto(hdc: isize, t: &str, r: Retangulo, tam: i32, peso: i32, cor: u32, direita: bool) {
    let f = CreateFontW(-px(tam), 0, 0, 0, peso, 0, 0, 0, 1, 0, 0, 5 /* CLEARTYPE */, 0, largo("Segoe UI").as_ptr());
    let antiga = SelectObject(hdc, f);
    SetTextColor(hdc, cor);
    let mut r = r;
    let w = largo(t);
    // SINGLELINE | VCENTER | END_ELLIPSIS | NOPREFIX (RIGHT para a versão)
    let alinhar = if direita { 0x0000_0002 } else { 0 };
    DrawTextW(hdc, w.as_ptr(), (w.len() - 1) as i32, &mut r, 0x20 | 0x04 | 0x8000 | 0x0800 | alinhar);
    SelectObject(hdc, antiga);
    DeleteObject(f);
}

/// A protoboard ao fundo, à direita: furos quadradinhos em fileiras, com as linhas de alimentação + e - em cima e
/// embaixo, tudo sumindo para a esquerda. Nada dela entra na faixa `lisa` (a da versão).
unsafe fn protoboard(dc: isize, l: i32, a: i32, c: &Cores, lisa: Retangulo) {
    let passo = px(PASSO_FURO).max(8);
    let lado = px(3).max(2);
    let inicio = l * 2 / 5;
    let altura_total = passo * FILEIRAS.len() as i32;
    let topo = (a - altura_total) / 2 + passo / 2;
    for (i, fileira) in FILEIRAS.iter().enumerate() {
        let Some(fileira) = fileira else { continue };
        let y = topo + i as i32 * passo;
        // a faixa colorida das linhas de alimentação, logo por fora dos furos
        if matches!(fileira, Fileira::Mais | Fileira::Menos) {
            let cor_linha = if *fileira == Fileira::Mais { c.linha_mais } else { c.linha_menos };
            let yl = if i < FILEIRAS.len() / 2 { y - passo / 2 } else { y + passo / 2 };
            let mut x = l - px(2);
            while x > inicio {
                let cor = misturar(c.fundo, cor_linha, forca_do_motivo(x, inicio, l));
                let r = Retangulo { esq: (x - passo).max(inicio), topo: yl, dir: x, baixo: yl + 1 };
                if fora_da_faixa(r, lisa) { retangulo(dc, r, cor); }
                x -= passo;
            }
        }
        let mut x = l - passo / 2;
        while x > inicio {
            let cor = misturar(c.fundo, c.furo, forca_do_motivo(x, inicio, l));
            let r = Retangulo { esq: x - lado / 2, topo: y - lado / 2, dir: x - lado / 2 + lado, baixo: y - lado / 2 + lado };
            if fora_da_faixa(r, lisa) { retangulo(dc, r, cor); }
            x -= passo;
        }
    }
}

unsafe fn pintar(h: isize) {
    let mut ps: Pintura = std::mem::zeroed();
    let tela = BeginPaint(h, &mut ps);
    let mut rc = Retangulo::default();
    GetClientRect(h, &mut rc);
    let (l, a) = (rc.dir, rc.baixo);
    let c = cores(ESCURO.load(Ordering::Relaxed));
    // desenha numa imagem e copia de uma vez (sem piscar)
    let dc = CreateCompatibleDC(tela);
    let bmp = CreateCompatibleBitmap(tela, l, a);
    let antiga = SelectObject(dc, bmp);
    retangulo(dc, rc, c.fundo);
    let (mx, my) = (px(36), px(48));
    let base = a - px(38);
    let faixa_da_versao = Retangulo { esq: l - px(150), topo: base - px(28), dir: l - mx, baixo: base - px(6) };
    protoboard(dc, l, a, &c, faixa_da_versao);
    SetBkMode(dc, 1 /* TRANSPARENT */);
    // o ícone do programa (recurso 32512 que o Tauri põe no exe), o nome e a descrição
    let lado = px(60);
    let icone = LoadImageW(GetModuleHandleW(std::ptr::null()), 32512 as *const u16, 1 /* IMAGE_ICON */, lado, lado, 0);
    if icone != 0 { DrawIconEx(dc, mx, my, icone, lado, lado, 0, 0, 3 /* DI_NORMAL */); DestroyIcon(icone); }
    let tx = mx + lado + px(20);
    texto(dc, NOME, Retangulo { esq: tx, topo: my - px(2), dir: l - px(28), baixo: my + px(36) }, 30, 600, c.texto, false);
    texto(dc, DESCRICAO, Retangulo { esq: tx, topo: my + px(36), dir: l - px(28), baixo: my + px(60) }, 14, 400, c.texto2, false);
    // embaixo: a etapa à esquerda, a versão discreta à direita (sobre a faixa lisa) e a barra fina
    let etapa = etapa_atual(JANELA_PRONTA.load(Ordering::SeqCst));
    texto(dc, etapa, Retangulo { esq: mx, topo: base - px(28), dir: l - px(130), baixo: base - px(6) }, 12, 400, c.texto2, false);
    texto(dc, &format!("versão {}", env!("CARGO_PKG_VERSION")),
        faixa_da_versao, 11, 400, c.texto3, true);
    let (bx, bl, ba) = (mx, l - 2 * mx, px(3).max(2));
    pilula(dc, Retangulo { esq: bx, topo: base, dir: bx + bl, baixo: base + ba }, c.trilho);
    let (e, d) = trecho_da_barra(ms_desde(*INICIO.get_or_init(Instant::now)), bl);
    pilula(dc, Retangulo { esq: bx + e, topo: base, dir: bx + d, baixo: base + ba }, c.destaque);
    BitBlt(tela, 0, 0, l, a, dc, 0, 0, 0x00CC_0020 /* SRCCOPY */);
    SelectObject(dc, antiga);
    DeleteObject(bmp);
    DeleteDC(dc);
    EndPaint(h, &ps);
}

#[cfg(test)]
mod testes {
    use super::*;

    // M-04 (auditoria da 2.2.0-rc.1): sem temporizador, o fade e o limite de tempo não andam; a tela não pode aparecer
    #[test]
    fn sem_temporizador_a_tela_nao_aparece() {
        let codigo = include_str!("abertura.rs");
        let laco = &codigo[codigo.find("unsafe fn laco(").unwrap()..codigo.find("unsafe extern \"system\" fn processar").unwrap()];
        let timer = laco.find("SetTimer(h, 1, 16, std::ptr::null()) == 0").expect("o retorno do SetTimer não é conferido");
        assert!(timer < laco.find("ShowWindow(h,").unwrap(), "o temporizador é conferido depois de mostrar a tela");
        let ramo = &laco[timer..][..200];
        assert!(ramo.contains("DestroyWindow(h)") && ramo.contains("return;"));
    }

    // B-02 (auditoria da 2.2.0-rc.2): se o Windows recusasse o WM_CLOSE da falha, o identificador já estava zerado e
    // nada mais fechava a tela, que ficava por cima do aviso. Agora o identificador fica e o temporizador fecha.
    #[test]
    fn falha_com_mensagem_recusada_ainda_fecha_a_tela() {
        static J: AtomicIsize = AtomicIsize::new(0x77);
        static NA: AtomicBool = AtomicBool::new(false);
        let mut pediu = 0;
        pedir_saida_na_hora(&J, &NA, |h| { pediu = h; false });
        assert_eq!(pediu, 0x77);
        assert_eq!(J.load(Ordering::SeqCst), 0x77, "a tela ainda existe: o identificador não pode sumir");
        assert!(NA.load(Ordering::SeqCst), "o temporizador precisa saber que é para fechar");
        assert!(fecha_no_temporizador(NA.load(Ordering::SeqCst), None));
        assert!(!fecha_no_temporizador(false, None));
        assert!(!fecha_no_temporizador(false, Some(10)));
        assert!(fecha_no_temporizador(false, Some(0)), "fim do fade");
        let codigo = include_str!("abertura.rs");
        let tique = &codigo[codigo.find("WM_TIMER => {").unwrap()..][..700];
        assert!(tique.contains("fecha_no_temporizador(NA_HORA.load(Ordering::SeqCst)"));
    }

    // B-03: recorte que o Windows não assumiu é liberado; o que ele assumiu fica com ele
    #[test]
    fn recorte_recusado_e_liberado() {
        assert!(soltar_recorte(0x1234, 0));
        assert!(!soltar_recorte(0x1234, 1));
        assert!(!soltar_recorte(0, 0));
        let codigo = include_str!("abertura.rs");
        assert!(codigo.contains("if soltar_recorte(recorte, SetWindowRgn(h, recorte, 0)) { DeleteObject(recorte); }"));
    }

    // B-02: a falha espera a tela acabar (com limite) antes do aviso; sem tela, não espera; na própria thread, não espera
    #[test]
    fn falha_espera_a_tela_acabar_antes_do_aviso() {
        static F: Fim = Fim::novo();
        assert!(F.esperar(std::time::Duration::from_millis(5)), "sem tela, não há o que esperar");
        F.comecar();
        assert!(!F.esperar(std::time::Duration::from_millis(30)), "a espera tem limite");
        let inicio = Instant::now();
        let t = std::thread::spawn(|| { std::thread::sleep(std::time::Duration::from_millis(60)); F.terminar(); });
        assert!(F.esperar(std::time::Duration::from_secs(5)));
        assert!(inicio.elapsed() >= std::time::Duration::from_millis(55));
        t.join().unwrap();
        let codigo = include_str!("abertura.rs");
        let na_hora = &codigo[codigo.find("pub fn sumir_na_hora()").unwrap()..][..600];
        assert!(na_hora.contains("FIM.esperar(ESPERA_DA_TELA_AO_FALHAR)"));
        assert!(codigo.contains("let _fim = AvisaAoAcabar;"), "a thread da tela não avisa que acabou");
    }

    #[test]
    fn cor_no_formato_do_windows() {
        assert_eq!(rgb(0x14365c), 0x005c3614);
        assert_eq!(misturar(rgb(0x000000), rgb(0xffffff), 0.0), 0);
        assert_eq!(misturar(rgb(0x000000), rgb(0xffffff), 1.0), 0x00ffffff);
        assert_eq!(misturar(rgb(0x000000), rgb(0xffffff), 2.0), 0x00ffffff);
    }

    #[test]
    fn tema_segue_o_windows() {
        assert!(tema_escuro(Some(0)));
        assert!(!tema_escuro(Some(1)));
        assert!(!tema_escuro(None));
        assert_ne!(cores(true), cores(false));
    }

    #[test]
    fn texto_legivel_nos_dois_temas() {
        for escuro in [false, true] {
            let c = cores(escuro);
            assert!(contraste(c.texto, c.fundo) >= 7.0, "nome, tema escuro={escuro}");
            assert!(contraste(c.texto2, c.fundo) >= 4.5, "etapa e descrição, tema escuro={escuro}");
            assert!(contraste(c.texto3, c.fundo) >= 4.5, "versão, tema escuro={escuro}");
            assert!(contraste(c.destaque, c.trilho) >= 3.0, "barra, tema escuro={escuro}");
            // a protoboard é enfeite: fica perto do fundo e não disputa com o texto
            for (nome, cor) in [("furo", c.furo), ("linha +", c.linha_mais), ("linha -", c.linha_menos)] {
                assert!(contraste(cor, c.fundo) < 1.6, "{nome}, tema escuro={escuro}");
                assert!(contraste(cor, c.fundo) > 1.05, "{nome} invisível, tema escuro={escuro}");
            }
        }
        // o destaque é o azul do ícone
        assert_eq!(cores(false).destaque, rgb(0x14365c));
        assert_eq!(cores(true).destaque, rgb(0x4dabf7));
    }

    #[test]
    fn barra_anda_dentro_do_trilho() {
        let l = 400;
        let mut vistos = std::collections::BTreeSet::new();
        for t in (0..VOLTA_MS * 2).step_by(16) {
            let (e, d) = trecho_da_barra(t, l);
            assert!(0 <= e && e <= d && d <= l, "t={t}: {e}..{d}");
            vistos.insert(e);
        }
        assert!(vistos.len() > 30, "a barra precisa andar");
        let (e0, d0) = trecho_da_barra(0, l);
        assert_eq!(e0, d0);
        let (e, d) = trecho_da_barra(VOLTA_MS / 2, l);
        assert!(d - e > l / 4);
        assert_eq!(trecho_da_barra(123, l), trecho_da_barra(123 + VOLTA_MS, l));
    }

    #[test]
    fn fade_vai_de_inteiro_a_nada() {
        assert_eq!(alfa_do_fade(0), 255);
        assert!(alfa_do_fade(FADE_MS / 2) < 255 && alfa_do_fade(FADE_MS / 2) > 0);
        assert_eq!(alfa_do_fade(FADE_MS), 0);
        assert_eq!(alfa_do_fade(10_000), 0);
        let mut antes = 255;
        for t in 0..=FADE_MS { let a = alfa_do_fade(t); assert!(a <= antes); antes = a; }
        assert!(FADE_MS <= 300, "fade curto");
    }

    #[test]
    fn etapas_e_quando_sumir() {
        assert_eq!(etapa_atual(false), "Montando a bancada…");
        assert_eq!(etapa_atual(true), "Separando os componentes…");
        assert!(!pode_sumir(false, true));
        assert!(!pode_sumir(true, false));
        assert!(pode_sumir(true, true));
        assert!(LIMITE_MS <= 25_000);
    }

    #[test]
    fn cartao_centrado_e_dentro_da_tela() {
        let area = (0, 0, 1920, 1040);
        assert_eq!(posicao(area, None, 480, 260), (720, 390));
        assert_eq!(posicao(area, Some((100, 100)), 480, 260), (0, 0));
        assert_eq!(posicao(area, Some((1900, 1030)), 480, 260), (1440, 780));
        assert_eq!(posicao((-1280, 0, 0, 1000), None, 480, 260), (-880, 370));
    }

    #[test]
    fn cabe_em_1280_por_720_ate_150_por_cento() {
        // área de trabalho de 1280 x 720 menos a barra de tarefas; na escala de 150% o cartão ainda cabe inteiro
        for dpi in [96, 120, 144] {
            let (l, a) = (LARGURA * dpi / 96, ALTURA * dpi / 96);
            assert!(l <= 1280 && a <= 672, "dpi {dpi}: {l} x {a}");
            let (x, y) = posicao((0, 0, 1280, 672), None, l, a);
            assert!(x >= 0 && y >= 0 && x + l <= 1280 && y + a <= 672);
        }
    }

    #[test]
    fn protoboard_com_alimentacao_em_cima_e_embaixo_e_dois_blocos_de_cinco() {
        use Fileira::*;
        assert_eq!(&FILEIRAS[..2], &[Some(Mais), Some(Menos)]);
        assert_eq!(&FILEIRAS[FILEIRAS.len() - 2..], &[Some(Mais), Some(Menos)]);
        assert_eq!(FILEIRAS.iter().filter(|f| **f == Some(Furos)).count(), 10);
        // cabe na altura do cartão
        assert!(PASSO_FURO * FILEIRAS.len() as i32 <= ALTURA);
        // some para a esquerda: nada no começo, cheio na borda, crescendo no caminho
        assert_eq!(forca_do_motivo(192, 192, 480), 0.0);
        assert_eq!(forca_do_motivo(480, 192, 480), 1.0);
        assert!(forca_do_motivo(300, 192, 480) < forca_do_motivo(400, 192, 480));
        assert_eq!(forca_do_motivo(10, 20, 20), 0.0);
    }

    // B-01 (auditoria da 2.2.0-rc.1): os furos atrás da versão baixavam o contraste para 3,9 no claro e 4,3 no escuro.
    // A faixa da versão fica lisa: lá o contraste é o do fundo, que passa de 4,5 nos dois temas
    #[test]
    fn faixa_da_versao_fica_lisa() {
        let faixa = Retangulo { esq: 100, topo: 50, dir: 200, baixo: 70 };
        assert!(fora_da_faixa(Retangulo { esq: 10, topo: 55, dir: 20, baixo: 60 }, faixa));
        assert!(fora_da_faixa(Retangulo { esq: 150, topo: 80, dir: 160, baixo: 90 }, faixa));
        assert!(!fora_da_faixa(Retangulo { esq: 150, topo: 60, dir: 153, baixo: 63 }, faixa), "furo dentro da faixa");
        assert!(!fora_da_faixa(Retangulo { esq: 90, topo: 69, dir: 300, baixo: 70 }, faixa), "linha que cruza a faixa");
        // a margem de px(4) em volta do texto também fica lisa
        assert!(!fora_da_faixa(Retangulo { esq: 202, topo: 60, dir: 205, baixo: 63 }, faixa));
        let codigo = include_str!("abertura.rs");
        let pintar = &codigo[codigo.find("unsafe fn pintar(").unwrap()..];
        assert!(pintar.contains("protoboard(dc, l, a, &c, faixa_da_versao)"));
        assert!(pintar.contains("texto(dc, &format!(\"versão {}\", env!(\"CARGO_PKG_VERSION\")),\n        faixa_da_versao,"));
        for escuro in [false, true] {
            let c = cores(escuro);
            assert!(contraste(c.texto3, c.fundo) >= 4.5, "versão, tema escuro={escuro}");
        }
    }

    #[test]
    fn textos_em_portugues_sem_travessao() {
        for t in [ETAPA_JANELA, ETAPA_PAGINA, NOME, DESCRICAO] {
            assert!(!t.contains('—') && !t.contains('–'), "travessão em {t}");
            assert!(!t.contains("  "), "espaço duplo em {t}");
        }
        assert!(ETAPA_JANELA.ends_with('…') && ETAPA_PAGINA.ends_with('…'));
    }
}
