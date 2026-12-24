// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Dias de uso seguidos, do disco até a página: o HTML montado, no Edge sem janela, ligado ao salvamento.rs de verdade pela ponte
// (src-tauri/examples/ponte.rs). Nenhuma das duas partes é imitada; só a janela do Tauri não existe aqui.
// Dia 1: uma cópia está presa por outro programa, a pessoa abre assim mesmo, muda algo e fecha. Dias 2 a 4: abre, muda e fecha.
// Cobra-se: o trabalho nunca perde sozinho, a cópia presa nunca some do disco, e há aviso ou pergunta quando ela aparece.
// Uso: node testar-dias-de-uso.mjs <BancadaLivre.html> <ponte.exe> [parte do nome do caso]
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { createInterface } from 'node:readline'
import { setTimeout } from 'node:timers'
import { pathToFileURL } from 'node:url'

const [html, ponteExe, filtro = ''] = process.argv.slice(2), url = pathToFileURL(path.resolve(html)).href
const raiz = mkdtempSync(path.join(tmpdir(), 'bl-dias-')), espera = (ms) => new Promise((r) => setTimeout(r, ms))
spawn(['C:/Program Files (x86)', 'C:/Program Files'].map((p) => p + '/Microsoft/Edge/Application/msedge.exe').find(existsSync),
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${raiz}/edge`, '--no-first-run', '--disable-background-networking', '--disable-sync', '--disable-extensions', 'about:blank'], { stdio: 'ignore', windowsHide: true })
let porta
for (let i = 0; i < 200 && !porta; i++) { await espera(100); const f = `${raiz}/edge/DevToolsActivePort`; if (existsSync(f)) porta = readFileSync(f, 'utf8').split('\n')[0] }
const alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find((t) => t.type === 'page')
const ws = new WebSocket(alvo.webSocketDebuggerUrl)
await new Promise((r) => (ws.onopen = r))
let n = 0, aoChamar = () => {}
const pendentes = new Map()
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id) { pendentes.get(m.id)?.(m); pendentes.delete(m.id) } else if (m.method === 'Runtime.bindingCalled') aoChamar(JSON.parse(m.params.payload)) }
const manda = (method, params = {}) => new Promise((r) => { const id = ++n; pendentes.set(id, r); ws.send(JSON.stringify({ id, method, params })) })
const js = async (expression) => { const r = (await manda('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })).result; if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text); return r.result.value }
await manda('Page.enable'); await manda('Runtime.enable'); await manda('Runtime.addBinding', { name: 'ponteChamar' })

/** Uma abertura do programa: um processo da ponte, com as travas pedidas, até fechar. */
function abrirPonte(pasta) {
  const p = spawn(ponteExe, [pasta], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true }), fila = []
  createInterface({ input: p.stdout }).on('line', (l) => fila.shift()(JSON.parse(l)))
  return { chamar: (o) => new Promise((r) => { fila.push(r); p.stdin.write(JSON.stringify(o) + '\n') }), fechar: () => new Promise((r) => { p.on('exit', r); p.stdin.end() }) }
}
const TAURI = `window.__resp = new Map(); window.__TAURI__ = { core: { invoke: (comando, args) => new Promise((ok, erro) => {
  const id = window.__resp.size + 1; window.__resp.set(id, { ok, erro }); window.ponteChamar(JSON.stringify({ id, comando, args })) }) } };`
async function dia(pasta, { presa, solta, limparJanela, vezes, marca }) {
  const ponte = abrirPonte(pasta)
  // quem segura o arquivo é outro processo: fechar o programa não solta
  const outro = presa ? abrirPonte(pasta) : null
  if (presa) { const r = await outro.chamar({ comando: 'prender', arquivo: presa }); if (r.erro) throw new Error('não prendeu: ' + r.erro) }
  const { ok: { inicio } } = await ponte.chamar({ comando: 'abrir' })
  aoChamar = async ({ id, comando, args }) => { const r = await ponte.chamar({ comando, args }); await js(`(() => { const p = window.__resp.get(${id}); ${r.erro ? `p.erro(new Error(${JSON.stringify(r.erro)}))` : `p.ok(${JSON.stringify(r.ok)})`} })()`).catch(() => {}) }
  const s = await manda('Page.addScriptToEvaluateOnNewDocument', { source: `if (location.protocol === 'file:') { ${limparJanela ? 'localStorage.clear();' : ''} ${TAURI} ${inicio} }` })
  await manda('Page.navigate', { url })
  for (let i = 0; i < 200; i++) { if (await js('!!window.bancadaLivre && !!document.querySelector(".topbar")').catch(() => false)) break; await espera(25) }
  await manda('Page.removeScriptToEvaluateOnNewDocument', { identifier: s.result.identifier })
  const pecas = () => js(`bancadaLivre.executar('circuito.ler').resultado.componentes.map((c) => c.rotulo ?? c.label ?? c.id)`)
  const aviso = await js(`[...document.querySelectorAll('.status .warn')].map((e) => e.innerText.trim()).join(' | ')`)
  const pergunta = await js(`bancadaLivre.executar('recuperacao.listar').resultado?.length ?? 0`)
  if (pergunta) await js(`bancadaLivre.executar('recuperacao.escolher', { indice: 0 })`)
  const abriu = await pecas()
  for (let k = 1; k <= vezes; k++) {
    if (solta === 'durante' && k === 2) await outro.chamar({ comando: 'soltar' })
    await js(`(() => { const c = bancadaLivre.executar('componente.adicionar', { tipo: 'LED' }).resultado; bancadaLivre.executar('componente.rotulo', { id: c.id, texto: '${marca}${k}' }) })()`)
    await js('window.__bancadaAoFechar()')
  }
  await manda('Page.navigate', { url: 'about:blank' })
  await ponte.fechar()
  await outro?.fechar()
  return { abriu, aviso, pergunta }
}
const noDisco = (pasta) => [pasta, path.join(pasta, 'copias-preservadas')].flatMap((d) => existsSync(d) ? readdirSync(d, { withFileTypes: true }).filter((e) => e.isFile()).map((e) => readFileSync(path.join(d, e.name), 'utf8')) : [])

const P = 'circuito.json', A = 'circuito-anterior.json', T = 'circuito.json.9-9.tmp', R = 'circuito-anterior.json.9-9.tmp'
const FORMATOS = {
  'até a rc.6': (id, r) => JSON.stringify({ version: 1, components: [{ id, type: 'LED', x: 0, y: 0, label: id }], wires: [], salvamento: { hora: 1766400000000 + r, revisao: r } }),
  'com linhagem': (id, r) => JSON.stringify({ version: 1, components: [{ id, type: 'LED', x: 0, y: 0, label: id }], wires: [], salvamento: { hora: 1766400000000 + r, revisao: r }, linhagem: { id: 'l' + id, n: r, veio: [] } }),
  antigo: (id) => JSON.stringify({ version: 1, components: [{ id, type: 'LED', x: 0, y: 0, label: id }], wires: [] }),
}
const casos = []
for (const [formato, circ] of Object.entries(FORMATOS)) for (const presa of [P, A, T, R]) {
  const ao_lado = presa === P ? [['sozinha', {}], ['anterior boa', { [A]: circ('aberta', 2) }], ['anterior cortada', { [A]: '{"cor' }]]
    : [['sem principal', {}], ['principal bom', { [P]: circ('aberta', 2) }], ['principal cortado', { [P]: '{"cor' }]]
  for (const [nome, outros] of ao_lado) for (const solta of ['depois', 'durante', 'nunca']) for (const janela of [true, false]) for (const revisao of formato === 'antigo' ? [9] : [9, 1]) {
    // as que soltam durante a sessão, ou nunca, só com a janela limpa: o disco é a única fonte
    if ((janela || revisao === 1) && solta !== 'depois') continue
    casos.push({ nome: `${presa} presa, ${nome}, formato ${formato}, revisão ${revisao}, solta ${solta}, ${janela ? 'com' : 'sem'} a cópia da janela`, disco: { ...outros, [presa]: circ('original', revisao) }, presa, solta, janela,
      // sem linhagem, revisão e hora menores que as da cópia aberta: é da mesma linha e ficou para trás; é guardada, sem aviso
      maisVelha: formato === 'até a rc.6' && revisao === 1 && Object.values(outros).some((t) => t.includes('aberta')) })
  }
}
let falhas = 0, feitos = 0, k = 0
for (const c of casos.filter((c) => c.nome.includes(filtro))) {
  const pasta = path.join(raiz, 'caso' + ++k), ruins = []
  mkdirSync(pasta)
  for (const [f, t] of Object.entries(c.disco)) writeFileSync(path.join(pasta, f), t)
  const original = c.disco[c.presa]
  try {
    const guardada = (quando) => { if (!noDisco(pasta).includes(original)) ruins.push(`${quando}: a cópia que estava presa sumiu do disco`) }
    const d1 = await dia(pasta, { presa: c.presa, solta: c.solta, limparJanela: true, vezes: 3, marca: 'HOJE' })
    if (!/ficou guardada|continua guardada/.test(d1.aviso) && !d1.pergunta) ruins.push(`dia 1 sem aviso: "${d1.aviso}"`)
    guardada('fim do dia 1')
    let disseram = false
    for (let i = 2; i <= 4; i++) {
      const d = await dia(pasta, { presa: c.solta === 'nunca' ? c.presa : undefined, limparJanela: !c.janela, vezes: 1, marca: 'DIA' + i + '-' })
      disseram ||= d.aviso !== '' || d.pergunta > 0
      if (!d.pergunta && !d.abriu.includes('HOJE1')) ruins.push(`dia ${i}: abriu ${JSON.stringify(d.abriu)}, sem o trabalho do dia 1`)
      if (d.pergunta && i > 2 && c.solta !== 'nunca') ruins.push(`dia ${i}: perguntou de novo`)
      if (i === 2 && d.pergunta) ruins.push(`dia 2: perguntou (${d.pergunta} versões), e devia abrir o trabalho de ontem com aviso`)
      guardada(`fim do dia ${i}`)
    }
    if (c.solta !== 'durante' && !c.maisVelha && !disseram) ruins.push('a cópia apareceu, e ninguém avisou nem perguntou')
  } catch (e) { ruins.push('o ensaio parou: ' + e.message.split('\n')[0]) }
  feitos++
  if (ruins.length) { falhas++; console.log('FALHOU ', c.nome, '\n   ', ruins.slice(0, 3).join('\n    ')) }
  rmSync(pasta, { recursive: true, force: true })
}
console.log(`dias de uso, do disco até a página: ${feitos} casos, ${feitos - falhas} certos, ${falhas} com falha`)
await Promise.race([manda('Browser.close'), espera(1500)]); await espera(300)
try { rmSync(raiz, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 }) } catch { /* o Edge ainda solta os arquivos */ }
process.exit(falhas ? 1 : 0)
