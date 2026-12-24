// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// O tempo só anda para a frente: o nível de cada CLOCK e a contagem de cada COUNTER saem do valor de agora mais o que passou,
// nunca de uma conta desde o começo. Mudar a frequência, desfazer ou abrir um arquivo não muda o que já aconteceu.
import fc from 'fast-check'
import { beforeEach, describe, expect, it } from 'vitest'
import type { CircuitComponent, Wire } from '../../engine/types'
import { useCircuit } from '../store'

const st = () => useCircuit.getState()
const p = (id: string) => st().components.find((c) => c.id === id)!
const peca = (id: string, type: CircuitComponent['type'], o: Partial<CircuitComponent> = {}): CircuitComponent => ({ id, type, x: 0, y: 0, ...o })
const fio = (id: string, a: string, b: string, c: string, d: string): Wire => ({ id, from: { comp: a, pin: b }, to: { comp: c, pin: d } })
const memoria = () => JSON.stringify(st().components.map((c) => [c.id, c.state, c.contagem, c.q, c.estadoCi]))
beforeEach(() => {
  useCircuit.setState({ components: [], wires: [], past: [], future: [], clockMs: 0, oscilando: false })
})

/** CLOCK e COUNTER, cada um com um flip-flop T, para ver qualquer borda a mais. */
const montar = (fk: number, fc2: number) => st().loadCircuit(
  [peca('um', 'LEVEL_HIGH'), peca('k', 'CLOCK', { freq: fk, state: 0 }), peca('c', 'COUNTER', { freq: fc2, bits: 4, contagem: 0 }), peca('a', 'FF_T'), peca('b', 'FF_T')],
  [fio('w1', 'um', 'out', 'a', 't'), fio('w2', 'k', 'out', 'a', 'clk'), fio('w3', 'um', 'out', 'b', 't'), fio('w4', 'c', 'q0', 'b', 'clk')])
const hz = fc.oneof(fc.constantFrom(0.5, 1, 2, 5, 10), fc.double({ min: 0.5, max: 10, noNaN: true }))
const espera = fc.double({ min: 0, max: 900, noNaN: true })

describe('o tempo não volta', () => {
  it('mudar a frequência, em qualquer momento, não muda nível, contagem nem memória', () => {
    fc.assert(fc.property(hz, hz, fc.array(fc.tuple(espera, fc.constantFrom('k', 'c'), hz), { maxLength: 12 }), (a, b, passos) => {
      montar(a, b)
      for (const [ms, id, f] of passos) {
        st().tickClocks(ms)
        const antes = memoria()
        st().setClockFreq(id, f)
        expect(memoria()).toBe(antes)
      }
    }), { numRuns: 300 })
  })

  it('Avançar troca o nível do CLOCK sozinho uma vez, e soma 1 ao contador sozinho, em qualquer frequência e momento', () => {
    fc.assert(fc.property(hz, hz, espera, fc.integer({ min: 1, max: 40 }), (f1, f2, ms, n) => {
      for (const tipo of ['CLOCK', 'COUNTER'] as const) {
        st().loadCircuit([peca('x', tipo, { freq: f1, ...(tipo === 'COUNTER' ? { bits: 4, contagem: 0 } : { state: 0 }) })], [])
        st().tickClocks(ms)
        st().setClockFreq('x', f2)
        for (let i = 0; i < n; i++) {
          const antes = p('x')
          st().stepClock()
          if (tipo === 'CLOCK') expect(p('x').state).toBe(1 - (antes.state ?? 0))
          else expect(p('x').contagem).toBe(((antes.contagem ?? 0) + 1) % 16)
        }
      }
    }), { numRuns: 200 })
  })

  it('o relógio rodando dá o número certo de trocas, em pedaços de qualquer tamanho', () => {
    fc.assert(fc.property(hz, fc.array(espera, { minLength: 1, maxLength: 30 }), (f, pedacos) => {
      useCircuit.setState({ clockMs: 0 })
      st().loadCircuit([peca('x', 'COUNTER', { freq: f, bits: 4, contagem: 0 })], [])
      pedacos.forEach((ms) => st().tickClocks(ms))
      const periodos = (pedacos.reduce((a, b) => a + b, 0) / 1000) * f
      // em cima da troca, o arredondamento pode cair de um lado ou do outro
      if (Math.abs(periodos - Math.round(periodos)) > 1e-3) expect(p('x').contagem).toBe(Math.floor(periodos) % 16)
    }), { numRuns: 200 })
  })

  it('abrir um arquivo com o CLOCK em 1 e a contagem em 9 continua daí, sem borda a mais', () => {
    st().tickClocks(200)
    st().loadCircuit([peca('um', 'LEVEL_HIGH'), peca('k', 'CLOCK', { freq: 1, state: 1 }), peca('c', 'COUNTER', { freq: 1, bits: 4, contagem: 9 }), peca('a', 'FF_T', { q: 0, clkVisto: 1 })],
      [fio('w1', 'um', 'out', 'a', 't'), fio('w2', 'k', 'out', 'a', 'clk')])
    st().tickClocks(50)
    expect([p('k').state, p('c').contagem, p('a').q]).toEqual([1, 9, 0])
  })

  it('desfazer volta ao circuito de antes, e o relógio continua dele sem borda a mais', () => {
    montar(1, 1)
    st().stepClock()
    const antes = memoria()
    st().moveComponent('um', 5, 5)
    st().checkpoint()
    st().stepClock()
    st().undo()
    expect(memoria()).toBe(antes)
    st().tickClocks(10)
    expect(memoria()).toBe(antes)
  })

  it('peças novas na mesma frequência entram no passo das que já estão lá', () => {
    st().addComponent('CLOCK', 0, 0)
    st().addComponent('COUNTER', 0, 0)
    for (let i = 0; i < 5; i++) st().stepClock()
    st().addComponent('CLOCK', 0, 90)
    st().addComponent('COUNTER', 0, 90)
    for (let i = 0; i < 4; i++) {
      const [k1, c1, k2, c2] = st().components
      expect([k2.state, c2.contagem]).toEqual([k1.state, c1.contagem])
      st().stepClock()
    }
  })
})
