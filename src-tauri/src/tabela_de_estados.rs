// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Tabela de estados da 2.2.1-rc.7 (F6-01), do lado do disco, com arquivos de verdade: o que pode haver em cada um dos quatro
// lugares do circuito, qual deles está preso ao abrir e quando solta. A 1ª sessão grava três vezes; depois,
// mais três ciclos de abrir e gravar. A
// escolha da página está em src/state/__tests__/linhagem.test.ts. A suíte comum roda uma parte (uma combinação em cada PASSO);
// com BANCADA_TABELA_INTEIRA=1, todas.
use crate::salvamento as s;
use std::{fs, os::windows::fs::OpenOptionsExt, path::{Path, PathBuf}};

const PASSO: usize = 97;
const LUGARES: [&str; 4] = [s::ATUAL, s::ANTERIOR, "circuito.json.9-9.tmp", "circuito-anterior.json.9-9.tmp"];
#[derive(Clone, Copy, PartialEq, Debug)]
enum Estado { Ausente, Cortada, Ultima, Anterior, Outra, Antiga }
use Estado::*;
const ESTADOS: [Estado; 6] = [Ausente, Cortada, Ultima, Anterior, Outra, Antiga];
#[derive(Clone, Copy, PartialEq, Debug)]
enum Solta { Durante, Depois, Nunca }

fn circuito(id: &str, rev: u32, linhagem: &str) -> String {
    format!(r#"{{"version":1,"components":[{{"id":"{id}","type":"LED","x":1,"y":2}}],"wires":[],"salvamento":{{"hora":{rev},"revisao":{rev}}},"linhagem":{linhagem}}}"#)
}
fn texto(e: Estado, lugar: usize) -> Option<String> {
    Some(match e {
        Ausente => return None,
        Cortada => format!(r#"{{"cortada":"cortada{lugar}"#),
        Ultima => circuito("ultima", 5, r#"{"id":"s1","n":3,"veio":[["s0",2]]}"#),
        Anterior => circuito("anterior", 4, r#"{"id":"s1","n":2,"veio":[["s0",2]]}"#),
        Outra => circuito("outra", 9, r#"{"id":"z1","n":7,"veio":[]}"#),
        Antiga => r#"{"version":1,"components":[{"id":"antiga","type":"LED","x":1,"y":2}],"wires":[]}"#.to_string(),
    })
}
fn existe(p: &Path, t: &str) -> bool {
    [p.to_path_buf(), p.join(s::PRESERVADAS)].iter().filter_map(|d| fs::read_dir(d).ok())
        .any(|l| l.flatten().any(|e| fs::read(e.path()).is_ok_and(|b| b == t.as_bytes())))
}

/// Um caso inteiro; devolve o que deu errado.
fn caso(p: &Path, estados: [Estado; 4], presa: Option<usize>, solta: Solta) -> Vec<String> {
    let _ = fs::remove_dir_all(p);
    fs::create_dir_all(p).unwrap();
    let textos: Vec<Option<String>> = (0..4).map(|i| texto(estados[i], i)).collect();
    for (i, t) in textos.iter().enumerate() { if let Some(t) = t { fs::write(p.join(LUGARES[i]), t).unwrap(); } }
    let mut ruins = Vec::new();
    let mut trava = presa.map(|i| fs::OpenOptions::new().read(true).share_mode(0).open(p.join(LUGARES[i])).unwrap());
    // a página abre a `ultima` se a leu; senão, a primeira que recebeu
    let lidas: Vec<String> = s::candidatos(p, |_| {}).into_iter().map(|c| c.texto).collect();
    if presa.is_some() && !(s::copia_presa(p) && s::principal_pulado(p, &s::candidatos(p, |_| {}))) { ruins.push("cópia presa sem aviso".into()); }
    let aberta = lidas.iter().find(|t| t.contains("\"ultima\"")).or(lidas.first()).cloned();
    let marca = |t: &str| ["ultima", "anterior", "outra"].iter().find(|n| t.contains(&format!("\"{n}\""))).map(|n| match *n {
        "ultima" => r#"["s1",3],["s0",2]"#, "anterior" => r#"["s1",2],["s0",2]"#, _ => r#"["z1",7]"# }).unwrap_or("").to_string();
    let mut veio = aberta.as_deref().map(marca).unwrap_or_default();
    let mut hoje = String::new();
    for sessao in 0..4 {
        if sessao > 0 {
            if solta == Solta::Depois { trava = None; }
            let l = s::candidatos(p, |_| {});
            if !l.iter().any(|c| c.texto == hoje) { ruins.push(format!("abertura {sessao}: o trabalho de hoje não chegou à página")); }
        }
        let vezes = if sessao == 0 { 3 } else { 1 };
        for k in 1..=vezes {
            if sessao == 0 && k == 2 && solta == Solta::Durante { trava = None; }
            let novo = circuito(&format!("hoje{sessao}-{k}"), 10 + sessao * 3 + k, &format!(r#"{{"id":"h{sessao}","n":{k},"veio":[{veio}]}}"#));
            let antes: Vec<PathBuf> = (0..4).map(|i| p.join(LUGARES[i])).collect();
            let r = s::gravar(p, &novo, &[]);
            let principal_preso = trava.is_some() && presa == Some(0);
            if r.is_ok() && fs::read_to_string(&antes[0]).ok().as_deref() != Some(novo.as_str()) { ruins.push("gravou e o principal não é o novo".into()); }
            if r.is_err() && !(trava.is_some() && matches!(presa, Some(0) | Some(1))) { ruins.push(format!("sessão {sessao}, gravação {k}: {}", r.unwrap_err())); }
            else if principal_preso && !existe(p, &novo) { ruins.push("principal preso, e o trabalho não ficou no temporário".into()); }
            hoje = novo;
        }
        veio = format!(r#"["h{sessao}",{vezes}]{}{veio}"#, if veio.is_empty() { "" } else { "," });
    }
    drop(trava);
    // o que pode sair: a aberta e as antepassadas dela, provadas pela linhagem
    let provada = |t: &str| aberta.as_deref().is_some_and(|a| a != texto(Antiga, 0).unwrap() && (t == a || (a.contains("\"ultima\"") && t.contains("\"anterior\""))));
    for t in textos.iter().flatten() { if !provada(t) && !existe(p, t) { ruins.push(format!("sumiu: {t}")); } }
    if !existe(p, &hoje) { ruins.push("o último trabalho sumiu".into()); }
    ruins
}

#[test]
fn nenhuma_combinacao_perde_uma_copia() {
    let inteira = std::env::var_os("BANCADA_TABELA_INTEIRA").is_some();
    s::SEM_ESPERAR_O_DISCO.store(true, std::sync::atomic::Ordering::SeqCst);
    let p = std::env::temp_dir().join(format!("bl-tabela-{}", std::process::id()));
    let (mut n, mut feitos, mut ruins) = (0usize, 0usize, Vec::new());
    for a in ESTADOS { for b in ESTADOS { for c in ESTADOS { for d in ESTADOS {
        let e = [a, b, c, d];
        for presa in [None, Some(0), Some(1), Some(2), Some(3)] {
            if presa.is_some_and(|i: usize| e[i] == Ausente) { continue; }
            for solta in [Solta::Durante, Solta::Depois, Solta::Nunca] {
                if presa.is_none() && solta != Solta::Durante { continue; }
                n += 1;
                if !inteira && !n.is_multiple_of(PASSO) { continue; }
                feitos += 1;
                for r in caso(&p, e, presa, solta) { if ruins.len() < 8 { ruins.push(format!("{e:?} presa {presa:?} solta {solta:?}: {r}")); } }
            }
        }
    } } } }
    let _ = fs::remove_dir_all(&p);
    println!("combinações: {n}; feitas: {feitos}; com erro: {}", ruins.len());
    assert!(ruins.is_empty(), "{ruins:#?}");
    assert!(feitos >= n / PASSO);
}
