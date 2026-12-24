// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Auditoria da 2.2.1-rc.3, F3-01 (src/__tests__). Falha na rc.3.
// Sem CLOCK nem contador na bancada, `clockRunning` continua verdadeiro (é o padrão), e a tabela pesada pedia para pausar
// um clock que não existe e desligava a conferência com gabarito. Se a correção for na tela (quem chama), mude o teste para lá.
import { expect, it } from 'vitest'
import { chaveDaTabela, tabelaDaTela } from '../engine/truthTable'
import type { CircuitComponent, Wire } from '../engine/types'

it('F3-01: circuito sem relógio nunca fica com a tabela atrasada nem manda pausar', () => {
  const wires: Wire[] = [{ id: 'w', from: { comp: 'u', pin: 'p3' }, to: { comp: 's', pin: 'in' } }]
  const com = (n: number): CircuitComponent[] => [{ id: 'a', type: 'SWITCH', x: 0, y: 0, label: 'A' },
    { id: 'u', type: 'IC', chip: '74164', x: 90, y: 0, estadoCi: Array.from({ length: 8 }, (_, i) => ((n >> i) & 1) as 0 | 1) },
    { id: 's', type: 'LED', x: 200, y: 0, label: 'S' }]
  let t = 0
  const lento = () => (t += 50)      // cada conta "leva" 50 ms
  for (let n = 0; n < 24; n++) {
    const c = com(n)
    const r = tabelaDaTela(chaveDaTabela(c, wires), chaveDaTabela(c, wires, true), c, wires, true, lento)
    expect([r.pesada, r.faltam], `mudança ${n}`).toEqual([false, 0])
  }
})
