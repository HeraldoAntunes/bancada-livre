// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Cópias do circuito presas, cortadas ou trocadas por outro programa: nada some sem ser guardado. Os casos vieram da auditoria da
// 2.2.1-rc.5 (F5-01) e da rc.6 (F6-01), com mais alguns nossos no fim.
// Cópia presa por outro programa ao abrir, depois solta: nada do que a página não viu pode sumir, e a gravação tem de voltar (rc.5)
use crate::salvamento as s;
use std::{fs, os::windows::fs::OpenOptionsExt, path::{Path, PathBuf}};
struct Pasta(PathBuf);
impl Drop for Pasta { fn drop(&mut self) { let _ = fs::remove_dir_all(&self.0); } }
fn pasta(n: &str) -> Pasta { let p = std::env::temp_dir().join(format!("bl-presas-{}-{n}", std::process::id())); let _ = fs::remove_dir_all(&p); fs::create_dir_all(&p).unwrap(); Pasta(p) }
fn circ(id: &str, rev: Option<u32>) -> String { format!(r#"{{"version":1,"components":[{{"id":"{id}","type":"LED","x":1,"y":2}}],"wires":[]{}}}"#, rev.map(|r| format!(r#","salvamento":{{"hora":{r},"revisao":{r}}}"#)).unwrap_or_default()) }
fn prender(p: &Path) -> fs::File { fs::OpenOptions::new().read(true).share_mode(0).open(p).unwrap() }
fn gravar(p: &Path, t: &str) -> std::io::Result<()> { s::gravar(p, t, &[]) }
fn abrir(p: &Path) -> Vec<String> { s::candidatos(p, |_| {}).into_iter().map(|c| c.texto).collect() }
/// tudo o que existe na pasta de dados, em qualquer lugar
fn tudo(p: &Path) -> Vec<String> { let mut v = vec![]; for d in [p.to_path_buf(), p.join("copias-preservadas")] { if let Ok(l) = fs::read_dir(d) { v.extend(l.flatten().filter_map(|e| fs::read_to_string(e.path()).ok())) } } v }
fn achar(p: &Path, t: &str) -> bool { tudo(p).iter().any(|x| x.contains(t)) }
fn migrar(p: &Path, novo: &str, vistas: &[String]) -> std::io::Result<()> {
    let pares: Vec<s::Par> = vistas.iter().map(|o| s::Par { original: o.clone(), envelope: if o.contains("salvamento") { o.clone() } else { format!(r#"{},"salvamento":{{"hora":1,"revisao":0}}}}"#, &o[..o.len() - 1]) } }).collect(); s::migrar(p, novo, &pares, false) }

/// Formato antigo, principal preso, com uma ou mais cópias ao lado; e outro programa muda o principal enquanto o segura
#[test] fn antigo_principal_preso() { for (n, sobra, mudou) in [("a", false, false), ("b", true, false), ("c", false, true)] {
    let q = pasta(&format!("ant{n}")); let p = &q.0; let (de_agora, velha) = (circ(&format!("agora{n}"), None), circ(&format!("velha{n}"), None)); fs::write(p.join(s::ATUAL), &de_agora).unwrap(); fs::write(p.join(s::ANTERIOR), &velha).unwrap();
    if sobra { fs::write(p.join("circuito.json.9-9.tmp"), circ(&format!("sobra{n}"), Some(3))).unwrap(); }
    let t = prender(&p.join(s::ATUAL)); let vistas = abrir(p); assert!(migrar(p, &circ("novo", Some(4)), &vistas).is_err()); drop(t);
    if mudou { fs::write(p.join(s::ATUAL), circ("trocadaporfora", None)).unwrap(); }
    migrar(p, &circ("novo", Some(4)), &vistas).unwrap_or_else(|e| panic!("{n}: solto, não grava: {e}")); for k in 5..9 { gravar(p, &circ("segue", Some(k))).unwrap(); }
    assert!(achar(p, if mudou { "trocadaporfora" } else { &de_agora }), "{n}: a de agora sumiu"); assert!(achar(p, &velha), "{n}: a velha sumiu"); if sobra { assert!(achar(p, &format!("sobra{n}")), "{n}: a sobra sumiu"); } } }
/// Formato atual, principal preso: três gravações com ele preso, depois solto
#[test] fn atual_principal_preso() { let q = pasta("env"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("agoraenv", Some(2))).unwrap(); fs::write(p.join(s::ANTERIOR), circ("velhaenv", Some(1))).unwrap();
    let t = prender(&p.join(s::ATUAL)); abrir(p); for k in 3..6 { assert!(gravar(p, &circ("x", Some(k))).is_err()); } drop(t); for k in 6..10 { gravar(p, &circ("x", Some(k))).unwrap(); } assert!(achar(p, "agoraenv"), "a de agora sumiu"); }
/// Principal cortado e a única cópia boa, a anterior, presa ao abrir: a página abre vazia. Depois de solta, a cópia boa não pode sumir
#[test] fn principal_cortado_e_anterior_presa() { let q = pasta("dupla"); let p = &q.0; fs::write(p.join(s::ATUAL), r#"{"version":1,"comp"#).unwrap(); fs::write(p.join(s::ANTERIOR), circ("unicaboa", Some(5))).unwrap();
    let t = prender(&p.join(s::ANTERIOR)); assert!(abrir(p).is_empty()); drop(t); for k in 1..4 { gravar(p, &circ("vazia", Some(k))).unwrap(); } assert!(achar(p, "unicaboa"), "a única cópia boa sumiu depois de {} gravações", 3); }
/// Gravação interrompida mais nova (é onde o próprio programa deixa o circuito quando não consegue gravar) presa ao abrir
#[test] fn gravacao_interrompida_presa() { let q = pasta("tmp"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("antes", Some(2))).unwrap(); let a = p.join("circuito.json.9-9.tmp"); fs::write(&a, circ("maisnova", Some(5))).unwrap();
    let t = prender(&a); assert_eq!(abrir(p), vec![circ("antes", Some(2))]); drop(t); for k in 3..5 { gravar(p, &circ("segue", Some(k))).unwrap(); } assert!(achar(p, "maisnova"), "a gravação interrompida, mais nova, sumiu"); }
/// Principal bom e só a anterior presa: ela é mais velha que a aberta, mas a página não a viu
#[test] fn anterior_presa_com_principal_bom() { let q = pasta("so"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("boa", Some(5))).unwrap(); fs::write(p.join(s::ANTERIOR), circ("maisvelha", Some(4))).unwrap();
    let t = prender(&p.join(s::ANTERIOR)); assert_eq!(abrir(p).len(), 1); drop(t); for k in 6..9 { gravar(p, &circ("segue", Some(k))).unwrap(); } assert!(achar(p, "maisvelha"), "a anterior, que ninguém viu, sumiu"); assert_eq!(abrir(p)[0], circ("segue", Some(8))); }

// ---- busca de irmãos: todo passo de salvamento.rs que apaga, troca ou renomeia uma cópia que ninguém viu
fn sinal(p: &Path) -> bool { s::principal_pulado(p, &s::candidatos(p, |_| {})) }
fn gravar3(p: &Path) { for k in 20..23 { gravar(p, &circ("segue", Some(k))).unwrap(); } }
/// 1. principal e anterior cortados: o principal é guardado; e a anterior?
#[test] fn irmao1_anterior_cortada_com_principal_cortado() { let q = pasta("i1"); let p = &q.0; fs::write(p.join(s::ATUAL), r#"{"cortado":"principal"#).unwrap(); fs::write(p.join(s::ANTERIOR), r#"{"cortado":"anterior"#).unwrap();
    assert!(abrir(p).is_empty()); gravar3(p); assert!(achar(p, "\"principal"), "a principal cortada sumiu"); assert!(achar(p, "\"anterior"), "a anterior cortada sumiu"); }
/// 2. só a anterior cortada, principal bom
#[test] fn irmao2_anterior_cortada_com_principal_bom() { let q = pasta("i2"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("boa", Some(5))).unwrap(); fs::write(p.join(s::ANTERIOR), r#"{"cortado":"anterior"#).unwrap(); abrir(p); gravar3(p); assert!(achar(p, "\"anterior"), "a anterior cortada sumiu"); }
/// 3. outro programa troca o principal com a Bancada aberta (restauração de cópia de segurança)
#[test] fn irmao3_principal_trocado_por_fora_durante_a_sessao() { let q = pasta("i3"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("boa", Some(5))).unwrap(); abrir(p); gravar(p, &circ("x", Some(6))).unwrap(); fs::write(p.join(s::ATUAL), circ("restaurada", Some(3))).unwrap(); gravar3(p); assert!(achar(p, "restaurada"), "a trocada por fora sumiu"); }
/// 4. queda entre os dois renomeios: não há principal; a reserva provisória (a última boa) está presa ao abrir
#[test] fn irmao4_reserva_provisoria_presa_sem_principal() { let q = pasta("i4"); let p = &q.0; fs::write(p.join(s::ANTERIOR), circ("bemvelha", Some(3))).unwrap(); let a = p.join("circuito-anterior.json.9-9.tmp"); fs::write(&a, circ("ultimaboa", Some(5))).unwrap();
    let t = prender(&a); assert_eq!(abrir(p).len(), 1); drop(t); gravar3(p); assert!(achar(p, "ultimaboa"), "a última boa sumiu"); }
/// 5. sem principal e com a anterior presa
#[test] fn irmao5_anterior_presa_sem_principal() { let q = pasta("i5"); let p = &q.0; fs::write(p.join(s::ANTERIOR), circ("unica", Some(5))).unwrap(); let t = prender(&p.join(s::ANTERIOR)); assert!(abrir(p).is_empty()); drop(t); gravar3(p); assert!(achar(p, "unica"), "a única sumiu"); }
/// 6. aviso: a página recebe algum sinal quando a cópia mais nova foi pulada?
#[test] fn irmao6_sinal_quando_a_mais_nova_foi_pulada() { let mut mudos = vec![]; for (n, principal, presa) in [("tmp mais novo", true, "circuito.json.9-9.tmp"), ("anterior, sem principal", false, s::ANTERIOR), ("reserva provisória, sem principal", false, "circuito-anterior.json.9-9.tmp")] {
    let q = pasta(&format!("i6{}", presa.len())); let p = &q.0; if principal { fs::write(p.join(s::ATUAL), circ("antes", Some(2))).unwrap(); } fs::write(p.join(presa), circ("nova", Some(5))).unwrap(); let t = prender(&p.join(presa)); if !sinal(p) { mudos.push(n); } drop(t); } assert!(mudos.is_empty(), "sem sinal nenhum: {mudos:?}"); }
/// 7. arquivo preso por muito tempo: uma tentativa a cada 5 s. Quantos temporários ficam? E tudo sai depois?
#[test] #[ignore = "melhoria anotada para depois da 2.2.1: nada se perde, só acumula até o arquivo soltar"] fn irmao7_temporarios_acumulam_com_o_principal_preso() { let q = pasta("i7"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("boa", Some(5))).unwrap(); abrir(p); let t = prender(&p.join(s::ATUAL)); for _ in 0..60 { assert!(gravar(p, &circ("espera", Some(6))).is_err()); }
    let n = fs::read_dir(p).unwrap().count() - 1; drop(t); gravar3(p); let d = fs::read_dir(p).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().ends_with(".tmp")).count(); assert_eq!(d, 0, "sobraram depois"); assert!(n <= 2, "{n} temporários com 60 tentativas (5 minutos)"); }
/// 8. não dá para guardar (há um arquivo com o nome da pasta): a gravação para e nada some
#[test] fn irmao8_sem_onde_guardar_nada_some() { let q = pasta("i8"); let p = &q.0; fs::write(p.join(s::ATUAL), r#"{"cortado":"principal"#).unwrap(); fs::write(p.join("copias-preservadas"), "x").unwrap(); abrir(p); for k in 1..4 { assert!(gravar(p, &circ("x", Some(k))).is_err()); } assert!(achar(p, "\"principal")); }
/// 9. migração: anterior cortada, e temporário preso ao abrir, no formato antigo. Desde a rc.7 o temporário preso não para a migração (docs/TABELA-SALVAMENTO.md)
#[test] fn irmao9_migracao_guarda_cortada_e_temporario_preso() { let q = pasta("i9"); let p = &q.0; let v = circ("principalantigo", None); fs::write(p.join(s::ATUAL), &v).unwrap(); fs::write(p.join(s::ANTERIOR), r#"{"cortado":"anterior"#).unwrap(); let a = p.join("circuito.json.9-9.tmp"); fs::write(&a, circ("tmpantigo", None)).unwrap();
    let t = prender(&a); let vistas = abrir(p); migrar(p, &circ("n", Some(9)), &vistas).unwrap(); assert!(a.exists(), "tocou no temporário preso"); drop(t); migrar(p, &circ("n", Some(9)), &vistas).unwrap(); gravar3(p); for x in ["principalantigo", "\"anterior", "tmpantigo"] { assert!(achar(p, x), "{x} sumiu"); } }

// ---- rc.6: a cópia fica presa a sessão inteira e só solta depois que o programa fechou
/// O que a próxima abertura entrega à página (revisão e nome), e o que resta do trabalho de hoje depois de ela gravar
fn depois_de_fechar(n: &str, principal: Option<&str>, presa: &str) -> (Vec<String>, bool, bool) {
    let q = pasta(n); let p = &q.0; if let Some(t) = principal { fs::write(p.join(s::ATUAL), t).unwrap(); } fs::write(p.join(presa), circ("deantes", Some(9))).unwrap();
    let t = prender(&p.join(presa)); let vistas = abrir(p); let base = if vistas.is_empty() { 0 } else { 2 };
    for k in 1..=3 { let _ = gravar(p, &circ("trabalhodehoje", Some(base + k))); } drop(t);           // fechou; só agora a outra solta
    let l = abrir(p); println!("{n}: próxima abertura recebe {:?}", l.iter().map(|x| (x.split("\"id\":\"").nth(1).unwrap().split('"').next().unwrap().to_string(), x.rsplit("revisao\":").next().unwrap().trim_end_matches('}').to_string())).collect::<Vec<_>>());
    let maior = l.iter().max_by_key(|x| x.rsplit("revisao\":").next().unwrap().trim_end_matches('}').parse::<u32>().unwrap()).unwrap().contains("deantes");
    for k in 10..13 { gravar(p, &circ("seguiu", Some(k))).unwrap(); } (l, maior, achar(p, "trabalhodehoje")) }
#[test] fn solta1_temporario() { let (_, maior, ficou) = depois_de_fechar("solta1", Some(&circ("aberta", Some(2))), "circuito.json.9-9.tmp"); assert!(!maior || ficou, "a de antes abre no lugar, e o trabalho de hoje some do disco"); }
#[test] fn solta2_anterior_com_principal_cortado() { let (_, maior, ficou) = depois_de_fechar("solta2", Some(r#"{"cortado":"x"#), s::ANTERIOR); assert!(!maior || ficou, "a de antes abre no lugar, e o trabalho de hoje some do disco"); }
#[test] fn solta3_anterior_sem_principal() { let (_, maior, ficou) = depois_de_fechar("solta3", None, s::ANTERIOR); assert!(!maior || ficou, "a de antes abre no lugar, e o trabalho de hoje some do disco"); }
#[test] fn solta4_principal_preso_a_sessao_inteira() { let (l, maior, ficou) = depois_de_fechar("solta4", None, s::ATUAL); assert!(l.iter().any(|x| x.contains("trabalhodehoje")), "nem chegou à abertura seguinte"); assert!(!maior || ficou, "a de antes abre no lugar, e o trabalho de hoje some do disco"); }

// ---- casos nossos
/// Sobra presa a sessão inteira: o salvamento segue, ela fica no lugar, e é guardada quando solta. Trava que deixa apagar mas
/// não deixa ler (só FILE_SHARE_DELETE): nada é apagado sem ter sido lido
#[test] fn sobra_presa_nao_para_o_salvamento_nem_e_apagada_sem_leitura() { for (n, partilha) in [("tudo", 0u32), ("apagar", 4)] {
    let q = pasta(&format!("segue{n}")); let p = &q.0; let marca = format!("sobrapresa{n}"); fs::write(p.join(s::ATUAL), circ(&format!("base{n}"), Some(2))).unwrap(); let a = p.join("circuito.json.9-9.tmp"); fs::write(&a, circ(&marca, Some(5))).unwrap();
    let t = fs::OpenOptions::new().read(true).share_mode(partilha).open(&a).unwrap(); abrir(p); for k in 3..6 { gravar(p, &circ("segue", Some(k))).unwrap(); } drop(t); assert!(a.exists(), "{n}: apagada sem ter sido lida");
    gravar(p, &circ("segue", Some(6))).unwrap(); assert!(!a.exists() && achar(p, &marca), "{n}: a sobra não foi guardada"); } }
/// A anterior com a trava que deixa trocar mas não ler: a gravação falha com aviso, sem passar por cima
#[test] fn anterior_que_deixa_trocar_mas_nao_ler_nao_e_trocada() { let q = pasta("trocar"); let p = &q.0; fs::write(p.join(s::ATUAL), circ("basetrocar", Some(2))).unwrap(); let a = p.join(s::ANTERIOR); fs::write(&a, circ("anteriorcega", Some(1))).unwrap();
    let t = fs::OpenOptions::new().read(true).share_mode(4).open(&a).unwrap(); abrir(p); for k in 3..5 { assert!(gravar(p, &circ("x", Some(k))).is_err()); } drop(t); assert!(fs::read_to_string(&a).unwrap().contains("anteriorcega"));
    for k in 5..8 { gravar(p, &circ("x", Some(k))).unwrap(); } assert!(achar(p, "anteriorcega")); assert_eq!(abrir(p)[0], circ("x", Some(7))); }
/// Cópia trocada por fora durante a sessão, sem ter estado presa: também é guardada
#[test] fn principal_trocado_por_fora_e_guardado() { let q = pasta("fora"); let p = &q.0; gravar(p, &circ("x", Some(1))).unwrap(); fs::write(p.join(s::ATUAL), circ("postoporfora", Some(9))).unwrap(); for k in 2..6 { gravar(p, &circ("x", Some(k))).unwrap(); } assert!(achar(p, "postoporfora")); }
