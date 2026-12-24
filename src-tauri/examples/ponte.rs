// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Ponte de testes, fora do programa: põe o salvamento.rs de verdade atrás de linhas de JSON, para a página de verdade falar com
// ele (instalador/testar-dias-de-uso.mjs). Cada execução é uma abertura do programa. A pasta de dados vem no argumento.
#![allow(dead_code)]
#[path = "../src/salvamento.rs"]
mod salvamento;
use serde_json::{json, Value};
use std::{io::{BufRead, Write}, path::PathBuf};

fn main() {
    let pasta = PathBuf::from(std::env::args().nth(1).expect("falta a pasta de dados"));
    let texto = |v: &Value, k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let lista = |v: &Value, k: &str| v.get(k).and_then(Value::as_array).cloned().unwrap_or_default();
    #[cfg(windows)]
    let mut travas: Vec<(String, std::fs::File)> = Vec::new();
    for linha in std::io::stdin().lock().lines() {
        let v: Value = serde_json::from_str(&linha.unwrap()).unwrap();
        let args = v.get("args").cloned().unwrap_or(Value::Null);
        let r: Result<Value, String> = match texto(&v, "comando").as_str() {
            "abrir" => { let mut log = Vec::new(); let inicio = salvamento::para_a_pagina(&pasta, |c| log.push(c.to_string())); Ok(json!({ "inicio": inicio, "log": log })) }
            "salvar_circuito" => {
                let recusadas: Vec<String> = lista(&args, "recusadas").iter().filter_map(|x| x.as_str().map(str::to_string)).collect();
                salvamento::gravar(&pasta, &texto(&args, "texto"), &recusadas).map(|()| Value::Null).map_err(|e| e.to_string())
            }
            "migrar_circuitos" => {
                let pares: Vec<salvamento::Par> = lista(&args, "copias").iter()
                    .map(|c| salvamento::Par { original: texto(c, "original"), envelope: texto(c, "envelope") }).collect();
                salvamento::migrar(&pasta, &texto(&args, "texto"), &pares, args.get("reiniciarRevisao").and_then(Value::as_bool).unwrap_or(false))
                    .map(|()| json!({ "ok": true })).map_err(|e| e.to_string())
            }
            #[cfg(windows)]
            "prender" => {
                use std::os::windows::fs::OpenOptionsExt;
                let nome = texto(&v, "arquivo");
                std::fs::OpenOptions::new().read(true).share_mode(0).open(pasta.join(&nome)).map(|f| { travas.push((nome, f)); Value::Null }).map_err(|e| e.to_string())
            }
            #[cfg(windows)]
            "soltar" => { travas.clear(); Ok(Value::Null) }
            _ => Ok(Value::Null),
        };
        let saida = match r { Ok(v) => json!({ "ok": v }), Err(e) => json!({ "erro": e }) };
        println!("{saida}");
        std::io::stdout().flush().unwrap();
    }
}
