<!-- Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT -->
<p align="center"><img src="src/assets/icone.svg" alt="" width="120"></p>

<h1 align="center">Bancada Livre <img src="docs/img/bandeira-brasil.svg" alt="Brasil" title="Feito no Brasil" width="20" height="14"></h1>

<p align="center"><b>Simulador livre e offline de lógica digital, para montar e testar circuitos em sala de aula.</b><br>
O aluno liga chaves, portas, CIs 74xx, flip-flops, LEDs e displays e vê o sinal propagar na hora, com a
tabela-verdade e a expressão booleana do circuito inteiro. Livre, gratuito e sem internet.</p>

<p align="center">
  <a href="https://github.com/HeraldoAntunes/bancada-livre/releases/latest"><img src="https://img.shields.io/github/v/release/HeraldoAntunes/bancada-livre?label=vers%C3%A3o" alt="Versão"></a>
  <img src="https://img.shields.io/badge/situa%C3%A7%C3%A3o-est%C3%A1vel-2b8a3e" alt="Situação: estável">
  <a href="LICENSE"><img src="https://img.shields.io/badge/licen%C3%A7a-MIT-blue" alt="Licença MIT"></a>
  <a href="https://doi.org/10.5281/zenodo.23696269"><img src="https://zenodo.org/badge/DOI/10.5281/zenodo.23696269.svg" alt="DOI"></a>
  <a href="https://github.com/HeraldoAntunes/bancada-livre/releases"><img src="https://img.shields.io/github/downloads/HeraldoAntunes/bancada-livre/total?label=downloads" alt="Downloads"></a>
  <br>
  <a href="#sistemas"><img src="https://img.shields.io/badge/testado%20no-Edge%20%C2%B7%20Windows%2011-0078D6" alt="Testado no Edge · Windows 11"></a>
  <img src="https://img.shields.io/badge/internet-n%C3%A3o%20precisa-2b8a3e" alt="Não precisa de internet">
  <br>
  <img src="https://img.shields.io/badge/feito%20em-TypeScript-3178C6?logo=typescript&logoColor=white" alt="Feito em TypeScript">
  <a href="https://github.com/HeraldoAntunes/bancada-livre/actions/workflows/testes.yml"><img src="https://github.com/HeraldoAntunes/bancada-livre/actions/workflows/testes.yml/badge.svg" alt="Testes"></a>
  <a href="https://scorecard.dev/viewer/?uri=github.com/HeraldoAntunes/bancada-livre"><img src="https://api.scorecard.dev/projects/github.com/HeraldoAntunes/bancada-livre/badge" alt="OpenSSF Scorecard"></a>
</p>

<p align="center">
  <a href="https://github.com/HeraldoAntunes/bancada-livre/releases/latest"><b>⬇ Baixar o Bancada Livre</b></a>
  &nbsp;·&nbsp; <a href="docs/GUIA-DE-USO.md">Guia de uso</a>
  &nbsp;·&nbsp; <a href="#programas-livres-">Programas Livres</a>
</p>

<p align="center"><img src="docs/img/capa.png" alt="Bancada Livre: simulador livre e offline de lógica digital" width="820"></p>

<p align="center">
  <a href="#qual-arquivo-baixar">Baixar</a> · <a href="#como-abrir">Como abrir</a> · <a href="#recursos">Recursos</a> ·
  <a href="#sistemas">Sistemas</a> · <a href="#perguntas-frequentes">Perguntas</a> · <a href="#programas-livres-">Programas Livres</a>
</p>

## Qual arquivo baixar?

Versão atual: **2.2.1**

| Para quê | Baixar |
|---|---|
| **Windows: instalar ou usar sem instalar** (extraia o zip e abra o `BancadaLivre.exe`) | [**Instalar-BancadaLivre-2.2.1.zip**](https://github.com/HeraldoAntunes/bancada-livre/releases/download/v2.2.1/Instalar-BancadaLivre-2.2.1.zip) |
| Windows de escola sem internet (traz o WebView2 da Microsoft) | [BancadaLivre-2.2.1-sem-internet.zip](https://github.com/HeraldoAntunes/bancada-livre/releases/download/v2.2.1/BancadaLivre-2.2.1-sem-internet.zip) |
| Qualquer sistema, sem instalar nada: abre no navegador | [BancadaLivre-2.2.1.html](https://github.com/HeraldoAntunes/bancada-livre/releases/download/v2.2.1/BancadaLivre-2.2.1.html) |

Se o Windows avisar "o Windows protegeu o computador", clique em **Mais informações → Executar assim mesmo** (o
programa é gratuito e não tem assinatura paga). Versões anteriores e a conferência dos arquivos ficam na
[página de versões](https://github.com/HeraldoAntunes/bancada-livre/releases).

- **Grátis e livre:** licença [MIT](LICENSE). Use, copie e distribua à vontade, inclusive em escolas e redes de ensino.
- **Sem internet, sem conta, sem anúncios:** os circuitos ficam só no seu computador.
- **Novidades:** o que mudou em cada versão está no [CHANGELOG](CHANGELOG.md).

> **Aviso:** projeto independente e voluntário, fornecido "no estado em que se encontra", **sem garantia de qualquer
> tipo**. As marcas citadas pertencem aos seus donos; o Bancada Livre é um projeto independente, sem vínculo com elas.

## Como abrir

1. Abra a página de **[downloads (Releases)](https://github.com/HeraldoAntunes/bancada-livre/releases/latest)**.
2. Baixe o arquivo que serve para você:

   | Arquivo | Para quem |
   |---|---|
   | **`Instalar-BancadaLivre-x.y.z.zip`** ⭐ | **quase todo mundo no Windows.** Extraia o zip (botão direito, **Extrair tudo**), abra o `BancadaLivre.exe` com dois cliques e responda **Sim** para instalar: ele cria os atalhos no menu Iniciar e na Área de Trabalho, abre numa janela própria e não pede senha de administrador. Responda **Não** para só usar agora, sem instalar (serve para pendrive). Para atualizar, baixe o novo e abra do mesmo jeito; os circuitos salvos continuam lá. |
   | `BancadaLivre-x.y.z-sem-internet.zip` | escola sem internet num Windows sem o WebView2 da Microsoft (que desenha a janela): extraia o zip e abra `BancadaLivre.exe`; ele oferece instalar o WebView2 que vem junto |
   | `BancadaLivre-x.y.z.html` | qualquer sistema: abra com dois cliques no navegador. É um arquivo só, que dá para pôr no Moodle ou mandar por e-mail |
   | Código-fonte | só para quem vai estudar ou modificar o programa |

3. Abra pelo atalho **Bancada Livre** no Menu Iniciar (ou pelo arquivo HTML, no navegador).

Para conferir se o arquivo é legítimo, compare o SHA-256 (uma "impressão digital" do arquivo: se um só byte mudar,
ela muda) com o `SHA256SUMS.txt` da mesma página (troque `x.y.z` pela versão que baixou):
```powershell
certutil -hashfile Instalar-BancadaLivre-x.y.z.zip SHA256
```

## Como é
| Somador completo com portas lógicas | Semáforo com contador e tabela-verdade |
|---|---|
| ![Somador completo montado com portas XOR, AND e OR, com a tabela-verdade ao lado](docs/img/somador-completo.png) | ![Semáforo com contador de 2 bits, três LEDs coloridos e a tabela-verdade de cada contagem](docs/img/semaforo-contador.png) |
| **Decodificador 7448 no display de 7 segmentos** | **Decodificador 74138 acendendo 8 LEDs** |
| ![Chaves BCD ligadas ao 7448 e ao display, mostrando o dígito 5](docs/img/display-7448.png) | ![Três chaves no 74138, com oito LEDs vermelhos e as expressões de cada saída](docs/img/decodificador-74138.png) |

## Recursos
- **8 portas** no símbolo americano (ANSI): AND, OR, NAND, NOR, XOR e XNOR, de 2 a 8 entradas, e NOT e BUFFER, de uma entrada.
- **Entradas:** chave (SWITCH), CLOCK de 0,5 a 10 Hz (com rodar, pausar e avançar meio período no próprio
  componente), NÍVEL ALTO (1), NÍVEL BAIXO (0), PUSH BUTTON, **banco de chaves** de 4 ou 8 posições e
  **contador automático** de 2 a 4 bits, que gera as combinações no ritmo escolhido.
- **Memória (aba MEMÓRIA):** flip-flops D, JK, T e SR, disparados na subida do clock, com PR e CLR, e a trava D
  (latch). Cada um mostra o valor que guarda.
- **Saídas:** LED (azul, vermelho, verde ou amarelo), **barra de LEDs** de 4 ou 8, display de 7 segmentos (BCD
  de 0 a 9, hexadecimal de 0 a F, ou segmento a segmento) e SONDA.
- **Fios que mostram o estado** pela cor e pela espessura: em 1, azul e grosso; em 0, cinza e fino. Estados 0, 1,
  X (indefinido, como uma entrada solta) e E (erro: duas saídas no mesmo ponto ou laço).
- **Tabela-verdade** automática de cada porta e do circuito, com os bits do contador como entradas. Clicar numa
  linha aplica aquela combinação ao circuito. Abaixo dela aparece a **expressão booleana**, e o botão **Destacar**
  abre a tabela numa janela grande, boa para projetar.
- **Mapa de Karnaugh** de 2 a 4 variáveis, com os grupos coloridos e a **expressão simplificada**.
- **Linha do tempo:** a onda de cada clock, chave, flip-flop e LED ao longo do tempo (diagrama de tempo).
- **Conferir com gabarito:** importe a tabela esperada em CSV e veja, linha a linha, onde o circuito bate ou não.
- **CIs da série 74xx** com a pinagem real e alimentação VCC e GND obrigatória, como na protoboard: 7400, 7402,
  7404, 7408, 7432, 7486, o decodificador 7448, o decodificador 74138, o multiplexador 74151, o somador de 4 bits
  74283 e os sequenciais 7474 (dois flip-flops D), 7476 (dois JK), 74161 (contador de 4 bits) e 74164
  (registrador de deslocamento de 8 bits). O **Guia de CIs** mostra a pinagem e dicas de bancada de cada chip.
- **Modo passo a passo:** o sinal avança uma porta de cada vez.
- **40 circuitos de exemplo** em cinco grupos (Básico, Intermediário, Avançado, Memória e CIs), da porta AND
  sozinha até o contador assíncrono com JK, o registrador de deslocamento e o contador 74161 no display.
- **Bancada confortável:** zoom no ponto do cursor, **Ajustar** para ver o circuito inteiro, espelhar e girar
  componentes, texto livre para anotar, nome das portas (`Aa`), desfazer e refazer.
- **Salvar e exportar:** salvamento automático, circuito em `.json`, imagem PNG ou SVG da bancada e tabela em CSV.
- **Agentes de IA:** cada ação do programa existe também como comando, para um agente de IA que controla o
  navegador usar o simulador sem clicar (ver [Para quem desenvolve](#para-quem-desenvolve)).

## Sistemas
| | Windows 10 e 11 | Linux | macOS |
|---|---|---|---|
| Instalador, atalho e janela própria | ✅ | não (use o HTML) | não (use o HTML) |
| Arquivo HTML no navegador | ✅ testado no Microsoft Edge | ✅ conferido com Chromium e Firefox por testes automáticos | ⚠️ deve funcionar, não testado |

O programa instalado tem janela própria, desenhada pelo **WebView2** da Microsoft, que já vem no Windows 10 e 11
(se faltar, o zip "sem internet" traz o instalador oficial dele). Não depende do navegador do dia a dia. O arquivo HTML funciona em navegadores atuais (Chrome, Edge, Firefox,
Safari); foi testado no Windows 11 com o Microsoft Edge. Em telas com menos de 1366 px de largura, a barra superior
passa a ocupar duas linhas.

## Atalhos de teclado
| Tecla | Ação | Tecla | Ação |
|---|---|---|---|
| `Ctrl+Z` / `Ctrl+Y` | desfazer / refazer | `Delete` | apagar o item selecionado |
| `E` | espelhar o componente selecionado | `R` | girar 90 graus |
| `Ctrl` e `+` / `Ctrl` e `−` | ampliar / reduzir | `Ctrl+0` | mostrar todo o circuito (Ajustar) |
| `→` ou `Espaço` / `←` (passo a passo) | próximo nível / nível anterior | `Home` / `Esc` (passo a passo) | reiniciar / sair |

Duplo clique num componente abre a janela de edição dele.

## Perguntas frequentes
**É de graça mesmo?** Sim. É software livre (licença MIT): pode usar, copiar, instalar em quantos computadores quiser e
distribuir.

**Precisa de internet?** Não para montar, simular ou salvar circuitos. A janela do Windows usa o WebView2, que
pode abrir conexões próprias com a Microsoft. Veja [Privacidade](#privacidade).

**Onde ficam os meus circuitos?** O salvamento automático guarda o circuito no próprio navegador, neste computador;
no programa do Windows, também em arquivos na pasta `%LOCALAPPDATA%\Bancada Livre` (cole na barra do Explorador de
Arquivos para abrir). Se não conseguir gravar (por
exemplo, disco cheio ou armazenamento bloqueado), a barra de baixo avisa: use **Salvar** antes de fechar. Queda de
energia ou encerramento forçado podem perder mudanças ainda não gravadas. Para guardar uma cópia ou entregar,
use **Salvar**, que baixa um arquivo `.json`; **Abrir** carrega de volta.

**Posso pôr no Moodle ou mandar para os alunos?** Pode. O `BancadaLivre-x.y.z.html` é o simulador inteiro num arquivo
só: o aluno abre com dois cliques, sem instalar nada.

**O antivírus reclamou. É seguro?** Os arquivos passam pelo VirusTotal (dezenas de antivírus) antes de cada publicação, e você pode
conferir o SHA-256 e a assinatura digital gratuita do Sigstore (o `.sigstore.json`, que mostra que o arquivo saiu
deste repositório pelo GitHub). Alertas de "editor desconhecido" acontecem porque não há assinatura
digital paga. Veja [SECURITY.md](.github/SECURITY.md).

**Tem flip-flop e memória?** Tem, desde a 2.0: flip-flops D, JK, T e SR, a trava D e os CIs 7474, 7476, 74161
e 74164, com a linha do tempo para ver o que acontece a cada pulso do clock.

**Posso usar na minha escola ou rede de ensino?** Pode, à vontade, mantendo o aviso de licença.

**Encontrei um erro ou tenho uma ideia.** Abra uma [issue](https://github.com/HeraldoAntunes/bancada-livre/issues/new/choose).

## Para quem desenvolve

TypeScript, React 18, SVG, Vite e zustand, com testes no Vitest. Precisa do Node.js.

```bash
npm install      # primeira vez
npm run dev      # abre em http://localhost:5173
npm test         # testes automáticos
npm run lint     # linter
npm run build    # gera dist/index.html, o arquivo único
```

Para entender o código, veja [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

### Comandos (para agentes de IA)

Cada ação da tela existe também como comando, para um agente de IA que controla o navegador usar o simulador sem
clicar. No console do navegador, com o Bancada Livre aberto:

```js
bancadaLivre.listar()                                          // comandos, descrições e parâmetros
bancadaLivre.executar('componente.adicionar', { tipo: 'AND' }) // devolve { ok, resultado } ou { ok: false, erro }
bancadaLivre.executar('fio.ligar', { de: 'c1:out', para: 'c2:in0' })
bancadaLivre.executar('tabela.ler')
```

Montar e editar por comando entra no Desfazer, como pelo mouse; mexer nas chaves e no clock não entra. O registro
fica em `src/comandos.ts`.

## Privacidade

O simulador funciona sem internet e não envia nada a servidores. O arquivo HTML bloqueia qualquer acesso da página
à rede. O botão **Ver se há versão nova**, na janela Sobre, só abre a página do programa no seu navegador.

No programa do Windows, a janela é desenhada pelo WebView2, um componente da Microsoft. O programa desliga os
serviços de rede dele, mas o WebView2 pode abrir conexões próprias com a Microsoft. O simulador não usa essas
conexões.

O circuito em uso fica guardado neste computador (salvamento automático): no navegador e, no programa do Windows,
também num arquivo na pasta `%LOCALAPPDATA%\Bancada Livre`. Lá também ficam os
ajustes: o botão **Aa** (nomes das portas) e a posição das janelas da tabela-verdade e da linha do tempo. Quando você
clica em **Salvar**, **PNG** ou **SVG**, o arquivo vai para a pasta de downloads do navegador, ou para onde ele perguntar. Não há conta, login,
propaganda nem rastreamento.

## Contribuir
Sugestões e correções são bem-vindas. Veja [CONTRIBUTING.md](.github/CONTRIBUTING.md) e a política de segurança em
[SECURITY.md](.github/SECURITY.md).

## Como citar
Se usar o Bancada Livre num trabalho, artigo ou material didático, cite a versão usada. Os dados estão em
[CITATION.cff](CITATION.cff); no GitHub, o botão **Cite this repository** gera a referência pronta (APA ou BibTeX).
Cada versão fica arquivada no Zenodo com DOI. O DOI geral, que leva sempre à versão mais recente, é
[10.5281/zenodo.23696269](https://doi.org/10.5281/zenodo.23696269).

## Registro
Programa de computador registrado no INPI (Instituto Nacional da Propriedade Industrial) sob o nº
**BR 51 2026 010253-7**, com o certificado publicado na Revista da Propriedade Industrial nº 2914, de 10/11/2026.
O registro é da versão 2.1.3; as versões seguintes são derivações dela. O registro prova a autoria e a data; o
programa continua livre, sob a licença MIT.

## Como foi feito

O Bancada Livre foi criado e dirigido por **Heraldo Antunes**, por conta própria, para uso no ensino. Foi feito com apoio de
**inteligência artificial** (Claude, da Anthropic, pelo Claude Code, e Codex, da OpenAI), usada como ferramenta:
a ideia, os requisitos, as decisões de didática, a revisão e a aprovação de cada versão são do autor. Os commits
registram a assistência por IA; a janela **Sobre**, aberta pelo número da versão, também informa esse uso.

## Licença

Licença **MIT** (ver [LICENSE](LICENSE)): uso, cópia, modificação e distribuição livres, inclusive por outras
instituições de ensino, mantendo o aviso de autoria. As bibliotecas de terceiros e suas licenças estão em
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

### Autoria dos desenhos
Os símbolos das portas, os corpos dos componentes, os CIs, os ícones e a capa foram **desenhados para o Bancada
Livre**, como código SVG escrito no próprio projeto, e estão sob a mesma licença MIT. Nenhum desenho foi copiado de
outros programas ou pacotes de ícones. As portas seguem apenas a **convenção** dos símbolos distintivos (ANSI/IEEE
91), e a pinagem dos CIs segue as folhas de dados dos fabricantes; o desenho de cada componente é original.

## Programas Livres <img src="docs/img/bandeira-brasil.svg" alt="Brasil" title="Feito no Brasil" width="20" height="14">

Programas gratuitos e de código aberto, feitos por um professor para resolver o próprio dia a dia: dar aula, trabalhar
com cálculos e documentos e cuidar de tarefas pessoais. Cada um funciona sozinho, sem internet e sem conta.

### Para dar aula

<table>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/giz-livre/main/docs/img/icone.png" alt="" width="36"></td><td width="150"><b>Giz&nbsp;Livre</b></td><td width="480">Lousa digital para dar aula com caneta, toque ou mouse</td><td width="150"><a href="https://github.com/HeraldoAntunes/giz-livre">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/giz-livre/releases/latest">Baixar</a></td></tr>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/giz-na-tela/main/docs/img/icone.png" alt="" width="36"></td><td width="150"><b>Giz&nbsp;na&nbsp;Tela</b></td><td width="480">Escrever por cima de qualquer programa aberto no computador</td><td width="150"><a href="https://github.com/HeraldoAntunes/giz-na-tela">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/giz-na-tela/releases/latest">Baixar</a></td></tr>
</table>

### Para engenharia e cálculo

<table>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/mc-livre/main/docs/img/icone.png" alt="" width="36"></td><td width="150"><b>MC&nbsp;Livre</b></td><td width="480">Folha de cálculo de engenharia: fórmulas com unidades, matrizes, gráficos e memorial em PDF</td><td width="150"><a href="https://github.com/HeraldoAntunes/mc-livre">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/mc-livre/releases">Testar</a></td></tr>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/bancada-livre/main/src/assets/icone.svg" alt="" width="36"></td><td width="150"><b>Bancada&nbsp;Livre</b></td><td width="480"><b>Simulador de lógica digital: portas, CIs 74xx, flip-flops e tabela-verdade · você está aqui</b></td><td width="150"><a href="https://github.com/HeraldoAntunes/bancada-livre">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/bancada-livre/releases/latest">Baixar</a></td></tr>
</table>

### Utilidades

<table>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/tarja-livre/main/docs/img/icone.svg" alt="" width="36"></td><td width="150"><b>Tarja&nbsp;Livre</b></td><td width="480">Tarjar dados pessoais em PDF, de um jeito que a tarja não sai</td><td width="150"><a href="https://github.com/HeraldoAntunes/tarja-livre">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/tarja-livre/releases/latest">Baixar</a></td></tr>
<tr><td width="44"><img src="https://raw.githubusercontent.com/HeraldoAntunes/amplia/main/docs/img/icone.png" alt="" width="36"></td><td width="150"><b>Amplia</b></td><td width="480">Ampliar imagens em pôsteres para imprimir em folhas A4</td><td width="150"><a href="https://github.com/HeraldoAntunes/amplia">GitHub</a>&nbsp;·&nbsp;<a href="https://github.com/HeraldoAntunes/amplia/releases">Testar</a></td></tr>
</table>
