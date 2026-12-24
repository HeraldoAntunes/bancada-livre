// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Cadeia longa de elementos de memória: a mudança anda um elemento por rodada do assentamento, e o limite de rodadas não
// pode chamar de oscilação um circuito que só precisa de mais rodadas para parar.
import { expect, it } from 'vitest'
import { assentar } from '../sequencial'
import type { CircuitComponent, Wire } from '../types'

const fio = (de: string, saida: string, para: string, entrada: string): Wire =>
  ({ id: `${para}-${entrada}`, from: { comp: de, pin: saida }, to: { comp: para, pin: entrada } })

function travas(n: number): { pecas: CircuitComponent[]; fios: Wire[] } {
  const pecas: CircuitComponent[] = [{ id: 'um', type: 'LEVEL_HIGH', x: 0, y: 0 }]
  const fios: Wire[] = []
  for (let i = 0; i < n; i++) {
    pecas.push({ id: `t${i}`, type: 'LATCH_D', x: 100 * i, y: 0, q: 0 })
    fios.push(fio(i ? `t${i - 1}` : 'um', i ? 'q' : 'out', `t${i}`, 'd'), fio('um', 'out', `t${i}`, 'en'))
  }
  return { pecas, fios }
}

it.each([10, 63, 64, 65, 200])('%i travas em cadeia chegam todas a 1, sem aviso de oscilação', (n) => {
  const { pecas, fios } = travas(n)
  const r = assentar(pecas, fios)
  expect(r.oscilando.size).toBe(0)
  expect(r.components.filter((c) => c.type === 'LATCH_D' && c.q !== 1)).toEqual([])
})

it('7474 ligado em cadeia conta os dois flip-flops de cada CI', () => {
  // contador assíncrono de 80 bits, todo em 1: o próximo pulso leva todos a 0, um flip-flop por rodada
  const pecas: CircuitComponent[] = [
    { id: 'um', type: 'LEVEL_HIGH', x: 0, y: 0 }, { id: 'zero', type: 'LEVEL_LOW', x: 0, y: 0 }, { id: 'a', type: 'SWITCH', x: 0, y: 0, state: 0 },
  ]
  const fios: Wire[] = []
  let relogio = ['a', 'out']
  for (let i = 0; i < 40; i++) {
    const c = `ci${i}`
    pecas.push({ id: c, type: 'IC', chip: '7474', x: 0, y: 0 })
    for (const p of [14, 1, 4, 10, 13]) fios.push(fio('um', 'out', c, `p${p}`))
    fios.push(fio('zero', 'out', c, 'p7'), fio(c, 'p6', c, 'p2'), fio(c, 'p8', c, 'p12'))
    fios.push(fio(relogio[0], relogio[1], c, 'p3'), fio(c, 'p6', c, 'p11'))
    relogio = [c, 'p8']
  }
  let r = assentar(pecas, fios)
  const chave = (v: 0 | 1) => { r = assentar(r.components.map((c) => (c.id === 'a' ? { ...c, state: v } : c)), fios) }
  r = { ...r, components: r.components.map((c) => (c.type === 'IC' ? { ...c, estadoCi: [1, 1] } : c)) }
  r = assentar(r.components.map((c) => (c.type === 'IC' ? { ...c, clksVistos: undefined } : c)), fios)
  chave(1)
  expect(r.oscilando.size).toBe(0)
  expect(r.components.filter((c) => c.type === 'IC' && c.estadoCi!.some((v) => v !== 0))).toEqual([])
})

it('oscilação de verdade continua marcada, também com muitos elementos', () => {
  const { pecas, fios } = travas(100)
  pecas.push({ id: 'n', type: 'NOT', x: 0, y: 0 }, { id: 'osc', type: 'LATCH_D', x: 0, y: 0, q: 0 })
  fios.push(fio('osc', 'q', 'n', 'in0'), fio('n', 'out', 'osc', 'd'), fio('um', 'out', 'osc', 'en'))
  const r = assentar(pecas, fios)
  expect([...r.oscilando]).toEqual(['osc'])
})
