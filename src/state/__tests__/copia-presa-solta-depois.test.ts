// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Cópia presa por outro programa ao abrir, que só solta depois que o programa fechou. Na abertura seguinte ela chega à página
// como cópia comum, com revisão que pode ser maior que a do trabalho feito nesse meio tempo: o trabalho mais recente tem de
// abrir, e a cópia que ninguém viu fica em Versões guardadas, com aviso (achado nosso na 2.2.1-rc.6).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const KEY = 'simulador-portas:autosave'
const circuito = (id: string, revisao: number) => JSON.stringify({ version: 1,
  components: [{ id, type: 'LED', x: 0, y: 0 }], wires: [], salvamento: { hora: revisao, revisao } })
let local: Map<string, string>
let disco: { principal: string; outras: string[] }
let recusadas: string[]

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(1_000_000)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  local = new Map(); recusadas = []
})
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

/** Uma abertura do programa. `presa`: o que o Rust avisa que não conseguiu ler; o resto do disco chega à página. */
async function abrir(presa: 'nenhuma' | 'outra' | 'principal', semNavegador = false) {
  vi.resetModules()
  vi.stubGlobal('localStorage', semNavegador ? undefined : { getItem: (k: string) => local.get(k) ?? null,
    setItem: (k: string, v: string) => void local.set(k, v), removeItem: (k: string) => void local.delete(k),
    key: (i: number) => [...local.keys()][i] ?? null, get length() { return local.size } })
  const invoke = vi.fn(async (comando: string, args?: { texto: string; recusadas?: string[] }) => {
    if (presa === 'principal') throw new Error('O arquivo já está sendo usado por outro processo')
    if (comando === 'salvar_circuito') { recusadas.push(...(args!.recusadas ?? [])); disco.principal = args!.texto }
  })
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {}, __TAURI__: { core: { invoke } },
    __BANCADA_CIRCUITO__: presa === 'principal' ? '' : disco.principal, __BANCADA_PERGUNTAR_MIGRACAO__: false,
    __BANCADA_LUGAR__: 'aqui', __BANCADA_PRINCIPAL_PULADA__: presa === 'principal', __BANCADA_COPIA_PRESA__: presa !== 'nenhuma',
    __BANCADA_RESERVAS__: (presa === 'outra' ? [] : disco.outras).map(texto => ({ texto, hora: 1 })) })
  const modulo = await import('../store')
  const ids = () => modulo.useCircuit.getState().components.map(c => c.id)
  return { ...modulo, ids, editar: async () => {
    modulo.useCircuit.getState().addComponent('SWITCH', 100, 0)
    await vi.advanceTimersByTimeAsync(500)
  } }
}

it.each([['com', false], ['sem', true]])('gravação interrompida presa, %s o armazenamento do navegador: o trabalho mais recente abre', async (_n, semNavegador) => {
  disco = { principal: circuito('aberta', 2), outras: [circuito('nunca-vista', 5)] }
  const um = await abrir('outra', semNavegador)
  expect(um.ids()).toEqual(['aberta'])
  await um.editar()
  const dois = await abrir('nenhuma', semNavegador)
  expect(dois.ids()).toHaveLength(2)
  expect(dois.ids()).toContain('aberta')
  expect(dois.useCircuit.getState().avisoRecuperacao).toMatch(semNavegador ? /copias-preservadas/ : /Sobre, Versões guardadas/)
  expect(dois.useCircuit.getState().avisoRecuperacao.match(/\d\d\/\d\d\/\d{4}/g)).toHaveLength(2)      // a data das duas
  if (!semNavegador) expect(dois.versoesGuardadas().map(v => v.componentes)).toEqual([1])
  await dois.editar()
  expect(recusadas).toEqual([disco.outras[0]])       // o programa também a guarda, antes de tirá-la do lugar
  // já guardada e tirada do disco: não avisa de novo
  disco.outras = []
  const tres = await abrir('nenhuma', semNavegador)
  expect(tres.ids()).toHaveLength(3)
  expect(tres.useCircuit.getState().avisoRecuperacao).toBe('')
})

it('principal preso a sessão inteira: o trabalho, que só ficou no navegador, abre depois', async () => {
  disco = { principal: circuito('nunca-vista', 9), outras: [circuito('aberta', 2)] }
  const um = await abrir('principal')
  await um.editar()
  const dois = await abrir('nenhuma')
  expect(dois.ids()).toContain('aberta')
  expect(dois.versoesGuardadas()).toHaveLength(1)
  expect(dois.useCircuit.getState().avisoRecuperacao).toMatch(/Versões guardadas/)
})

it('presa em duas aberturas seguidas: continua reconhecida quando enfim solta', async () => {
  disco = { principal: circuito('aberta', 2), outras: [circuito('nunca-vista', 5)] }
  for (let i = 0; i < 2; i++) await (await abrir('outra')).editar()
  const tres = await abrir('nenhuma')
  expect(tres.ids()).toHaveLength(3)
  expect(tres.versoesGuardadas()).toHaveLength(1)
})

it('se a que estava presa é mais nova pela hora e pela revisão, o aviso diz isso', async () => {
  disco = { principal: circuito('aberta', 2), outras: [circuito('nunca-vista', 90).replace('"hora":90', '"hora":99000000')] }
  await (await abrir('outra')).editar()
  expect((await abrir('nenhuma')).useCircuit.getState().avisoRecuperacao).toMatch(/mais nova que a que abriu/)
})

it('cópia do navegador, sem linhagem, que perde pelos números: o programa a guarda antes de gravar', async () => {
  disco = { principal: circuito('aberta', 5), outras: [] }
  local.set(KEY, circuito('da-janela', 4))
  const um = await abrir('nenhuma')
  expect(um.ids()).toEqual(['aberta'])
  await um.editar()
  expect(recusadas.map(t => JSON.parse(t).components[0].id)).toEqual(['da-janela'])
})

it('sem nada mudado enquanto ela estava presa, a mais nova abre, como antes', async () => {
  disco = { principal: circuito('aberta', 2), outras: [circuito('nunca-vista', 5)] }
  await abrir('outra')
  await vi.advanceTimersByTimeAsync(10_000)
  const dois = await abrir('nenhuma')
  expect(dois.ids()).toEqual(['nunca-vista'])
  expect(dois.useCircuit.getState().avisoRecuperacao).toBe('')
})

it('a cópia que solta e é antepassada da aberta não dá alarme', async () => {
  const com = (texto: string, linhagem: unknown) => JSON.stringify({ ...JSON.parse(texto), linhagem })
  disco = { principal: com(circuito('aberta', 5), { id: 's1', n: 3, veio: [['s0', 9]] }), outras: [com(circuito('velha', 4), { id: 's1', n: 2, veio: [] })] }
  await (await abrir('outra')).editar()
  const dois = await abrir('nenhuma')
  expect(dois.ids()).toHaveLength(2)
  expect(dois.useCircuit.getState().avisoRecuperacao).toBe('')
  expect(dois.versoesGuardadas()).toEqual([])
  expect(local.get(KEY)).toContain('aberta')
})
