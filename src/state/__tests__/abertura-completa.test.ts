// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// A página de verdade (store.ts) em todas as combinações dos cinco lugares (F7-01 a F7-03): abre, responde à pergunta quando há,
// muda algo, grava, e confere onde foi parar cada cópia. linhagem.test.ts cobra a repartição; aqui se cobra que o store a cumpra.
// A suíte comum roda uma em cada PASSO; com BANCADA_TABELA_INTEIRA=1, todas.
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest'

const KEY = 'simulador-portas:autosave', PASSO = 23
const inteira = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.BANCADA_TABELA_INTEIRA
const circ = (id: string, revisao?: number, linhagem?: unknown) => JSON.stringify({ version: 1, components: [{ id, type: 'LED', x: 0, y: 0 }], wires: [],
  ...(revisao === undefined ? {} : { salvamento: { hora: revisao * 1000, revisao } }), ...(linhagem ? { linhagem } : {}) })
const TEXTOS = {
  ausente: '',
  cortada: '{"version":1,"comp',
  ultima: circ('ultima', 5, { id: 's1', n: 3, veio: [['s0', 2]] }),
  anterior: circ('anterior', 4, { id: 's1', n: 2, veio: [['s0', 2]] }),
  outra: circ('outra', 9, { id: 'z1', n: 7, veio: [] }),
  semLinha: circ('semLinha', 8),
  antiga: circ('antiga'),
} as const
type Estado = keyof typeof TEXTOS
const ESTADOS = Object.keys(TEXTOS) as Estado[]
const HORAS = new Map<number, Estado>([[5000, 'ultima'], [4000, 'anterior'], [9000, 'outra'], [8000, 'semLinha']])

beforeAll(() => { vi.useFakeTimers(); vi.setSystemTime(1_000_000); vi.spyOn(console, 'warn').mockImplementation(() => {}) })
afterEach(() => vi.clearAllTimers())
afterAll(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

async function caso(e: { P: Estado; A: Estado; T: Estado; R: Estado; J: Estado }, presa: boolean, resposta: number, calado: boolean) {
  const local = new Map(e.J === 'ausente' ? [] : [[KEY, TEXTOS[e.J]]]), entregues: string[] = []
  vi.resetModules()
  vi.stubGlobal('localStorage', { getItem: (k: string) => local.get(k) ?? null, setItem: (k: string, v: string) => void local.set(k, v),
    removeItem: (k: string) => void local.delete(k), key: (i: number) => [...local.keys()][i] ?? null, get length() { return local.size } })
  const ultimoTexto = () => invoke.mock.calls.slice(-1)[0]?.[1].texto ?? ''
  const invoke = vi.fn(async (c: string, a: { texto?: string; recusadas?: string[]; copias?: { original: string }[] }) => {
    entregues.push(...(a.recusadas ?? []), ...(a.copias ?? []).map((x) => x.original))
    return c === 'migrar_circuitos' ? { ok: true } : undefined
  })
  // o Rust só entrega à página as que abrem como JSON inteiro
  const legivel = (x: Estado) => (x === 'cortada' ? '' : TEXTOS[x])
  const nativas = [e.P, e.A, e.T, e.R].map(legivel)
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {}, __TAURI__: { core: { invoke } }, __BANCADA_CIRCUITO__: nativas[0],
    __BANCADA_RESERVAS__: nativas.slice(1).filter(Boolean).map((texto) => ({ texto, hora: 1 })), __BANCADA_PERGUNTAR_MIGRACAO__: !calado,
    __BANCADA_LUGAR__: 'aqui', __BANCADA_PRINCIPAL_PULADA__: e.P === 'cortada',
    __BANCADA_COPIA_CORTADA__: [e.A, e.T, e.R].includes('cortada'), __BANCADA_COPIA_PRESA__: presa })
  const { useCircuit, versoesGuardadas } = await import('../store')
  const s = () => useCircuit.getState(), ruins: string[] = []
  const havia = [...new Set([...nativas, e.J === 'ausente' ? '' : TEXTOS[e.J]].filter(Boolean))]
  const id = (t: string) => (JSON.parse(t) as { components: { id: string }[] }).components[0].id
  const pergunta = s().recuperacao, aviso = s().avisoRecuperacao
  if (presa && !/pres[ao] por outro programa|começou vazia/.test(aviso)) ruins.push(`presa sem aviso (${pergunta ? 'na pergunta' : 'ao abrir'}): ${aviso}`)
  // a página não diz o id na pergunta: aqui, cada estado tem a sua hora
  const naPergunta: string[] = (pergunta ?? []).map((c) => HORAS.get(c.hora) ?? 'antiga')
  if (!pergunta && !s().components.length && Object.values(e).includes('cortada') && !/começou vazia/.test(aviso)) ruins.push(`só cópia cortada, e abriu vazia sem aviso: ${aviso}`)
  if (pergunta) {
    if (entregues.length || (local.get(KEY) ?? '') !== TEXTOS[e.J]) ruins.push('mexeu em algo antes da resposta')
    s().escolherRecuperacao(resposta % pergunta.length)
  }
  const aberta = s().components[0]?.id
  s().addComponent('SWITCH', 100, 0)
  await vi.advanceTimersByTimeAsync(900)
  if (s().falhaSalvamento) ruins.push('o salvamento falhou')
  const naLista = (JSON.parse(local.get('simulador-portas:copias-recuperadas') ?? '[]') as string[]).concat(JSON.parse(local.get('simulador-portas:autosave-recusados') ?? '[]') as string[])
  for (const t of havia) {
    const quem = t === TEXTOS.cortada ? 'cortada' : id(t)
    if (quem === aberta || naLista.includes(t) || entregues.includes(t)) continue
    // sair sem ser guardada, só a antepassada provada de uma que ficou; e o Rust ainda confere a prova das que estão no disco
    if (quem === 'anterior' && (aberta === 'ultima' || naLista.includes(TEXTOS.ultima) || entregues.includes(TEXTOS.ultima))) continue
    ruins.push(`${quem} não abriu, não foi guardada e não tem prova`)
  }
  // a da janela que não abre e não é antepassada provada: a pessoa a vê na pergunta, ou no aviso e em Versões guardadas
  const J = e.J === 'ausente' || e.J === 'cortada' ? undefined : id(TEXTOS[e.J])
  const temProva = J === 'anterior' && [e.P, e.A, e.T, e.R].includes('ultima')
  if (J && J !== aberta && !temProva) {
    if (pergunta && !naPergunta.includes(J)) ruins.push(`a da janela (${J}) não entrou na pergunta: ${naPergunta.join()}`)
    if (!pergunta && !/outra/.test(aviso)) ruins.push(`a da janela (${J}) ficou de fora, e ninguém disse: ${aviso}`)
    if (!naLista.includes(TEXTOS[e.J]) && !versoesGuardadas().some((v) => v.hora === (JSON.parse(TEXTOS[e.J]) as { salvamento?: { hora: number } }).salvamento?.hora)) {
      ruins.push(`a da janela (${J}) não está em Versões guardadas`)
    }
  }
  // mais três ciclos de abrir e gravar, com o que o programa deixaria no disco
  let ids = s().components.map((c) => c.id), principal = ultimoTexto(), anterior = ''
  const tamanho = naLista.length
  for (let volta = 1; volta <= 3; volta++) {
    vi.clearAllTimers(); vi.resetModules(); entregues.length = 0
    Object.assign(window, { __BANCADA_CIRCUITO__: principal, __BANCADA_RESERVAS__: anterior ? [{ texto: anterior, hora: 1 }] : [], __BANCADA_PERGUNTAR_MIGRACAO__: false,
      __BANCADA_PRINCIPAL_PULADA__: false, __BANCADA_COPIA_CORTADA__: false, __BANCADA_COPIA_PRESA__: false })
    const { useCircuit: de } = await import('../store')
    const agora = de.getState().components.map((c) => c.id)
    if (de.getState().recuperacao || JSON.stringify(agora) !== JSON.stringify(ids)) ruins.push(`volta ${volta}: não abriu o trabalho (${de.getState().recuperacao ? 'perguntou' : agora.join()})`)
    if (de.getState().avisoRecuperacao) ruins.push(`volta ${volta}: aviso à toa: ${de.getState().avisoRecuperacao}`)
    de.getState().addComponent('LED', volta * 10, 0)
    await vi.advanceTimersByTimeAsync(900)
    if (de.getState().falhaSalvamento) ruins.push(`volta ${volta}: o salvamento falhou`)
    ids = de.getState().components.map((c) => c.id); anterior = principal; principal = ultimoTexto()
    if ((JSON.parse(local.get('simulador-portas:copias-recuperadas') ?? '[]') as string[]).length + (JSON.parse(local.get('simulador-portas:autosave-recusados') ?? '[]') as string[]).length < tamanho) ruins.push(`volta ${volta}: saiu algo de Versões guardadas`)
  }
  return ruins
}

it('nenhuma cópia fica sem destino, em nenhum lugar', async () => {
  let n = 0, feitos = 0
  const falhas: string[] = []
  for (const P of ESTADOS) for (const A of ESTADOS) for (const T of ESTADOS) for (const R of ESTADOS) for (const J of ESTADOS) {
    if (++n % PASSO && !inteira) continue
    feitos++
    const e = { P, A, T, R, J }, presa = feitos % 2 === 0, calado = P === 'antiga' && feitos % 3 > 0
    for (const r of await caso(e, presa, feitos, calado)) if (falhas.length < 8) falhas.push(`${JSON.stringify(e)}${presa ? ' e uma presa' : ''}: ${r}`)
  }
  expect(falhas).toEqual([])
  expect(feitos).toBeGreaterThanOrEqual(Math.floor(n / PASSO))
}, 1_800_000)
