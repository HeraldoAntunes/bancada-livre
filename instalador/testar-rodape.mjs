// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Mede o rodapé no Edge sem janela, com os avisos de verdade do programa (a página recebe os sinais que o programa do Windows
// daria): nenhum aviso pode sair cortado nem criar barra de rolagem na página (F8-01 da auditoria da 2.2.1).
// Uso:  node instalador/testar-rodape.mjs <arquivo.html> [pasta das fotos]
import { Buffer } from 'node:buffer'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { setTimeout } from 'node:timers'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [html, fotos] = process.argv.slice(2)
if (!html) throw new Error('uso: node instalador/testar-rodape.mjs <arquivo.html> [pasta das fotos]')
const espera = (ms) => new Promise((r) => setTimeout(r, ms))
const perfil = mkdtempSync(join(tmpdir(), 'bancada-rodape-'))
const edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`, '--no-first-run', '--disable-extensions', 'about:blank'],
  { stdio: 'ignore', windowsHide: true })
let porta
for (let i = 0; i < 150 && !porta; i++) {
  await espera(150)
  const f = join(perfil, 'DevToolsActivePort')
  if (existsSync(f)) porta = readFileSync(f, 'utf8').split('\n')[0]
}
const alvo = (await (await fetch(`http://127.0.0.1:${porta}/json`)).json()).find((t) => t.type === 'page')
const ws = new WebSocket(alvo.webSocketDebuggerUrl)
await new Promise((r) => ws.addEventListener('open', r))
let n = 0
const pendentes = new Map()
ws.addEventListener('message', (e) => { const m = JSON.parse(e.data); if (m.id) { pendentes.get(m.id)?.(m); pendentes.delete(m.id) } })
const cdp = (method, params = {}) => new Promise((r) => { pendentes.set(++n, r); ws.send(JSON.stringify({ id: n, method, params })) })
const js = async (x) => (await cdp('Runtime.evaluate', { expression: x, returnByValue: true, awaitPromise: true })).result?.result?.value

const circuito = JSON.stringify({ version: 1, components: [{ id: 'l1', type: 'LED', x: 200, y: 100 }], wires: [], salvamento: { hora: 1798000000000, revisao: 5 } })
// o que cada caso faz o programa dizer: cópia presa ao abrir, gravação que falha, os dois, e tudo o que cabe de uma vez
const CASOS = {
  'sem aviso': { presa: false, falha: false, avisos: 0 },
  'cópia presa': { presa: true, falha: false, avisos: 1 },
  'salvamento falhou': { presa: false, falha: true, avisos: 1 },
  'os dois avisos': { presa: true, falha: true, avisos: 2 },
}
const JANELAS = []
for (const [l, a] of [[1366, 650], [1024, 650]]) for (const escala of [1, 1.25, 1.5]) JANELAS.push([l, a, escala])
await cdp('Page.enable')
let ruins = 0, feitos = 0, script
for (const tema of ['light', 'dark']) for (const [l, a, escala] of JANELAS) for (const [nome, c] of Object.entries(CASOS)) {
  if (script) await cdp('Page.removeScriptToEvaluateOnNewDocument', { identifier: script })
  script = (await cdp('Page.addScriptToEvaluateOnNewDocument', { source: `try { localStorage.clear() } catch {}
    window.__BANCADA_CIRCUITO__ = ${JSON.stringify(circuito)}; window.__BANCADA_CIRCUITO_HORA__ = 1798000000000; window.__BANCADA_RESERVAS__ = [];
    window.__BANCADA_COPIA_PRESA__ = ${c.presa};
    window.__TAURI__ = { core: { invoke: (x) => x === 'salvar_circuito' && ${c.falha} ? Promise.reject('ensaio') : Promise.resolve(null) }, event: { listen: () => Promise.resolve(() => {}) } }` })).result.identifier
  await cdp('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tema }] })
  await cdp('Emulation.setDeviceMetricsOverride', { width: Math.round(l / escala), height: Math.round(a / escala), deviceScaleFactor: escala, mobile: false })
  await cdp('Page.navigate', { url: pathToFileURL(resolve(html)).href })
  for (let i = 0; i < 200 && !(await js(`!!window.bancadaLivre && !!document.querySelector('.status')`)); i++) await espera(50)
  if (c.falha) await js(`window.bancadaLivre.executar('componente.adicionar', { tipo: 'LED', x: 300, y: 200 })`)
  for (let i = 0; i < 100 && (await js(`document.querySelectorAll('.status .warn').length`)) !== c.avisos; i++) await espera(100)
  await espera(150)
  const m = JSON.parse(await js(`(() => { const s = document.querySelector('.status'), r = s.getBoundingClientRect(), d = document.documentElement
    const cortados = [...s.children].filter((e) => { const b = e.getBoundingClientRect(); return b.width && (b.bottom > r.bottom + 0.5 || b.top < r.top - 0.5 || b.right > r.right + 0.5) }).length
    const bancada = document.querySelector('.bancada-svg').getBoundingClientRect()
    return JSON.stringify({ avisos: s.querySelectorAll('.warn').length, cortados, altura: Math.round(r.height), fora: Math.round(r.bottom - innerHeight),
      rolagem: [d.scrollHeight - d.clientHeight, d.scrollWidth - d.clientWidth], bancada: Math.round(bancada.height), topo: document.querySelector('.topbar').getBoundingClientRect().top }) })()`))
  const certo = m.avisos === c.avisos && !m.cortados && m.fora <= 0 && !m.rolagem[0] && !m.rolagem[1] && m.topo === 0 && m.bancada > 100 && (c.avisos || m.altura === 28)
  feitos++; if (!certo) ruins++
  console.log(certo ? 'certo ' : 'ERRADO', tema.padEnd(5), `${l} a ${escala * 100}%`.padEnd(12), nome.padEnd(18), JSON.stringify(m))
  if (fotos) writeFileSync(join(fotos, `rodape-${tema}-${l}-${escala * 100}-${nome.replace(/\W+/g, '-')}.png`), Buffer.from((await cdp('Page.captureScreenshot', { format: 'png' })).result.data, 'base64'))
}
await Promise.race([cdp('Browser.close'), espera(1500)])
await espera(500)
edge.kill()
try { rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }) } catch { /* o Edge ainda solta a pasta */ }
console.log(`${feitos - ruins} de ${feitos} certos`)
process.exit(ruins || !feitos ? 1 : 0)
