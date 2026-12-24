// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Auditoria da 2.2.1-rc.2: três testes para incorporar (src/__tests__). Os três falham na rc.2.
import { beforeEach, expect, it } from 'vitest'
import { chaveDaTabela } from '../engine/truthTable'
import type { CircuitComponent, Wire } from '../engine/types'
import { useCircuit } from '../state/store'

const st = () => useCircuit.getState()
const peca = (id: string) => st().components.find((c) => c.id === id)!
beforeEach(() => { useCircuit.setState({ clockMs: 0 }); st().setClockRunning(false) })

it('F1-15: a batida do CLOCK não desfaz o pedido da tabela de 6 a 8 entradas', () => {
  const com = (state: 0 | 1): CircuitComponent[] => [{ id: 'k', type: 'CLOCK', x: 0, y: 0, freq: 1, state }]
  expect(chaveDaTabela(com(1), [], true)).toBe(chaveDaTabela(com(0), [], true))
  expect(chaveDaTabela(com(1), [])).not.toBe(chaveDaTabela(com(0), []))      // a tabela em si continua acompanhando
})

it('F2-01: mudar a frequência do contador parado não muda a contagem nem bate o flip-flop', () => {
  const wires: Wire[] = [
    { id: 'w1', from: { comp: 'um', pin: 'out' }, to: { comp: 'f', pin: 't' } },
    { id: 'w2', from: { comp: 'c', pin: 'q0' }, to: { comp: 'f', pin: 'clk' } },
  ]
  st().loadCircuit([{ id: 'um', type: 'LEVEL_HIGH', x: 0, y: 0 }, { id: 'c', type: 'COUNTER', x: 0, y: 90, bits: 4, freq: 1, contagem: 0 },
    { id: 'f', type: 'FF_T', x: 200, y: 0 }], wires)
  st().tickClocks(3000)
  st().applyInputs(new Map([['c:q0', 0], ['c:q1', 1], ['c:q2', 0], ['c:q3', 1]]))
  const q = peca('f').q
  for (const hz of [2, 5]) {
    st().setClockFreq('c', hz)
    expect([peca('c').contagem, peca('f').q]).toEqual([10, q])
  }
})

it('F2-02: Avançar meio período troca o nível do CLOCK também logo depois de mudar a frequência', () => {
  st().loadCircuit([{ id: 'k', type: 'CLOCK', x: 0, y: 0, freq: 1, state: 0 }], [])
  for (const hz of [2, 5, 10, 0.5, 1]) {
    st().setClockFreq('k', hz)
    const antes = peca('k').state
    st().stepClock()
    expect(peca('k').state, `${hz} Hz`).not.toBe(antes)
  }
})
