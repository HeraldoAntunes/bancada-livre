// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Testes do projeto (não do motor): metadados que precisam andar juntos a cada versão.
import { describe, expect, it } from 'vitest'
import pkg from '../../package.json'
import changelog from '../../CHANGELOG.md?raw'
import citation from '../../CITATION.cff?raw'
import notices from '../../THIRD-PARTY-NOTICES.md?raw'
import lock from '../../package-lock.json'
import readme from '../../README.md?raw'
import indexHtml from '../../index.html?raw'
import iconeSvg from '../assets/icone.svg?raw'
import { comIcone } from '../build/icone'
import topBarFonte from '../ui/TopBar.tsx?raw'
import sobreFonte from '../ui/AboutDialog.tsx?raw'
import { EXAMPLES } from '../examples'
import { SOBRE } from '../ui/sobre'
import { PAGINA_VERSOES } from '../comandos'
import tauriConf from '../../src-tauri/tauri.conf.json'
import cargoToml from '../../src-tauri/Cargo.toml?raw'
import sistemaRs from '../../src-tauri/src/sistema.rs?raw'
import instalacaoRs from '../../src-tauri/src/instalacao.rs?raw'
import mainRs from '../../src-tauri/src/main.rs?raw'
import capacidades from '../../src-tauri/capabilities/padrao.json'
import buildRs from '../../src-tauri/build.rs?raw'
import cspTs from '../build/csp.ts?raw'

describe('versão igual em todos os lugares', () => {
  // A tela Sobre e a barra leem a versão do package.json; os demais lugares são texto.
  it('CHANGELOG: a última versão publicada é a do package.json', () => {
    const m = changelog.match(/^## \[(\d+\.\d+\.\d+)\]/m)
    expect(m?.[1]).toBe(pkg.version)
  })

  it('CITATION.cff: version é a do package.json', () => {
    const m = citation.match(/^version:\s*"([^"]+)"/m)
    expect(m?.[1]).toBe(pkg.version)
  })

  it('CITATION.cff: date-released é a data da versão publicada no CHANGELOG', () => {
    const cl = changelog.match(/^## \[\d+\.\d+\.\d+\]\D*(\d{4}-\d{2}-\d{2})/m)
    const cf = citation.match(/^date-released:\s*"([^"]+)"/m)
    expect(cf?.[1]).toBe(cl?.[1])
  })
})

describe('CHANGELOG (Keep a Changelog, linguagem de usuário)', () => {
  it('abre com a seção "Não publicado" antes de qualquer versão', () => {
    const naoPublicado = changelog.indexOf('## [Não publicado]')
    const primeiraVersao = changelog.search(/^## \[\d/m)
    expect(naoPublicado).toBeGreaterThan(-1)
    expect(naoPublicado).toBeLessThan(primeiraVersao)
  })

  it('não usa travessão nem meia-risca', () => {
    expect(changelog).not.toMatch(/[—–]/)
  })
})

describe('dependências', () => {
  // Versão exata: o build de hoje e o de daqui a um ano usam os mesmos pacotes.
  it('todas com versão fixa no package.json, sem ^ nem ~', () => {
    const todas = { ...pkg.dependencies, ...pkg.devDependencies }
    const soltas = Object.entries(todas).filter(([, v]) => !/^\d+\.\d+\.\d+$/.test(v))
    expect(soltas).toEqual([])
  })
})

describe('cabeçalho de autoria e licença', () => {
  const CABECALHO = 'Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT'
  const proprios = {
    ...import.meta.glob(['../**/*.{ts,tsx,css}'], { query: '?raw', import: 'default', eager: true }),
    ...import.meta.glob(['../../index.html', '../../vite.config.ts', '../../eslint.config.js'], {
      query: '?raw',
      import: 'default',
      eager: true,
    }),
  } as Record<string, string>

  it('acha os arquivos (o teste não pode passar vazio)', () => {
    expect(Object.keys(proprios).length).toBeGreaterThan(30)
  })

  it('todo arquivo próprio começa com o cabeçalho de uma linha', () => {
    const sem = Object.entries(proprios)
      .filter(([, texto]) => {
        const linhas = texto.split(/\r?\n/)
        const primeira = /^<!doctype/i.test(linhas[0]) ? linhas[1] : linhas[0]
        return !primeira?.includes(CABECALHO)
      })
      .map(([caminho]) => caminho)
    expect(sem).toEqual([])
  })
})

describe('componentes de terceiros', () => {
  // O scheduler entra no HTML junto com o react-dom; loose-envify e js-tokens só agem no build.
  const embutidos = [...Object.keys(pkg.dependencies), 'scheduler']
  const pacotes = (lock as { packages: Record<string, { version: string; license: string }> }).packages

  it('THIRD-PARTY-NOTICES lista cada biblioteca embutida com versão e licença', () => {
    const faltando = embutidos.filter((nome) => {
      const p = pacotes[`node_modules/${nome}`]
      const linha = notices.split(/\r?\n/).find((l) => l.startsWith(`| ${nome} |`))
      return !linha || !linha.includes(p.version) || !linha.includes(p.license)
    })
    expect(faltando).toEqual([])
  })

  it('não tem "--", que quebraria o comentário embutido no HTML', () => {
    expect(notices).not.toContain('--')
  })
})

describe('README e tela Sobre', () => {
  it('README tem as seções que o padrão público pede', () => {
    for (const secao of ['## Como abrir', '## Privacidade', '## Como foi feito', '## Licença']) {
      expect(readme).toContain(secao)
    }
  })

  it('README não usa travessão e cita o número certo de exemplos', () => {
    expect(readme).not.toMatch(/[—–]/)
    expect(readme).toContain(`${EXAMPLES.length} circuitos de exemplo`)
  })

  it('README e Sobre trazem o mesmo aviso de marcas', () => {
    expect(readme).toContain(SOBRE.marcas)
  })

  it('Sobre, README e CITATION trazem o mesmo número de registro no INPI', () => {
    const numero = 'BR 51 2026 010253-7'
    // no Sobre o número não quebra de linha (visto na janela em 10/12/2026): espaços sem quebra entre as partes
    expect(SOBRE.registro).toBe(`Programa de computador registrado no INPI sob o nº ${numero.replace(/ /g, '\u00a0')}.`)
    expect(readme).toContain(`**${numero}**`)
    expect(citation).toContain(`value: "${numero}"`)
    expect(sobreFonte).toContain('{SOBRE.registro}')
  })

  it('a descrição das permissões da janela cita todos os comandos do programa', () => {
    const lista = /generate_handler!\[([^\]]+)\]/.exec(mainRs)![1].split(',').map(s => s.trim())
    expect(lista.length).toBeGreaterThan(0)
    for (const nome of lista) expect(capacidades.description).toContain(nome)
    expect(capacidades.description).toContain(`${lista.length} comandos`)
  })

  it('CSP também no programa: a mesma do HTML, com o IPC do Tauri liberado e os estilos do React intactos', () => {
    const csp = tauriConf.app.security.csp as Record<string, string>
    // as diretivas iguais às do <meta> que o build põe no HTML (src/build/csp.ts)
    for (const [diretiva, valor] of Object.entries({
      'default-src': "'none'", 'style-src': "'unsafe-inline'", 'img-src': 'data: blob:',
      'object-src': "'none'", 'base-uri': "'none'", 'form-action': "'none'",
    })) {
      expect(csp[diretiva]).toBe(valor)
      expect(cspTs).toContain(`${diretiva} ${valor}`)
    }
    // scripts só do próprio programa (o Tauri acrescenta os hashes dos que ele mesmo injeta) e rede só para o IPC
    expect(csp['script-src']).toBe("'self'")
    expect(csp['connect-src']).toBe('ipc: http://ipc.localhost')
    // com um hash no style-src, o navegador ignora o 'unsafe-inline' e o React perde os estilos: o Tauri não mexe nele
    expect(tauriConf.app.security.dangerousDisableAssetCspModification).toEqual(['style-src'])
  })

  it('permissões mínimas: a página só chama os comandos do programa, um por um, sem os plugins do núcleo', () => {
    const lista = /generate_handler!\[([^\]]+)\]/.exec(mainRs)![1].split(',').map(s => s.trim())
    const esperado = lista.map(nome => `allow-${nome.replace(/_/g, '-')}`).sort()
    expect([...capacidades.permissions].sort()).toEqual(esperado)
    expect(JSON.stringify(capacidades.permissions)).not.toMatch(/core:/)
    // o build.rs declara os mesmos comandos (sem isso, o Tauri não gera as permissões allow-*)
    const declarados = /const COMANDOS: \[&str; \d+\] = \[([^\]]+)\]/.exec(buildRs)![1].match(/"([a-z_]+)"/g)!
      .map(s => s.slice(1, -1)).sort()
    expect(declarados).toEqual([...lista].sort())
  })

  it('Sobre cita as bibliotecas Rust do programa do Windows (THIRD-PARTY-RUST.md)', () => {
    expect(SOBRE.terceiros).toContain('THIRD-PARTY-RUST.md')
  })

  it('Sobre declara privacidade, uso de IA e licença, sem travessão', () => {
    expect(SOBRE.privacidade).toMatch(/nada é enviado/i)
    expect(SOBRE.ia).toMatch(/inteligência artificial/i)
    expect(SOBRE.licenca).toMatch(/MIT/)
    expect(Object.values(SOBRE).join(' ')).not.toMatch(/[—–]/)
  })
})

describe('ícones próprios', () => {
  // Emoji depende da fonte do sistema (muda de computador para computador): a interface usa os
  // desenhos de src/ui/icons.tsx. Setas e sinais matemáticos do texto (→, ¬, ⊕, ×) continuam liberados.
  const telas = import.meta.glob(['../ui/**/*.tsx', '../ui/**/*.ts'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>
  const EMOJI = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{23E9}-\u{23FA}\u{21B6}\u{21B7}\u{24D8}]/u

  it('nenhum arquivo da interface usa emoji ou símbolo de fonte do sistema', () => {
    const com = Object.entries(telas)
      .filter(([, texto]) => EMOJI.test(texto))
      .map(([caminho, texto]) => `${caminho}: ${texto.match(EMOJI)?.[0]}`)
    expect(com).toEqual([])
  })
})

describe('GitHub Actions', () => {
  const workflows = import.meta.glob('../../.github/workflows/*.yml', {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>

  it('existem os workflows de testes, PC limpo, CodeQL, Scorecard e release', () => {
    const nomes = Object.keys(workflows).map((c) => c.split('/').pop())
    expect(nomes.sort()).toEqual(['assinar-release.yml', 'codeql.yml', 'pc-limpo.yml', 'scorecard.yml', 'testes.yml'])
  })

  it('toda action está fixada pelo hash do commit, com a versão no comentário', () => {
    const soltas = Object.entries(workflows).flatMap(([caminho, texto]) =>
      [...texto.matchAll(/uses:\s*(\S+)(.*)/g)]
        .filter(([, alvo, resto]) => !/@[0-9a-f]{40}$/.test(alvo) || !/#\s*v\d/.test(resto))
        .map(([linha]) => `${caminho}: ${linha}`),
    )
    expect(soltas).toEqual([])
  })

  it('nenhum workflow pede permissão de escrita no topo', () => {
    for (const texto of Object.values(workflows)) {
      expect(texto).toMatch(/^permissions:\s*(read-all|\n\s+contents: read)/m)
    }
  })
})

describe('nome do programa igual em todos os lugares', () => {
  it('Bancada Livre no pacote, na citação, na página, no README e no Sobre', () => {
    expect(pkg.name).toBe('bancada-livre')
    expect(citation).toMatch(/^title: "Bancada Livre/m)
    expect(indexHtml).toMatch(/<title>Bancada Livre<\/title>/)
    expect(readme).toMatch(/^<h1 align="center">Bancada Livre( <img [^>]*bandeira-brasil[^>]*>)?<\/h1>$/m)
    expect(SOBRE.nome).toBe('Bancada Livre')
  })

  it('a bandeira do Sobre vai embutida, sem pedir nada à rede', () => {
    expect(sobreFonte).toContain("from '../assets/bandeira-brasil.svg?raw'")
    expect(sobreFonte).toMatch(/alt="Brasil"/)
    expect(sobreFonte).not.toMatch(/https?:\/\//)
  })

  it('o nome antigo não sobrou nos textos públicos', () => {
    for (const texto of [readme, citation, changelog, notices, indexHtml, ...Object.values(SOBRE)]) {
      expect(texto).not.toMatch(/Simulador de Portas Lógicas/)
    }
  })
})

describe('ícone do programa (chip BL)', () => {
  it('existe o desenho-mestre em SVG, com as iniciais BL', () => {
    expect(iconeSvg).toMatch(/<svg[^>]*viewBox="0 0 64 64"/)
    expect(iconeSvg).toContain('>BL</text>')
  })

  it('o ícone da aba vai dentro do HTML (data:), sem arquivo separado', () => {
    const saida = comIcone('<title>Bancada Livre</title>', iconeSvg)
    expect(saida).toContain('<link rel="icon" type="image/svg+xml" href="data:image/svg+xml;charset=utf-8,%3Csvg')
    expect(indexHtml).not.toContain('rel="icon"')
  })

  it('a barra e o Sobre mostram a marca no lugar do raio', () => {
    for (const fonte of [topBarFonte, sobreFonte]) {
      expect(fonte).toContain('<Marca ')
      expect(fonte).not.toContain('name="raio"')
    }
  })

  it('o .ico do Windows tem os 7 tamanhos, de 16 a 256 px', () => {
    // ?raw lê como texto, mas os 6 bytes do cabeçalho do .ico são menores que 128 e chegam intactos
    const ico = Object.values(
      import.meta.glob('../../instalador/bancada-livre.ico', { query: '?raw', import: 'default', eager: true }),
    )[0] as string
    expect([0, 1, 2, 3, 4, 5].map((i) => ico.charCodeAt(i))).toEqual([0, 0, 1, 0, 7, 0])
  })
})

describe('executável e instalador (Windows)', () => {
  const instalador = import.meta.glob(['../../instalador/*.{iss,ps1,py,txt}'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>
  const arq = (nome: string) => instalador[`../../instalador/${nome}`] ?? ''

  it('a versão não fica escrita em lugar nenhum além do package.json e do Cargo.toml', () => {
    expect(arq('build.ps1')).toMatch(/Get-Content package\.json -Raw \| ConvertFrom-Json\)\.version/)
    expect(instalacaoRs).toContain('pub const VERSAO: &str = env!("CARGO_PKG_VERSION");')
    expect(tauriConf.version).toBe('../package.json')
    // escapa todo caractere especial de expressão regular, inclusive a barra invertida (CodeQL, incomplete escaping)
    const literal = pkg.version.replace(/[\\^$.*+?()[\]{}|]/g, '\\$&')
    expect(cargoToml).toMatch(new RegExp(`^version = "${literal}"$`, 'm'))
  })

  it('o programa se instala sozinho, sem empacotador (Inno Setup, NSIS, MSI ou PyInstaller)', () => {
    expect(arq('build.ps1')).not.toMatch(/ISCC|\.iss\b|pyinstaller|\.venv-build|makensis|wix/i)
    expect(tauriConf.bundle.active).toBe(false)
    expect(arq('testar-instalado.ps1')).toContain("-ArgumentList '--instalar'")
    expect(arq('testar-instalado.ps1')).toContain("-ArgumentList '--desinstalar', '--silencioso'")
  })

  it('toma o lugar da instalação feita pelo Inno Setup até a 2.1.0, na mesma pasta e na mesma chave', () => {
    expect(instalacaoRs).toContain(String.raw`Uninstall\{B3D1A6E0-5C2F-4A87-9E14-7F0C2B8D4E61}_is1`)
    expect(instalacaoRs).toContain('local.join("Programs").join("Bancada Livre")')
    expect(instalacaoRs).toMatch(/"unins000\.exe", "unins000\.dat"/)
  })

  it('mesma identidade na barra de tarefas na janela e nos atalhos, com o ícone do programa', () => {
    expect(sistemaRs).toContain('pub const APP_ID: &str = "BancadaLivre";')
    expect(instalacaoRs).toContain('crate::sistema::APP_ID')
    expect(tauriConf.bundle.icon).toEqual(['../instalador/bancada-livre.ico'])
  })

  it('o zip sem internet leva o HTML de alternativa e um LEIA-ME com os nomes certos (auditoria rodada 2)', () => {
    const build = arq('build.ps1')
    expect(build).toContain('Copy-Item dist\\index.html "$semInternet\\bancada-livre.html"')
    expect(build).toContain('LEIA-ME.txt')
    const nome = /pub const WEBVIEW2_COMPLETO: &str = "([^"]+)";/.exec(sistemaRs)?.[1] ?? '(sem nome)'
    for (const citado of ['BancadaLivre.exe', 'bancada-livre.html', nome]) expect(build).toContain(citado)
    expect(sistemaRs).toContain('bancada-livre.html')
  })

  it('nenhum exe solto no pacote: o programa vai num zip Instalar-, com licença, avisos e LEIA-ME (como na família)', () => {
    const build = arq('build.ps1')
    expect(build).toContain('$programa = "pacote\\Instalar-BancadaLivre-$versao.zip"')
    expect(build).toContain('Copy-Item LICENSE, THIRD-PARTY-NOTICES.md $instalar')
    expect(build).toContain('"$instalar\\LEIA-ME.txt"')
    expect(build).not.toMatch(/Copy-Item \$exe (?:\$programa|"pacote\\)/)
  })

  it('a limpeza do pacote\\ para antes se houver arquivo do Git lá dentro (notas da 2.1.2 apagadas em 10/12/2026)', () => {
    const build = arq('build.ps1')
    const trava = build.indexOf('git ls-files pacote')
    expect(trava).toBeGreaterThan(0)
    expect(trava).toBeLessThan(build.indexOf('Get-ChildItem pacote -ErrorAction SilentlyContinue'))
    expect(build).toMatch(/if \(\$rastreados\.Count\) \{ throw /)
  })

  it('o exe não leva os caminhos desta máquina (usuário e pasta do projeto, achado na 2.1.1-rc.1)', () => {
    const build = arq('build.ps1')
    expect(build).toContain('CARGO_ENCODED_RUSTFLAGS')
    for (const de of ['$env:USERPROFILE\\.cargo', '$raiz']) expect(build).toContain(`--remap-path-prefix=${de}=`)
  })

  it('escola sem internet: o zip leva o instalador do WebView2 que o programa procura ao lado dele', () => {
    const nome = /pub const WEBVIEW2_COMPLETO: &str = "([^"]+)";/.exec(sistemaRs)?.[1] ?? '(sem nome)'
    expect(arq('build.ps1')).toContain(nome)
    expect(sistemaRs).toContain('"Microsoft Corporation"')
  })

  it('o programa não tem rede: só abre a página de versões, que é a mesma do simulador', () => {
    expect(sistemaRs).toContain(`pub const PAGINA_VERSOES: &str = "${PAGINA_VERSOES}";`)
    expect(cargoToml).not.toMatch(/reqwest|ureq|hyper|winhttp|tauri-plugin-(http|updater|shell)/)
  })

  it('THIRD-PARTY-NOTICES cita o que vai no programa', () => {
    for (const nome of ['Tauri', 'WebView2']) expect(notices).toContain(nome)
    for (const nome of ['PyInstaller', 'Inno Setup']) expect(notices).not.toContain(nome)
  })
})

// M-02 (auditoria da 2.2.0-rc.1): a <meta> do HTML embutido no programa tinha connect-src 'none', que bloqueava a
// primeira chamada ao IPC (o Tauri tenta fetch e só depois postMessage). O programa ganha um build próprio, que libera
// só o canal local do IPC; o HTML avulso continua sem rede
describe('CSP do HTML avulso e do programa', () => {
  const html = '<html><head><meta charset="UTF-8"></head><body><script>void 0</script></body></html>'
  const instalador = import.meta.glob('../../instalador/build.ps1', { query: '?raw', import: 'default', eager: true }) as Record<string, string>

  it('o HTML avulso continua sem rede nenhuma', async () => {
    const { comCsp } = await import('../build/csp')
    expect(await comCsp(html)).toContain("connect-src 'none';")
  })

  it('o HTML do programa libera só o IPC do Tauri, o mesmo do tauri.conf.json', async () => {
    const { comCsp, CONEXAO_DO_PROGRAMA } = await import('../build/csp')
    expect(CONEXAO_DO_PROGRAMA).toBe(tauriConf.app.security.csp['connect-src'])
    const doPrograma = await comCsp(html, CONEXAO_DO_PROGRAMA)
    expect(doPrograma).toContain(`connect-src ${CONEXAO_DO_PROGRAMA};`)
    expect(doPrograma.replace(`connect-src ${CONEXAO_DO_PROGRAMA}`, "connect-src 'none'")).toBe(await comCsp(html))
  })

  it('o programa embute o build próprio, montado pelo build.ps1', () => {
    expect(tauriConf.build.frontendDist).toBe('../dist-programa')
    expect((pkg.scripts as Record<string, string>)['build:programa']).toBe('vite build --mode programa')
    expect(instalador['../../instalador/build.ps1']).toContain('npm run build:programa')
  })
})

describe('controles do CLOCK no próprio CLOCK', () => {
  const fontes = import.meta.glob(['../ui/TopBar.tsx', '../ui/ComponentView.tsx', '../ui/CamposDoComponente.tsx'], {
    query: '?raw',
    import: 'default',
    eager: true,
  }) as Record<string, string>
  const de = (nome: string) => fontes[`../ui/${nome}`]

  it('saíram da barra de cima', () => {
    expect(de('TopBar.tsx')).not.toContain("'clock.avancar'")
    expect(de('TopBar.tsx')).not.toContain("'clock.rodar'")
  })

  it('estão no componente na bancada e nas propriedades do CLOCK', () => {
    // CamposDoComponente: os campos do painel de propriedades e da janela de edição
    for (const nome of ['ComponentView.tsx', 'CamposDoComponente.tsx']) {
      expect(de(nome)).toContain("'clock.avancar'")
      expect(de(nome)).toContain("'clock.rodar'")
    }
  })
})

describe('barra superior agrupada por função', () => {
  const barra = Object.values(
    import.meta.glob('../ui/TopBar.tsx', { query: '?raw', import: 'default', eager: true }),
  )[0] as string

  it('tem os grupos Arquivo, Editar e Aula, com título', () => {
    for (const g of ['Arquivo', 'Editar', 'Aula']) {
      expect(barra).toContain(`<span className="grupo-titulo">${g}</span>`)
    }
  })

  it('a marca é texto, não botão, e o seletor de idioma sem uso saiu', () => {
    expect(barra).toMatch(/<span className="brand">/)
    expect(barra).not.toContain('title="Idioma"')
  })

  it('a tabela pode ser destacada pela barra', () => {
    expect(barra).toContain("'tabela.destacar'")
  })
})
