// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Elementos de memória: flip-flops D, JK, T e SR (borda de subida do clock) e trava D (transparente com EN = 1).
// A simulação combinacional trata a saída de cada um como uma fonte; depois de cada mudança, `assentar` procura
// as bordas, atualiza os estados guardados e simula de novo, até nada mais mudar.

import { chipOf } from './ics'
import { simulate, type SimResult } from './simulate'
import { isSeq, pinKey, type CircuitComponent, type SeqType, type Signal, type Wire } from './types'

/** Estado guardado de um elemento de memória. */
export type Estado = 0 | 1 | 'X'

/**
 * Rodadas do assentamento: passar do limite é oscilação (ex.: trava ligada à própria saída invertida). Numa cadeia, a
 * mudança anda um elemento por rodada, e a última rodada só confirma que tudo parou: com mais de 63 elementos, o limite
 * cresce com eles.
 */
const MIN_ASSENTAR = 64
const limiteDeRodadas = (components: CircuitComponent[]) => Math.max(MIN_ASSENTAR, 1 + components.reduce(
  (n, c) => n + (!temMemoria(c) ? 0 : c.type === 'IC' ? chipOf(c).seq!.bits : 1), 0))

function inverso(v: Estado): Estado {
  return v === 'X' ? 'X' : v === 1 ? 0 : 1
}

/** Lê um nível como 0, 1 ou X: erro e entrada solta não definem estado. */
function nivel(s: Signal | undefined): Estado {
  return s === 0 || s === 1 ? s : 'X'
}

/**
 * Saídas Q e Q̄ a partir do estado guardado e das entradas assíncronas. PR e CLR em 1 forçam Q na hora; os dois
 * juntos são combinação proibida (Q indefinido). Entrada solta não age.
 */
export function saidasDe(q: Estado, pr: Signal | undefined, clr: Signal | undefined): [Estado, Estado] {
  const p = pr === 1
  const c = clr === 1
  if (p && c) return ['X', 'X']
  if (p) return [1, 0]
  if (c) return [0, 1]
  return [q, inverso(q)]
}

/** Próximo estado na borda de subida (ou, na trava, enquanto EN = 1). */
export function proximoEstado(tipo: SeqType, q: Estado, ent: Record<string, Signal | undefined>): Estado {
  switch (tipo) {
    case 'FF_D':
    case 'LATCH_D':
      return nivel(ent.d)
    case 'FF_T': {
      const t = nivel(ent.t)
      return t === 'X' ? 'X' : t === 1 ? inverso(q) : q
    }
    case 'FF_JK': {
      const j = nivel(ent.j)
      const k = nivel(ent.k)
      if (j === 'X' || k === 'X') return 'X'
      if (j === 1 && k === 1) return inverso(q)
      if (j === 1) return 1
      if (k === 1) return 0
      return q
    }
    case 'FF_SR': {
      const s = nivel(ent.s)
      const r = nivel(ent.r)
      if (s === 'X' || r === 'X') return 'X'
      // S = R = 1 é a combinação proibida do SR: o estado fica indefinido
      if (s === 1 && r === 1) return 'X'
      if (s === 1) return 1
      if (r === 1) return 0
      return q
    }
  }
}

/** CI com parte sequencial (7474, 7476, 74161, 74164). */
export function temMemoria(c: CircuitComponent): boolean {
  return isSeq(c.type) || (c.type === 'IC' && chipOf(c).seq !== undefined)
}

/** Um passo de um CI sequencial: bordas de cada clock, próximo estado, ou o mesmo objeto se nada mudou. */
function passoCi(c: CircuitComponent, sim: SimResult): CircuitComponent {
  const def = chipOf(c)
  const seq = def.seq!
  const ler = (n: number) => sim.pins.get(pinKey(c.id, `p${n}`)) ?? 'X'
  // regra TTL do programa: clock solto (X) conta como 1; em conflito (E) fica o nível já visto, sem borda
  const niveis = seq.clocks.map((n, i) => {
    const v = ler(n)
    return (v === 'X' ? 1 : v === 'E' ? (c.clksVistos?.[i] ?? 0) : v) as 0 | 1
  })
  const ativo = seq.bordaDescida ? 0 : 1
  // sem leitura anterior não há borda (mesma regra dos flip-flops soltos)
  const bordas = niveis.map((v, i) => c.clksVistos !== undefined && c.clksVistos[i] !== v && v === ativo)
  const estado = c.estadoCi ?? Array<0>(seq.bits).fill(0)
  const ligado = ler(def.vcc) === 1 && ler(def.gnd) === 0
  const novo = ligado ? seq.proximo(estado, seq.sincronas.map(ler), seq.assincronas.map(ler), bordas) : estado
  const igual = (a: readonly unknown[] | undefined, b: readonly unknown[]) =>
    a !== undefined && a.length === b.length && a.every((v, i) => v === b[i])
  if (igual(c.estadoCi, novo) && igual(c.clksVistos, niveis)) return c
  return { ...c, estadoCi: novo, clksVistos: niveis }
}

/** Um passo: novo estado de um elemento de memória, ou o mesmo objeto se nada mudou. */
function passo(c: CircuitComponent, sim: SimResult): CircuitComponent {
  if (c.type === 'IC') return passoCi(c, sim)
  const tipo = c.type as SeqType
  const ler = (p: string) => sim.pins.get(pinKey(c.id, p))
  const q: Estado = c.q ?? 0
  let novoQ: Estado = q
  let clkVisto = c.clkVisto
  if (tipo === 'LATCH_D') {
    if (ler('en') === 1) novoQ = proximoEstado(tipo, q, { d: ler('d') })
  } else {
    const clk = ler('clk')
    // clock solto (X) ou em conflito (E) não é leitura: o próximo nível válido só é registrado, sem borda
    const agora = clk === 1 || clk === 0 ? clk : undefined
    // borda de subida: o clock estava em 0 e agora está em 1. Sem leitura anterior (flip-flop recém-posto, arquivo
    // antigo ou clock solto), só registra o nível: ligar no clock um fio que já está em 1 não é borda
    if (agora === 1 && c.clkVisto === 0) {
      novoQ = proximoEstado(tipo, q, { d: ler('d'), j: ler('j'), k: ler('k'), t: ler('t'), s: ler('s'), r: ler('r') })
    }
    clkVisto = agora
    // PR e CLR também ficam guardados: ao soltar, o flip-flop continua no valor forçado
    const [forcado] = saidasDe(novoQ, ler('pr'), ler('clr'))
    if (ler('pr') === 1 || ler('clr') === 1) novoQ = forcado
  }
  if (novoQ === q && clkVisto === c.clkVisto) return c
  return { ...c, q: novoQ, ...(tipo === 'LATCH_D' ? {} : { clkVisto }) }
}

/**
 * Entrada assíncrona atrasada (reset pela própria saída): ao soltar, ela continua valendo por mais uma rodada. É o
 * que acontece no chip real, onde o CLR ainda está ativo enquanto as saídas que ele limpou descem; sem isso, a
 * descida limpa pareceria uma borda de clock para o flip-flop seguinte.
 */
function comSoltura(sim: SimResult, anterior: SimResult | null, porId: Map<string, CircuitComponent>): SimResult {
  if (!anterior || sim.atrasadas.size === 0) return sim
  const pins = new Map(sim.pins)
  let segurou = false
  for (const k of sim.atrasadas) {
    const ativo = porId.get(k.slice(0, k.lastIndexOf(':')))?.type === 'IC' ? 0 : 1
    if (anterior.pins.get(k) === ativo && pins.get(k) !== ativo) {
      pins.set(k, ativo)
      segurou = true
    }
  }
  return segurou ? { ...sim, pins } : sim
}

export interface Assentado {
  components: CircuitComponent[]
  /** Elementos que não pararam de mudar dentro do limite (oscilação): ficam com estado indefinido. */
  oscilando: Set<string>
}

/** O elemento com os bits que oscilam presos em X; o mesmo objeto se já estava assim. */
function comPresos(c: CircuitComponent, bits: Set<number> | undefined): CircuitComponent {
  if (!bits) return c
  if (c.type !== 'IC') return c.q === 'X' ? c : { ...c, q: 'X' }
  const estado = c.estadoCi ?? Array<0>(chipOf(c).seq!.bits).fill(0)
  return estado.every((v, i) => !bits.has(i) || v === 'X')
    ? c
    : { ...c, estadoCi: estado.map((v, i) => (bits.has(i) ? 'X' : v)) }
}

/** Mesmo estado guardado e mesmo nível de clock visto. */
function igualA(a: CircuitComponent, b: CircuitComponent): boolean {
  const lista = (x?: readonly unknown[], y?: readonly unknown[]) => x === y || (!!x && !!y && x.every((v, i) => v === y[i]))
  return a === b || (a.q === b.q && a.clkVisto === b.clkVisto && lista(a.estadoCi, b.estadoCi) && lista(a.clksVistos, b.clksVistos))
}

/** Bits de estado que mudaram de uma rodada para a outra (num flip-flop solto, o bit 0). */
function bitsQueMudaram(antes: CircuitComponent, agora: CircuitComponent): number[] {
  if (agora.type !== 'IC') return antes.q === agora.q ? [] : [0]
  return (agora.estadoCi ?? []).flatMap((v, i) => (v === (antes.estadoCi?.[i] ?? 0) ? [] : [i]))
}

/** Depois destas fases, tudo o que ainda mudou em alguma rodada da fase é dado como oscilando, para a conta acabar. */
const FASES_FINAS = 4

/**
 * Atualiza o estado de todos os elementos de memória até o circuito parar de mudar. Devolve o mesmo array quando
 * nada muda, para o estado do programa não disparar outra rodada à toa.
 *
 * A conta sempre acaba: o que não para de mudar no limite de rodadas fica preso em X, e o resto do circuito é assentado
 * de novo com ele assim. Cada fase prende ao menos um bit novo, então há no máximo uma fase por bit.
 */
export function assentar(components: CircuitComponent[], wires: Wire[]): Assentado {
  const presos = new Map<string, Set<number>>()
  const fim = (atual: CircuitComponent[]): Assentado => {
    // o que foi e voltou ao mesmo valor não mudou: fica o objeto de antes
    const voltou = atual.map((c, j) => (igualA(c, components[j]) ? components[j] : c))
    return { components: voltou.every((c, j) => c === components[j]) ? components : voltou, oscilando: new Set(presos.keys()) }
  }
  if (!components.some(temMemoria)) return fim(components)
  const prender = (antes: CircuitComponent[], agora: CircuitComponent[]) => {
    agora.forEach((c, j) => {
      for (const b of c === antes[j] ? [] : bitsQueMudaram(antes[j], c)) presos.set(c.id, (presos.get(c.id) ?? new Set()).add(b))
    })
  }
  const porId = new Map(components.map((c) => [c.id, c]))
  const limite = limiteDeRodadas(components)
  let atual = components
  for (let fase = 0; ; fase++) {
    let anterior: SimResult | null = null
    for (let i = 0; i < limite; i++) {
      const simulado = simulate(atual, wires)
      const sim = comSoltura(simulado, anterior, porId)
      anterior = simulado
      let mudou = false
      const prox = atual.map((c) => {
        if (!temMemoria(c)) return c
        const n = comPresos(passo(c, sim), presos.get(c.id))
        if (igualA(n, c)) return c
        mudou = true
        return n
      })
      // com uma entrada ainda segurada pela rodada anterior, falta ver o circuito com ela solta
      if (!mudou && sim === simulado) return fim(atual)
      if (i === limite - 1 || fase >= FASES_FINAS) prender(atual, prox)
      atual = prox
    }
    const antes = presos.size
    const comX = atual.map((c) => comPresos(c, presos.get(c.id)))
    // só o nível de clock visto não para (o estado, sim): não há o que prender, e o circuito fica como está
    if (antes === presos.size && comX.every((c, j) => c === atual[j])) return fim(atual)
    atual = comX
  }
}
