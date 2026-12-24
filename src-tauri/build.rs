// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Preparo do Tauri: ícone, dados de versão e permissões da janela, e o manifesto completo (bancada.manifest) no lugar
// do mínimo do Tauri, que só traz os controles comuns 6. O nosso é o de um programa comum do Windows: roda como o
// usuário (asInvoker, sem pedir administrador), declara o Windows 10 e 11 e a escala por tela (a tela de abertura
// nativa nasce antes da janela do Tauri e precisa sair nítida em 125% e 150%, sem o Windows esticar a imagem); os
// controles comuns 6 continuam. O arquivo é só ASCII e sem comentário: um acento dentro dele quebra a abertura do exe
// ("configuração lado a lado incorreta", erro 14001). O teste `manifesto_completo_e_so_ascii`, em main.rs, confere.
/// Os comandos que a página pode chamar: os mesmos do generate_handler! do main.rs (o teste do projeto confere).
const COMANDOS: [&str; 7] = ["salvar_circuito", "migrar_circuitos", "ver_versao_nova", "fechar", "fechar_sem_gravar",
    "abertura_pronta", "abrir_preservadas"];

fn main() {
    println!("cargo:rerun-if-changed=bancada.manifest");
    let janelas = tauri_build::WindowsAttributes::new().app_manifest(include_str!("bancada.manifest"));
    // permissões mínimas: a página só chama os comandos do próprio programa, um por um (capabilities/padrao.json), sem
    // o core:default, que abria para ela os plugins do núcleo (janela, eventos, caminhos, menu...) que ela não usa
    let comandos = tauri_build::AppManifest::new().commands(&COMANDOS);
    tauri_build::try_build(tauri_build::Attributes::new().windows_attributes(janelas).app_manifest(comandos))
        .expect("preparo do Tauri falhou");
}