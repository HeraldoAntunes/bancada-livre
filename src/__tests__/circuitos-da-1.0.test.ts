// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Circuito salvo na 1.0.x abre igual na versão atual. Os arquivos de dados/circuitos-1.0.2.json foram gravados pelo código da
// tag v1.0.2 (commit c44549f), pelos comandos do próprio programa: os exemplos dela, cada CI, cada porta de 2 a 8
// entradas, todas as peças e opções. `ref` é o que a 1.0.2 calculava: tabela-verdade, valor de cada pino e avisos.
import { afterEach, expect, it, vi } from 'vitest'
import dados from './dados/circuitos-1.0.2.json'
import { simulate } from '../engine/simulate'
import { circuitTruthTable } from '../engine/truthTable'
import type { Circuit } from '../engine/types'
import { useCircuit } from '../state/store'

interface Caso {
  nome: string
  texto: string
  ref: { entradas: string[][]; saidas: string[][]; sinais: Record<string, string | number>; laco: string[]; conflito: string[] }
}
const casos = dados as unknown as Caso[]

function retrato(c: Pick<Circuit, 'components' | 'wires'>): Caso['ref'] {
  const t = circuitTruthTable(c.components, c.wires, 12)
  const s = simulate(c.components, c.wires)
  return {
    entradas: t.inputs.map((e) => [e.key, e.name]),
    saidas: t.outputs.map((o, i) => [o.key, o.name, t.rows.map((r) => String(r.outputs[i])).join('')]),
    sinais: Object.fromEntries(s.pins),
    laco: [...s.cycleComps].sort(),
    conflito: [...s.conflictPins].sort(),
  }
}

// Mudanças de propósito, no CHANGELOG da 2.1.3 e da 2.1.4. Qualquer outra diferença reprova.
// - 7448: segue a folha de dados (6 e 9 sem cauda; formas próprias de 10 a 14), e a tabela marca essas formas com '·';
// - display segmento a segmento: a forma do 6 sem cauda, igual à do "b", é lida como 6;
// - rótulo repetido: a segunda coluna ganha _2.
const NOVOS_7448 = ['1111110', '0110000', '1101101', '1111001', '0110011', '1011011', '0011111', '1110000', '1111111',
  '1110011', '0001101', '0011001', '0100011', '1001011', '0001111', '0000000']
function esperado({ nome, ref }: Caso): Caso['ref'] {
  const saidas = ref.saidas.map((s) => [...s])
  const trocar = (chave: string, f: (v: string, linha: number) => string) => {
    const s = saidas.find((x) => x[1] === chave)!
    s[2] = [...s[2]].map(f).join('')
  }
  if (nome.includes('com 7448') || nome.includes('Decodificador 7448')) {
    trocar('D1', (v, i) => (i >= 10 && i <= 14 ? '·' : v))
  } else if (nome === 'CI 7448 completo') {
    // chaves, da primeira para a última coluna: A, B, C, D, LT, RBI, BI; a saída só decodifica com LT = BI = 1
    for (let seg = 0; seg < 7; seg++) {
      trocar(`S${seg + 1}`, (v, i) => {
        const [a, b, c, d, lt, rbi, bi] = [6, 5, 4, 3, 2, 1, 0].map((n) => (i >> n) & 1)
        const n = a + 2 * b + 4 * c + 8 * d
        return lt && bi && (n || rbi) ? NOVOS_7448[n][seg] : v
      })
    }
  } else if (nome === 'todas as peças e opções') {
    trocar('D3', (v) => (v === 'B' ? '6' : v))
  } else if (nome === 'entradas soltas e rótulos repetidos') {
    saidas[1][1] = 'S1_2'
    return { ...ref, entradas: [ref.entradas[0], [ref.entradas[1][0], 'A_2']], saidas }
  }
  return { ...ref, saidas }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})

it('a amostra cobre a 1.0.2 inteira', () => {
  const pecas = casos.flatMap((c) => (JSON.parse(c.texto) as Circuit).components)
  expect(casos).toHaveLength(51)
  expect(new Set(pecas.map((p) => p.type)).size).toBe(21)
  expect(new Set(pecas.flatMap((p) => p.chip ?? [])).size).toBe(10)
})

it.each(casos)('$nome', (caso) => {
  const original = JSON.parse(caso.texto) as Circuit
  expect(useCircuit.getState().loadJSON(caso.texto)).toBeNull()
  const aberto = useCircuit.getState()
  expect(aberto.components).toEqual(original.components)
  expect(aberto.wires).toEqual(original.wires)
  expect(retrato(aberto)).toEqual(esperado(caso))
  // salvar de novo não muda o circuito
  const salvo = JSON.parse(aberto.toJSON()) as Circuit
  expect({ c: salvo.components, w: salvo.wires }).toEqual({ c: original.components, w: original.wires })
})

it('a cópia automática da 1.0.x no navegador também abre igual', async () => {
  for (const caso of casos.filter((c) => /^(todas|laço|CI 74151)/.test(c.nome))) {
    const { components, wires } = JSON.parse(caso.texto) as Circuit
    const guardado = new Map([['simulador-portas:autosave', JSON.stringify({ version: 1, components, wires })]])
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => guardado.get(k) ?? null, setItem: (k: string, v: string) => void guardado.set(k, v),
      removeItem: (k: string) => void guardado.delete(k), key: (i: number) => [...guardado.keys()][i] ?? null,
      get length() { return guardado.size },
    })
    vi.resetModules()
    const s = (await import('../state/store')).useCircuit.getState()
    expect(s.recuperacao).toBeNull()
    expect({ c: s.components, w: s.wires }).toEqual({ c: components, w: wires })
  }
})
