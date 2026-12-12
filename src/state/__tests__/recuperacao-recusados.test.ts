// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Auditoria de 05/11/2026 (item 3 da 2.1.4): cópia recusada não pode se perder quando a abertura vai direto para a
// pergunta de recuperação, cópias recusadas em aberturas diferentes não podem se sobrescrever, e o pagehide tenta gravar
// também depois de uma falha (com a nova tentativa ainda marcada).
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const AUTOSAVE = 'simulador-portas:autosave'
const envelope = (tipos: string[], revisao: number) => JSON.stringify({ version: 1,
  components: tipos.map((type, i) => ({ id: `c${i + 1}`, type, x: i * 40, y: 0 })), wires: [], salvamento: { revisao, hora: 5 } })
let dados: Map<string, string>
let falharGravacao = false
const armazenamento = {
  getItem: (k: string) => dados.get(k) ?? null,
  setItem: (k: string, v: string) => {
    if (falharGravacao && k === AUTOSAVE) throw new Error('QuotaExceededError')
    dados.set(k, String(v))
  },
  removeItem: (k: string) => void dados.delete(k),
  key: (i: number) => [...dados.keys()][i] ?? null,
  get length() { return dados.size },
  clear: () => dados.clear(),
}
let ouvintes: Map<string, () => void>

beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(10000)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  dados = new Map()
  falharGravacao = false
  ouvintes = new Map()
  vi.stubGlobal('localStorage', armazenamento)
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: (nome: string, f: () => void) => ouvintes.set(nome, f) })
})
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks()
})

async function abrir() {
  vi.resetModules()
  return import('../store')
}

it('com a pergunta de recuperação aberta, a cópia recusada também fica guardada', async () => {
  dados.set(AUTOSAVE, envelope(['LED'], 3))
  dados.set('simulador-portas:autosave-aba:x', envelope(['LED', 'SWITCH'], 3))
  dados.set('simulador-portas:autosave-aba:y', '{quebrado')
  const { useCircuit, AUTOSAVE_RECUSADOS_KEY } = await abrir()
  expect(useCircuit.getState().recuperacao).toHaveLength(2)
  expect(JSON.parse(dados.get(AUTOSAVE_RECUSADOS_KEY)!)).toEqual(['{quebrado'])
})

it('cópias recusadas em aberturas diferentes ficam todas na lista', async () => {
  dados.set(AUTOSAVE, '{primeira')
  await abrir()
  dados.set(AUTOSAVE, '{segunda')
  const { AUTOSAVE_RECUSADOS_KEY } = await abrir()
  expect(JSON.parse(dados.get(AUTOSAVE_RECUSADOS_KEY)!)).toEqual(['{primeira', '{segunda'])
})

it('o pagehide grava também depois de uma falha, sem esperar a nova tentativa', async () => {
  dados.set(AUTOSAVE, envelope(['LED'], 3))
  const { useCircuit } = await abrir()
  falharGravacao = true
  useCircuit.getState().addComponent('SWITCH', 100, 0)
  await vi.advanceTimersByTimeAsync(401)
  expect(useCircuit.getState().falhaSalvamento).not.toBe('')
  falharGravacao = false
  ouvintes.get('pagehide')!()
  await vi.advanceTimersByTimeAsync(0)
  expect(JSON.parse(dados.get(AUTOSAVE)!).components).toHaveLength(2)
})
