// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Geração de tabelas-verdade.

import { decodeDisplay, DIGIT_SEGMENTS } from './display'
import { SEGMENTOS_7448 } from './ics'
import { evalGate } from './gates'
import { prepararMontagem, simulate } from './simulate'
import { allOutputPins } from './pins'
import {
  inputPins,
  pinKey,
  temRelogio,
  type CircuitComponent,
  type GateType,
  type Signal,
  type Wire,
} from './types'

export interface GateTableRow {
  inputs: (0 | 1)[]
  output: Signal
}

/** Tabela-verdade estática de uma porta isolada. */
export function gateTruthTable(type: GateType, n: number): GateTableRow[] {
  const rows: GateTableRow[] = []
  for (let m = 0; m < 1 << n; m++) {
    const inputs = Array.from({ length: n }, (_, i) => ((m >> (n - 1 - i)) & 1) as 0 | 1)
    rows.push({ inputs, output: evalGate(type, inputs) })
  }
  return rows
}

/**
 * Coluna da tabela do circuito: um componente inteiro (chave, LED, display, sonda) ou uma
 * posição dele (banco de chaves, barra de LEDs), que vira uma variável própria.
 */
export interface TableColumn {
  comp: CircuitComponent
  /** Pino lido (saídas) ou ligado (entradas). */
  pin: string
  /** Nome no cabeçalho e na expressão: o rótulo, mais o número da posição quando há várias. */
  name: string
  /** Chave de `simulate(…, overrides)` e de `applyInputs`: o id, ou `id:outN` para o banco. */
  key: string
}

/** Rótulo mais o número da posição (K1, K2…); com rótulo terminado em número, um ponto no meio (Y2.1). */
function nomeDaPosicao(c: CircuitComponent, i: number): string {
  const base = c.label ?? '?'
  return /\d$/.test(base) ? `${base}.${i + 1}` : `${base}${i + 1}`
}

/**
 * Colunas de entrada: cada chave ou botão, cada posição de cada banco de chaves e cada bit de cada contador
 * (do mais alto para o mais baixo, então as linhas seguem a contagem 0, 1, 2…).
 */
function colunasDeEntrada(components: CircuitComponent[]): TableColumn[] {
  return components.flatMap((c): TableColumn[] => {
    if (c.type === 'SWITCH' || c.type === 'PUSH_BUTTON') {
      return [{ comp: c, pin: 'out', name: c.label ?? '?', key: c.id }]
    }
    if (c.type === 'DIP_SWITCH') {
      return allOutputPins(c).map((p, i) => ({ comp: c, pin: p, name: nomeDaPosicao(c, i), key: pinKey(c.id, p) }))
    }
    if (c.type === 'COUNTER') {
      return allOutputPins(c).map((p) => ({ comp: c, pin: p, name: `${c.label ?? '?'}.Q${p.slice(1)}`, key: pinKey(c.id, p) }))
    }
    return []
  })
}

/** Colunas de saída: cada LED, display e sonda, e cada LED de cada barra. */
function colunasDeSaida(components: CircuitComponent[]): TableColumn[] {
  return components.flatMap((c): TableColumn[] => {
    if (c.type === 'LED' || c.type === 'DISPLAY' || c.type === 'PROBE') {
      return [{ comp: c, pin: 'in', name: c.label ?? '?', key: c.id }]
    }
    if (c.type === 'LED_BAR') {
      return inputPins(c).map((p, i) => ({ comp: c, pin: p, name: nomeDaPosicao(c, i), key: pinKey(c.id, p) }))
    }
    return []
  })
}

/**
 * Cada coluna com um nome só (revisão da 2.1.2, Ordem 23): com dois rótulos iguais, a repetição ganha `_2`, `_3`…, sem
 * colidir com outro rótulo. Assim o CSV exportado volta como gabarito, e a expressão não mistura duas peças.
 */
function semRepetir(entradas: TableColumn[], saidas: TableColumn[]): { inputs: TableColumn[]; outputs: TableColumn[] } {
  const todas = [...entradas, ...saidas]
  const usados = new Set(todas.map((c) => c.name))
  const vistos = new Set<string>()
  const renomear = (c: TableColumn): TableColumn => {
    if (!vistos.has(c.name)) {
      vistos.add(c.name)
      return c
    }
    let k = 2
    while (usados.has(`${c.name}_${k}`)) k++
    const name = `${c.name}_${k}`
    usados.add(name)
    vistos.add(name)
    return { ...c, name }
  }
  return { inputs: entradas.map(renomear), outputs: saidas.map(renomear) }
}

/** Colunas de entrada, com nomes que não se repetem entre si nem com os das saídas. */
export const inputColumns = (components: CircuitComponent[]): TableColumn[] =>
  semRepetir(colunasDeEntrada(components), colunasDeSaida(components)).inputs

/** Colunas de saída, com nomes que não se repetem entre si nem com os das entradas. */
export const outputColumns = (components: CircuitComponent[]): TableColumn[] =>
  semRepetir(colunasDeEntrada(components), colunasDeSaida(components)).outputs

/** Estado atual de uma coluna de entrada (para marcar a linha da tabela que está na bancada). */
export function estadoDaColuna(col: TableColumn): 0 | 1 {
  if (col.comp.type === 'DIP_SWITCH') return col.comp.estados?.[Number(col.pin.slice(3))] ?? 0
  if (col.comp.type === 'COUNTER') return (((col.comp.contagem ?? 0) >> Number(col.pin.slice(1))) & 1) as 0 | 1
  return col.comp.state ?? 0
}

/**
 * O que muda a tabela-verdade: tudo no circuito, menos a lista daqui. É o contrário de listar o que conta: um campo novo
 * (como o modelo do CI, que ficou de fora e deixava na tela a tabela do chip anterior) já entra sozinho.
 */
const NAO_MUDA_A_TABELA = new Set(['x', 'y', 'espelhado', 'giro', 'cor', 'freq', 'state', 'estados', 'contagem', 'clkVisto', 'clksVistos'])
const MEMORIA = new Set(['q', 'estadoCi'])

/**
 * Chave da tabela do circuito. `soMontagem`: sem o que muda sozinho (o nível do CLOCK e o estado guardado nos flip-flops);
 * é ela que diz se a tabela pedida, de 6 a 8 entradas, ainda é a do circuito que a pessoa pediu.
 */
export function chaveDaTabela(components: CircuitComponent[], wires: Wire[], soMontagem = false): string {
  return JSON.stringify([
    components.map((c) => Object.entries(c).filter(([k]) =>
      // o nível do CLOCK não é varrido pelas combinações, então conta
      !(NAO_MUDA_A_TABELA.has(k) && (soMontagem || !(k === 'state' && c.type === 'CLOCK'))) && !(soMontagem && MEMORIA.has(k)))),
    wires.map((w) => [w.from.comp, w.from.pin, w.to.comp, w.to.pin]),
  ])
}

export interface CircuitTable {
  /** Variáveis de entrada, na ordem das colunas. */
  inputs: TableColumn[]
  /** Saídas, na ordem das colunas. */
  outputs: TableColumn[]
  /** LED → Signal; DISPLAY → dígito ('0'–'F'), '—' apagado, 'X'/'E'. */
  rows: { inputs: (0 | 1)[]; outputs: (Signal | string)[] }[]
  /** true quando nº de entradas excede o limite e a tabela não foi gerada. */
  tooBig: boolean
}

/** Valor de célula de um DISPLAY na tabela do circuito. */
function displayCell(c: CircuitComponent, sim: ReturnType<typeof simulate>): string {
  const ins = inputPins(c).map((p) => sim.pins.get(pinKey(c.id, p)) ?? 'X')
  const d = decodeDisplay(c.mode ?? 'bcd', ins)
  if (d.error) return 'E'
  if ((c.mode ?? 'bcd') === 'raw') {
    // modo bruto: reconhece o dígito pelo padrão de segmentos (ex.: saída do 7448)
    const pattern = d.segments.map((s) => (s ? '1' : '0')).join('')
    if (pattern === '0000000') return '—'
    // o 6 e o 9 do 7448 saem sem cauda. A tabela do 7448 vem primeiro: o 6 dele tem a forma do "b" do hexadecimal,
    // e no modo bruto quem acende os segmentos costuma ser o 7448
    // (só de 0 a 9: as formas de 10 a 14 não são algarismos e saem como '·', como qualquer forma desconhecida)
    let idx = SEGMENTOS_7448.slice(0, 10).indexOf(pattern)
    if (idx < 0) idx = DIGIT_SEGMENTS.indexOf(pattern)
    return idx >= 0 ? idx.toString(16).toUpperCase() : '·'
  }
  if (d.floating) return 'X'
  return d.value === null ? '—' : d.value.toString(16).toUpperCase()
}

/**
 * Tabela-verdade do circuito completo: varre as 2^n combinações
 * das fontes interativas e registra o valor visto por cada LED/DISPLAY.
 */
export function circuitTruthTable(
  components: CircuitComponent[],
  wires: Wire[],
  maxInputs = 8,
): CircuitTable {
  const inputs = inputColumns(components)
  const outputs = outputColumns(components)
  if (inputs.length === 0 || outputs.length === 0) {
    return { inputs, outputs, rows: [], tooBig: false }
  }
  if (inputs.length > maxInputs) {
    return { inputs, outputs, rows: [], tooBig: true }
  }
  const rows: CircuitTable['rows'] = []
  const montagem = prepararMontagem(components, wires)
  for (let m = 0; m < 1 << inputs.length; m++) {
    const bits = inputs.map((_, i) => ((m >> (inputs.length - 1 - i)) & 1) as 0 | 1)
    const overrides = new Map(inputs.map((c, i) => [c.key, bits[i]]))
    const sim = simulate(components, wires, overrides, montagem)
    rows.push({
      inputs: bits,
      outputs: outputs.map((o) =>
        o.comp.type === 'DISPLAY' ? displayCell(o.comp, sim) : (sim.pins.get(pinKey(o.comp.id, o.pin)) ?? 'X'),
      ),
    })
  }
  return { inputs, outputs, rows, tooBig: false }
}

/** Acima deste tempo de cálculo, a tabela não acompanha cada batida do CLOCK. */
const TABELA_PESADA_MS = 12
/** Folga entre dois cálculos de uma tabela pesada, em vezes o tempo que ela leva: sobra tempo para desenhar as linhas. */
const FOLGA_DA_PESADA = 9
/** Tabelas guardadas. As primeiras de cada montagem são sempre feitas na hora: sem memória, o CLOCK só alterna entre elas. */
const TABELAS_GUARDADAS = 8

export interface TabelaDaTela {
  tabela: CircuitTable
  /** Refeita só algumas vezes por segundo com o CLOCK rodando: pode ser a de uma batida atrás, e a tela avisa. */
  pesada: boolean
  /** Falta refazer, daqui a tantos ms (0: é a do circuito de agora). */
  faltam: number
}

const guardadas = new Map<string, CircuitTable>()
let atual = { montagem: '', chave: '', feitas: 0, custo: 0, fim: 0, pesada: false }

/**
 * A tabela que a tela mostra, pelas chaves de `chaveDaTabela`. Com o CLOCK parado é sempre a do circuito de agora. Com ele
 * rodando, também, a não ser que o cálculo seja pesado: refazer 256 linhas a cada batida prenderia a tela.
 */
export function tabelaDaTela(chave: string, montagem: string, components: CircuitComponent[], wires: Wire[], rodando: boolean,
  agora: () => number = () => performance.now()): TabelaDaTela {
  if (montagem !== atual.montagem) atual = { montagem, chave: '', feitas: 0, custo: 0, fim: 0, pesada: false }
  // sem relógio na bancada nada corre sozinho, diga o que disser quem chamou
  const correndo = rodando && temRelogio(components)
  if (!correndo) atual.pesada = false
  let tabela = guardadas.get(chave)
  if (!tabela) {
    const mostrada = guardadas.get(atual.chave)
    const faltam = atual.fim + atual.custo * FOLGA_DA_PESADA - agora()
    if (correndo && mostrada && atual.feitas >= TABELAS_GUARDADAS && atual.custo > TABELA_PESADA_MS) {
      atual.pesada = true
      if (faltam > 0) return { tabela: mostrada, pesada: true, faltam }
    }
    const inicio = agora()
    tabela = circuitTruthTable(components, wires, 8)
    const fim = agora()
    atual = { ...atual, feitas: atual.feitas + 1, custo: fim - inicio, fim }
    guardadas.set(chave, tabela)
    if (guardadas.size > TABELAS_GUARDADAS) guardadas.delete(guardadas.keys().next().value!)
  }
  atual.chave = chave
  return { tabela, pesada: atual.pesada, faltam: 0 }
}
