<!-- Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT -->
# Segurança e privacidade

## O Windows avisou que protegeu o computador

Isso aparece porque o programa é gratuito e não tem assinatura digital paga, não porque foi encontrado algum
problema. Para abrir: clique em **Mais informações** e depois em **Executar assim mesmo**. Para conferir antes:

1. Baixe só da [página de versões](https://github.com/HeraldoAntunes/bancada-livre/releases) deste repositório.
2. Compare o SHA-256 do arquivo com o `SHA256SUMS.txt` da mesma versão (no PowerShell:
   `Get-FileHash .\Instalar-BancadaLivre-<versão>.zip`).
3. Se quiser, confira também a assinatura gratuita do Sigstore, como explicado abaixo.
## Como o Bancada Livre protege o computador e os dados

- **Funciona offline.** O simulador é distribuído como HTML único para o navegador e, no Windows, em zips com uma
  janela própria Tauri/WebView2. Não exige servidor nem conta para montar, simular e salvar circuitos; não tem
  telemetria da aplicação, anúncios nem rastreamento. Extraia o zip antes de abrir o executável.
- **Política de segurança no próprio arquivo.** O HTML traz uma `Content-Security-Policy` que só deixa rodar o
  script embutido (liberado pelo hash SHA-256 dele) e bloqueia requisições da página à rede, imagens externas,
  formulários e plug-ins. Essa política não controla conexões próprias do WebView2 nem serviços do navegador.
- **Privacidade do componente da janela.** O WebView2 pode abrir conexões próprias com a Microsoft, mesmo com as
  restrições configuradas pelo programa. Não há garantia de ausência total de tráfego. O botão de verificar versão
  abre a página do projeto no navegador somente quando acionado.
- **Arquivos de circuito validados.** Antes de abrir um circuito, a página confere o tamanho (teto de 2 milhões de
  caracteres), os tipos, os pinos, os fios e as posições, e recusa o que estiver fora disso sem mexer na bancada; os
  textos do arquivo aparecem sempre como texto, nunca como código. Detalhes em
  [ARQUITETURA.md](../docs/ARQUITETURA.md#arquivo-de-circuito-json).
- **Salvamento local.** O circuito fica só no computador: no navegador, no localStorage; no Windows, também em
  %LOCALAPPDATA%\Bancada Livre\circuito.json, com uma reserva. Cópias divergentes viram uma pergunta, e cópias
  recusadas são guardadas à parte, nunca apagadas. Salve também um .json para guardar ou entregar: queda de energia
  e encerramento forçado podem perder alterações ainda não gravadas. Detalhes em
  [ARQUITETURA.md](../docs/ARQUITETURA.md#salvamento-automático-e-recuperação).
- **CSV conferível.** A exportação protege os prefixos de fórmula `=`, `+`, `-` e `@` com apóstrofo; o leitor do
  gabarito restaura os nomes para comparação. Essa proteção não torna seguro outro conteúdo aberto numa planilha.
- **Arquivo conferível.**
  - Cada versão vem com `SHA256SUMS.txt`.
  - Cada anexo da release vem com uma assinatura do Sigstore (`<arquivo>.sigstore.json`), feita pelo workflow
    `assinar-release.yml` deste repositório. Ela confirma que o arquivo é o mesmo publicado na release. Para conferir
    (com o [cosign](https://docs.sigstore.dev/cosign/system_config/installation/)):
    `cosign verify-blob --bundle <arquivo>.sigstore.json --certificate-identity-regexp "^https://github.com/HeraldoAntunes/bancada-livre/.github/workflows/assinar-release.yml@" --certificate-oidc-issuer https://token.actions.githubusercontent.com <arquivo>`
  - A release também traz um atestado de origem (SLSA), `bancada-livre-v<versão>.intoto.jsonl`: um só por release,
    cobrindo todos os anexos, que liga cada um ao workflow que o publicou. Com o [GitHub CLI](https://cli.github.com/), basta:
    `gh attestation verify <arquivo> --repo HeraldoAntunes/bancada-livre`

## Versões com suporte

Só a versão mais recente recebe correções de segurança. A versão em uso aparece no canto superior direito do
simulador e na janela **Sobre**.

## Como relatar uma vulnerabilidade

Não abra uma *issue* pública com os detalhes da falha. Use o aviso privado do GitHub: no repositório, aba
**Security**, botão **Report a vulnerability**. Informe a versão, o passo a passo para reproduzir e o impacto.

O que esperar:
- confirmação de recebimento em até 7 dias;
- avaliação e plano de correção em até 30 dias;
- a correção sai numa versão nova, com a falha descrita no CHANGELOG e no aviso de segurança publicado depois da
  correção (divulgação coordenada). Quem relatou recebe crédito, se quiser.

Correções de segurança têm prioridade sobre qualquer outro trabalho no projeto.
