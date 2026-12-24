// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Estado da aplicação (zustand).
// Histórico de undo/redo por snapshots; clock com tempo virtual.

import { create } from 'zustand'
import { lerLinhagem, marcaDe, novaLinha, planejar, repartir, type Linhagem, type Plano } from './linhagem'
import { CHIPS, type ChipId } from '../engine/ics'
import { allInputPins, allOutputPins } from '../engine/pins'
import type { Gabarito } from '../engine/gabarito'
import { acrescentar, amostrar, type Amostra } from '../engine/linhaDoTempo'
import { propagationLevels } from '../engine/propagation'
import { assentar } from '../engine/sequencial'
import { simulate } from '../engine/simulate'
import {
  bitsDe,
  bitsPermitidos,
  CORES_LED,
  entradaUnica,
  GATE_TYPES,
  inputPins,
  isGate,
  isSeq,
  SEQ_TYPES,
  SINK_TYPES,
  SOURCE_TYPES,
  temRelogio,
  type Circuit,
  type CircuitComponent,
  type ComponentType,
  type CorLed,
  type DisplayMode,
  type PinRef,
  type Wire,
} from '../engine/types'

let counter = 1
/** Ids em uso no circuito aberto (definido depois que o store existe). */
let idsEmUso: () => Set<string> = () => new Set()
/** Id novo, conferido contra os que já existem: um arquivo pode trazer qualquer id (auditoria de 29/10/2026). */
const nid = (prefix: string) => {
  const usados = idsEmUso()
  let id: string
  do id = `${prefix}${counter++}`
  while (usados.has(id))
  return id
}

/** Tag do último checkpoint — coalesce edições contínuas (ex.: digitação de rótulo). */
let lastTag: string | null = null
let lastTagAt = 0
let revisaoConteudo = 0
let emSimulacao = false
/** Conta alterações do conteúdo, incluindo edições agrupadas e desfazer/refazer, sem os ticks automáticos. */
export const revisaoDeEdicao = () => revisaoConteudo
/** Edições com a mesma tag além desta pausa contam como sessões distintas de undo. */
const COALESCE_MS = 2500

/** Acima disto o contador não acompanha o id do arquivo: perto de 2^53 o `counter++` para de mudar e repete ids. */
const MAIOR_ID = 1_000_000_000
/** Maior distância da origem que um componente pode ter: o importador recusa além dela, e a bancada não passa dela. */
export const LIMITE_POSICAO = 1_000_000
const limitarPosicao = (v: number) => Math.max(-LIMITE_POSICAO, Math.min(LIMITE_POSICAO, v))

function bumpCounter(ids: string[]) {
  for (const id of ids) {
    const n = parseInt(id.replace(/^\D+/, ''), 10)
    if (!Number.isNaN(n) && n >= counter && n < MAIOR_ID) counter = n + 1
  }
}

const VALID_TYPES = new Set<string>([...SOURCE_TYPES, ...GATE_TYPES, ...SINK_TYPES, ...SEQ_TYPES, 'IC', 'LABEL'])

/**
 * Valida a forma de um circuito vindo de JSON externo antes de entrar no estado —
 * dados malformados aqui derrubariam o simulate no próximo render.
 */
function validateCircuit(data: Circuit): string | null {
  const compIds = new Set<string>()
  const porId = new Map<string, CircuitComponent>()
  for (const c of data.components) {
    if (
      !c ||
      typeof c !== 'object' ||
      typeof c.id !== 'string' || !c.id || c.id.includes(':') ||
      !VALID_TYPES.has(c.type) ||
      !Number.isFinite(c.x) || Math.abs(c.x) > LIMITE_POSICAO ||
      !Number.isFinite(c.y) || Math.abs(c.y) > LIMITE_POSICAO
    ) {
      return 'Arquivo inválido: componente malformado.'
    }
    if (compIds.has(c.id)) return `Arquivo inválido: id de componente duplicado (${c.id}).`
    // rótulo é desenhado como texto: outro tipo quebraria a tela; o limite é o mesmo do comando
    if (c.label !== undefined && !(typeof c.label === 'string' && c.label.length <= (c.type === 'LABEL' ? 60 : 8))) {
      return `Arquivo inválido: rótulo malformado (${c.id}).`
    }
    if (c.state !== undefined && c.state !== 0 && c.state !== 1) {
      return `Arquivo inválido: estado malformado (${c.id}).`
    }
    if (c.inputs !== undefined && !(Number.isInteger(c.inputs) && c.inputs >= 2 && c.inputs <= 8)) {
      return `Arquivo inválido: número de entradas fora da faixa (${c.id}).`
    }
    // frequência zero ou absurda pararia o clock com contas infinitas
    if (c.freq !== undefined && !(Number.isFinite(c.freq) && c.freq >= 0.5 && c.freq <= 10)) {
      return `Arquivo inválido: frequência fora da faixa (${c.id}).`
    }
    // estado guardado dos elementos de memória (2.0)
    if (c.q !== undefined && !(isSeq(c.type) && (c.q === 0 || c.q === 1 || c.q === 'X'))) {
      return `Arquivo inválido: estado do flip-flop malformado (${c.id}).`
    }
    if (c.clkVisto !== undefined && !(isSeq(c.type) && (c.clkVisto === 0 || c.clkVisto === 1))) {
      return `Arquivo inválido: clock do flip-flop malformado (${c.id}).`
    }
    if (c.estadoCi !== undefined || c.clksVistos !== undefined) {
      const seq = c.type === 'IC' && typeof c.chip === 'string' && Object.prototype.hasOwnProperty.call(CHIPS, c.chip)
        ? CHIPS[c.chip as ChipId].seq
        : undefined
      const bits = (v: unknown, n: number, aceita: unknown[]) =>
        v === undefined || (Array.isArray(v) && v.length === n && v.every((x) => aceita.includes(x)))
      if (!seq || !bits(c.estadoCi, seq.bits, [0, 1, 'X']) || !bits(c.clksVistos, seq.clocks.length, [0, 1])) {
        return `Arquivo inválido: estado do CI malformado (${c.id}).`
      }
    }
    if (c.mode !== undefined && !['bcd', 'hex', 'raw'].includes(c.mode)) {
      return `Arquivo inválido: modo do display desconhecido (${c.id}).`
    }
    // orientação (1.0): opcional; quando vem, só valores conhecidos
    if (c.espelhado !== undefined && typeof c.espelhado !== 'boolean') {
      return `Arquivo inválido: espelhamento malformado (${c.id}).`
    }
    if (c.giro !== undefined && ![0, 90, 180, 270].includes(c.giro)) {
      return `Arquivo inválido: giro malformado (${c.id}).`
    }
    if (c.cor !== undefined && !(CORES_LED as readonly unknown[]).includes(c.cor)) {
      return `Arquivo inválido: cor de LED desconhecida (${c.id}).`
    }
    if (c.bits !== undefined && !bitsPermitidos(c.type).includes(c.bits)) {
      return `Arquivo inválido: número de posições malformado (${c.id}).`
    }
    if (
      c.estados !== undefined &&
      !(
        Array.isArray(c.estados) &&
        c.estados.length === bitsDe(c) &&
        c.estados.every((v) => v === 0 || v === 1)
      )
    ) {
      return `Arquivo inválido: estados do banco de chaves malformados (${c.id}).`
    }
    if (
      c.contagem !== undefined &&
      !(Number.isInteger(c.contagem) && c.contagem >= 0 && c.contagem < 2 ** bitsDe(c))
    ) {
      return `Arquivo inválido: contagem fora da faixa (${c.id}).`
    }
    // hasOwnProperty: o operador `in` aceitaria nomes herdados como "constructor"
    if (c.type === 'IC' && !(typeof c.chip === 'string' && Object.prototype.hasOwnProperty.call(CHIPS, c.chip))) {
      return `Arquivo inválido: CI com chip desconhecido (${c.id}).`
    }
    compIds.add(c.id)
    porId.set(c.id, c)
  }
  const wireIds = new Set<string>()
  for (const w of data.wires) {
    if (!w || typeof w !== 'object' || typeof w.id !== 'string' || !w.id || w.id.includes(':')) {
      return 'Arquivo inválido: fio malformado.'
    }
    if (wireIds.has(w.id) || compIds.has(w.id)) return `Arquivo inválido: id de fio duplicado (${w.id}).`
    wireIds.add(w.id)
    for (const end of [w.from, w.to]) {
      if (!end || typeof end !== 'object' || typeof end.comp !== 'string' || typeof end.pin !== 'string') {
        return `Arquivo inválido: fio malformado (${w.id}).`
      }
      if (!compIds.has(end.comp)) {
        return `Arquivo inválido: fio ${w.id} aponta para componente inexistente.`
      }
    }
    // o fio sai de um pino de saída e chega num pino de entrada que existem no componente
    if (
      !allOutputPins(porId.get(w.from.comp)!).includes(w.from.pin) ||
      !allInputPins(porId.get(w.to.comp)!).includes(w.to.pin)
    ) {
      return `Arquivo inválido: fio ${w.id} ligado a um pino que não existe.`
    }
  }
  return null
}

/**
 * Rótulo automático: fontes interativas A, B, C…; LEDs S1…; displays D1…;
 * sondas P1…; clocks CLK1…. Usa o primeiro rótulo LIVRE — contagem simples
 * duplicaria rótulos após deleções.
 */
function autoLabel(components: CircuitComponent[], type: ComponentType): string | undefined {
  const used = new Set(components.map((c) => c.label))
  const firstFree = (gen: (i: number) => string): string => {
    for (let i = 0; ; i++) {
      const l = gen(i)
      if (!used.has(l)) return l
    }
  }
  if (type === 'SWITCH' || type === 'PUSH_BUTTON') {
    return firstFree((i) => (i < 26 ? String.fromCharCode(65 + i) : `A${i - 25}`))
  }
  if (type === 'DIP_SWITCH') return firstFree((i) => (i < 16 ? String.fromCharCode(75 + i) : `K${i - 15}`))
  if (type === 'LED') return firstFree((i) => `S${i + 1}`)
  if (type === 'LED_BAR') return firstFree((i) => (i === 0 ? 'Y' : `Y${i + 1}`))
  if (type === 'DISPLAY') return firstFree((i) => `D${i + 1}`)
  if (type === 'PROBE') return firstFree((i) => `P${i + 1}`)
  if (type === 'CLOCK') return firstFree((i) => `CLK${i + 1}`)
  if (type === 'COUNTER') return firstFree((i) => `CT${i + 1}`)
  if (isSeq(type)) return firstFree((i) => `FF${i + 1}`)
  if (type === 'LABEL') return 'Texto'
  return undefined
}

/** Abas da paleta. */
export type AbaPaleta = 'ENTRADAS' | 'PORTAS' | 'MEMORIA' | 'SAIDAS' | 'CIS'

interface Snapshot {
  components: CircuitComponent[]
  wires: Wire[]
}

const HISTORY_MAX = 50
// Teto do circuito, sem contar o recuo do arquivo salvo: o maior exemplo tem ~3 KB; 8 milhões de caracteres sobram para
// dezenas de milhares de peças e barram arquivo errado ou malicioso antes do JSON.parse. O Salvar e o salvamento
// automático usam o mesmo teto: o que se salva abre de novo.
export const MAX_JSON_CHARS = 8_000_000
const AUTOSAVE_KEY = 'simulador-portas:autosave'
export const COPIAS_RECUPERADAS_KEY = 'simulador-portas:copias-recuperadas'
/** O armazenamento do navegador, ou null quando ele falta ou a política do site o bloqueia (aí até ler lança). */
function armazenamentoAcessivel(): Storage | null {
  try {
    if (typeof localStorage === 'undefined') return null
    localStorage.getItem(AUTOSAVE_KEY)
    return localStorage
  } catch {
    return null
  }
}
let revisaoAutosave = 0
/**
 * Duas abas do mesmo circuito (revisão da 2.1.2, Ordem 23): a aba que acha a cópia automática mudada por outra não a
 * sobrescreve; guarda a própria versão nesta chave + um id da aba, e a abertura seguinte pergunta qual continuar.
 */
export const AUTOSAVE_ABA_PREFIXO = 'simulador-portas:autosave-aba:'
const AVISO_OUTRA_ABA = 'Este circuito também foi gravado em outra aba. Para não apagar o que ela guardou, esta aba ' +
  'passa a guardar as mudanças à parte; ao reabrir, a Bancada pergunta qual versão continuar.'
/** O texto da cópia automática que esta aba leu ao abrir ou gravou por último. */
let conhecidoNoLocal: string | null = null
/** Cópias de outras abas lidas ao abrir: saem depois que a cópia automática for gravada (já houve a escolha). */
let abasLidas: { chave: string; texto: string }[] = []
/** Versões que a pessoa não escolheu na pergunta: vão para as guardadas antes que a gravação passe por cima (F5-02). */
let versoesPreteridas: string[] = []
/** Onde fica guardado um salvamento que não pôde ser aberto, para não ser sobrescrito na primeira edição. */
export const AUTOSAVE_RECUSADO_KEY = 'simulador-portas:autosave-recusado'
/** Todas as cópias recusadas, em lista e sem repetir: uma abertura não apaga a cópia guardada por outra. */
export const AUTOSAVE_RECUSADOS_KEY = 'simulador-portas:autosave-recusados'
const SHOW_NAMES_KEY = 'simulador-portas:nomes'

/**
 * Quantos passos curtos o relógio usa, no máximo, para recuperar um atraso: cerca de 100 s num CLOCK de 1 Hz e 10 s
 * num de 10 Hz, com custo de tela limitado. O que passar disso (computador suspenso) anda num salto só, com aviso.
 */
const MAX_PASSOS_ATRASO = 400
/** Tempo virtual (clockMs) até o qual o aviso de salto do relógio fica na tela. */
let avisoRelogioAte = 0

/**
 * Quantas trocas houve entre dois momentos do tempo virtual, com `porSegundo` trocas por segundo. O nível de um CLOCK e a
 * contagem de um COUNTER saem sempre do valor de agora mais as trocas que passaram, nunca de uma conta desde o começo: assim
 * mudar a frequência, desfazer ou abrir um arquivo não muda o que já aconteceu nem dá uma borda a mais num flip-flop.
 */
function trocas(deMs: number, ateMs: number, porSegundo: number): number {
  // a folga absorve o arredondamento: meio período exato é sempre uma troca
  const ate = (ms: number) => Math.floor((ms / 1000) * porSegundo + 1e-6)
  return ate(ateMs) - ate(deMs)
}

/** Um passo do tempo virtual: nível de cada CLOCK e contagem de cada COUNTER em clockMs + deltaMs. */
function avancar(s: CircuitStore, deltaMs: number): Partial<CircuitStore> {
  const clockMs = s.clockMs + deltaMs
  let changed = false
  const components = s.components.map((c) => {
    if (c.type !== 'COUNTER' && c.type !== 'CLOCK') return c
    const freq = c.freq ?? 1
    if (c.type === 'COUNTER') {
      // conta um a cada período e volta a 0 depois do último valor
      const n = ((c.contagem ?? 0) + trocas(s.clockMs, clockMs, freq)) % 2 ** bitsDe(c)
      if (n === (c.contagem ?? 0)) return c
      changed = true
      return { ...c, contagem: n }
    }
    if (trocas(s.clockMs, clockMs, freq * 2) % 2 === 0) return c
    changed = true
    return { ...c, state: c.state === 1 ? 0 : 1 }
  }) as CircuitComponent[]
  return changed ? { clockMs, components } : { clockMs }
}

/** Um CLOCK ou COUNTER novo entra no passo do que já estiver na mesma frequência: os dois andam juntos. */
function noPassoDosOutros(components: CircuitComponent[], type: 'CLOCK' | 'COUNTER'): Partial<CircuitComponent> {
  const outro = components.find((c) => c.type === type && (c.freq ?? 1) === 1)
  return type === 'CLOCK' ? { freq: 1, state: outro?.state ?? 0 } : { bits: 2, freq: 1, contagem: (outro?.contagem ?? 0) % 4 }
}

/** A camada nativa entrega os bytes de todas as cópias; a página decide qual circuito é válido e mais novo. */
interface ProgramaWindows {
  __BANCADA_CIRCUITO__?: string
  __BANCADA_CIRCUITO_HORA__?: number
  __BANCADA_PERGUNTAR_MIGRACAO__?: boolean
  __BANCADA_REVISOES_REINICIADAS__?: { original: string; envelope: string }[]
  /** O arquivo principal existe e não pôde ser lido (estragado, ou preso por outro programa). */
  __BANCADA_PRINCIPAL_PULADA__?: boolean
  /** Alguma cópia do programa estava presa por outro programa e não foi lida: pode ser mais nova que a aberta. */
  __BANCADA_COPIA_PRESA__?: boolean
  /** Há cópia cortada fora do principal: só importa se nada mais abrir. */
  __BANCADA_COPIA_CORTADA__?: boolean
  /** A marca deste computador e desta pasta (linhagem.ts). */
  __BANCADA_LUGAR__?: string
  /** O que já há em `copias-preservadas`: nada sai de lá sozinho. */
  __BANCADA_PRESERVADAS__?: { arquivos: number; bytes: number }
  __BANCADA_RESERVAS__?: { texto: string; hora?: number; origem?: string }[]
  __TAURI__?: { core: { invoke: (comando: string, args?: Record<string, unknown>) => Promise<unknown> } }
}
export const programa = (): ProgramaWindows => (typeof window === 'undefined' ? {} : (window as ProgramaWindows))
interface MetadadosSalvamento { hora: number; revisao: number }

/** Espaço limitado para os dois inteiros e a chave do envelope, sem reduzir o teto do circuito. */
const MAX_METADADOS_CHARS = 128
/** Duas listas de 24 aberturas, com folga (linhagem.ts). */
const MAX_LINHAGEM_CHARS = 4096
const ERRO_TAMANHO = 'Arquivo grande demais para ser um circuito (limite de 8 milhões de caracteres).'
type CircuitoGuardado = Circuit & { salvamento?: MetadadosSalvamento; linhagem?: Linhagem }
function lerDadosCircuito(texto: string): CircuitoGuardado {
  // o Salvar grava com recuo: num arquivo grande, conta só o que não é espaço, sem fazer o JSON.parse de um enorme
  let tamanho = texto.length
  if (tamanho > MAX_JSON_CHARS * 4) throw new Error(ERRO_TAMANHO)
  if (tamanho > MAX_JSON_CHARS) tamanho = texto.replace(/\s+/g, '').length
  if (tamanho > MAX_JSON_CHARS + MAX_METADADOS_CHARS + MAX_LINHAGEM_CHARS ||
      (tamanho > MAX_JSON_CHARS && !texto.includes('"salvamento"'))) throw new Error(ERRO_TAMANHO)
  const data = JSON.parse(texto) as CircuitoGuardado
  if (!data || !Array.isArray(data.components) || !Array.isArray(data.wires)) {
    throw new Error('Arquivo inválido: faltam "components" e "wires".')
  }
  const acrescimo = data.salvamento === undefined ? 0 : JSON.stringify({ salvamento: data.salvamento }).length - 1
  const daLinhagem = data.linhagem === undefined ? 0 : JSON.stringify({ linhagem: data.linhagem }).length - 1
  if (acrescimo > MAX_METADADOS_CHARS || daLinhagem > MAX_LINHAGEM_CHARS || tamanho - acrescimo - daLinhagem > MAX_JSON_CHARS) {
    throw new Error(ERRO_TAMANHO)
  }
  const meta = data.salvamento
  if (meta !== undefined && (!meta || !Number.isSafeInteger(meta.hora) || meta.hora < 0 ||
      !Number.isSafeInteger(meta.revisao) || meta.revisao < 0)) throw new Error('Arquivo inválido: metadados de salvamento.')
  return data
}

export interface CopiaRecuperacao {
  origem: string
  hora: number
  componentes: number
  fios: number
}
interface PlanoMigracao {
  texto: string
  copias: { original: string; envelope: string }[]
  reiniciarRevisao: boolean
}
interface CandidatoRecuperacao {
  nativa: boolean
  aba?: string
  texto: string
  data: CircuitoGuardado
  origem: string
  hora: number
}
let copiasRecuperacao: CandidatoRecuperacao[] = []
let opcoesRecuperacao: CopiaRecuperacao[] | null = null
let precisaMigrar = false
let reiniciarRevisao = false
let corrigirLocalReiniciado = false
const AVISO_CONTAGEM = 'O contador de salvamentos atingiu o limite. As cópias serão preservadas e a contagem recomeçará em 1.'
const AVISO_CONTAGEM_REINICIADA = 'Contagem de salvamentos reiniciada; as versões anteriores foram preservadas.'

/** As propriedades podem vir em outra ordem sem mudar o conteúdo do circuito. */
function conteudoCanonico(valor: unknown): unknown {
  if (Array.isArray(valor)) return valor.map(conteudoCanonico)
  if (valor && typeof valor === 'object') return Object.fromEntries(
    Object.entries(valor).sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([k, v]) => [k, conteudoCanonico(v)]))
  return valor
}
const conteudoDe = (c: Pick<Circuit, 'components' | 'wires'>) =>
  JSON.stringify(conteudoCanonico({ components: c.components, wires: c.wires }))
/** O id desta abertura, com relógio e sorteio: não se repete em outra pasta nem em outro computador. */
const novoId = () => Date.now().toString(36) + '-' + Array.from({ length: 2 }, () => Math.random().toString(36).slice(2, 10)).join('')
/** A linha desta abertura (linhagem.ts): cada gravação avança `n`. */
/** Onde esta cópia do programa guarda as coisas. No navegador, o armazenamento não sai do lugar sozinho. */
const lugar = () => programa().__BANCADA_LUGAR__ ?? (programa().__TAURI__ ? '' : 'navegador')
let linha: Linhagem = novaLinha(novoId(), undefined, [], false, lugar())
let abriuSemLer = false
const comparavel = (c: CandidatoRecuperacao) => ({ copia: c, texto: c.texto, conteudo: conteudoDe(c.data), hora: c.hora,
  revisao: c.data.salvamento?.revisao, linhagem: lerLinhagem(c.data.linhagem, lugar()), separada: c.aba !== undefined,
  daJanela: !c.nativa && c.aba === undefined })
const seguirDe = (aberta: CandidatoRecuperacao | undefined) => {
  linha = novaLinha(novoId(), aberta && comparavel(aberta), copiasRecuperacao.map(comparavel), abriuSemLer, lugar())
}
const horaInformativa = (hora: number | undefined) => Number.isSafeInteger(hora) && hora! >= 0 ? hora! : 0

/**
 * Circuito como a cópia automática o traz para a bancada. Ela não guarda o nível do CLOCK nem a contagem (ver
 * `textoDoAutosave`), que recomeçam em 0: o último nível visto por cada flip-flop também sai, senão um clock fechado em 1
 * viraria uma borda de descida ao reabrir, e a memória mudaria sozinha.
 */
function daCopiaAutomatica(data: Circuit): Snapshot {
  const semNivel = data.components.some((c) =>
    (c.type === 'CLOCK' && c.state === undefined) || (c.type === 'COUNTER' && c.contagem === undefined))
  if (!semNivel) return { components: data.components, wires: data.wires }
  return {
    components: data.components.map((c) => {
      if (c.clkVisto === undefined && c.clksVistos === undefined) return c
      const copia = { ...c }
      delete copia.clkVisto
      delete copia.clksVistos
      return copia
    }),
    wires: data.wires,
  }
}

/** Faz as contas que a tela faz ao abrir. Um circuito que as quebre não entra na bancada; devolve o motivo, ou null. */
function quebraASimulacao(data: Circuit): string | null {
  try {
    const { components } = assentar(data.components, data.wires)
    simulate(components, data.wires)
    propagationLevels(components, data.wires)
    return null
  } catch (e) {
    return `Não foi possível simular este circuito: ${String(e instanceof Error ? e.message : e)}`
  }
}

/** Marcada pela tela de erro: a abertura seguinte deixa todas as cópias guardadas e começa com a bancada vazia. */
export const ABRIR_VAZIA_KEY = 'bancada-livre:abrir-vazia'
function pediramBancadaVazia(): boolean {
  try {
    if (sessionStorage.getItem(ABRIR_VAZIA_KEY) !== '1') return false
    sessionStorage.removeItem(ABRIR_VAZIA_KEY)
    return true
  } catch {
    return false
  }
}
const AVISO_ABRIU_VAZIA = 'O circuito guardado automaticamente não pôde ser aberto, e a bancada começou vazia. '
const AVISO_ABRIU_ANTERIOR = 'A cópia mais nova do circuito não pôde ser aberta, e a bancada abriu uma anterior: ' +
  'confira as últimas mudanças. '
const AVISO_AINDA_PRESA = 'Uma cópia segue presa por outro programa e não foi lida: ela continua guardada neste computador.'
const AVISO_PRESA_NA_PERGUNTA = 'Além destas, há uma cópia do circuito presa por outro programa, que não pôde ser lida e não aparece ' +
  'na lista. Ela não foi apagada e continua guardada neste computador.'
const AVISO_CORTADA_NA_PERGUNTA = 'Além destas, há uma cópia do circuito que não pôde ser aberta. '
const quando = (hora: number) => hora > 0 && Number.isFinite(new Date(hora).getTime())
  ? `de ${new Date(hora).toLocaleString('pt-BR')}` : 'sem data'
const avisoCopiaPresa = (aberta: number) => `A bancada abriu o circuito ${quando(aberta)}. Uma cópia do circuito estava presa por ` +
  'outro programa e não foi lida ao abrir: confira as últimas mudanças. Ela não foi apagada e continua guardada neste computador.'
/** As duas versões, com a data de cada uma, e onde está a que não abriu. */
function avisoOutraVersao(aberta: CandidatoRecuperacao, outras: CandidatoRecuperacao[], onde: string) {
  const outra = [...outras].sort((a, b) => b.hora - a.hora)[0]
  const revisao = (c: CandidatoRecuperacao) => c.data.salvamento?.revisao ?? 0
  const maisNova = outra.hora > aberta.hora && revisao(outra) > revisao(aberta)
  return `A bancada abriu o circuito ${quando(aberta.hora)}. ` +
    (outras.length === 1 ? `Há outra versão, ${quando(outra.hora)}, que` : `Há outras ${outras.length} versões. A mais nova, ${quando(outra.hora)},`) +
    (comparavel(aberta).linhagem?.semLer ? ' antes estava presa por outro programa. ' : ' não é a continuação desta. ') +
    (maisNova ? 'Ela é mais nova que a que abriu: confira se não é a que você quer. ' : '') + onde
}
const FICOU_GUARDADA = 'A cópia que não abriu ficou guardada neste computador.'
const NAO_COUBE = 'Não foi possível guardar à parte a cópia que não abriu: a próxima gravação automática passa por cima dela.'
let avisoAoAbrir = ''
/** Cópias do programa que a página recusou: vão com a primeira gravação, para o programa guardar os bytes antes. */
let recusadasDoPrograma: string[] = []

/** Com legado divergente, o Rust pode autorizar o principal válido; nos demais casos a pessoa escolhe. */
function loadAutosave(): Snapshot {
  const empty: Snapshot = { components: [], wires: [] }
  const recusados: { texto: string; motivo: string }[] = []
  let local: string | null = null
  let horaLocal = 0
  const deAbas: { chave: string; texto: string }[] = []
  try {
    if (typeof localStorage !== 'undefined') {
      local = localStorage.getItem(AUTOSAVE_KEY)
      conhecidoNoLocal = local
      horaLocal = Number(localStorage.getItem(AUTOSAVE_KEY + '-hora'))
      for (let i = 0; i < localStorage.length; i++) {
        const chave = localStorage.key(i)
        const texto = chave?.startsWith(AUTOSAVE_ABA_PREFIXO) ? localStorage.getItem(chave) : null
        if (chave && texto) deAbas.push({ chave, texto })
      }
    }
  } catch (e) {
    console.warn('Bancada Livre: não foi possível ler o armazenamento do navegador; tentando as cópias do programa.', e)
  }
  const p = programa()
  const lista: { texto: string; origem: string; hora?: number; nativa: boolean; aba?: string }[] = []
  if (typeof p.__BANCADA_CIRCUITO__ === 'string' && p.__BANCADA_CIRCUITO__) {
    lista.push({ texto: p.__BANCADA_CIRCUITO__, origem: 'Arquivo principal do programa', hora: p.__BANCADA_CIRCUITO_HORA__, nativa: true })
  }
  for (const [i, r] of (p.__BANCADA_RESERVAS__ ?? []).entries()) if (typeof r?.texto === 'string') {
    lista.push({ texto: r.texto, origem: r.origem || `Cópia do programa ${i + 2}`, hora: r.hora, nativa: true })
  }
  if (local) lista.push({ texto: local, origem: 'Armazenamento do navegador', hora: horaLocal, nativa: false })
  for (const { chave, texto } of deAbas) {
    lista.push({ texto, origem: 'Salvamento de outra aba do navegador', nativa: false, aba: chave })
  }
  const validos: CandidatoRecuperacao[] = []
  let temAba = false
  const vazia = pediramBancadaVazia()
  for (const candidato of lista) {
    const { aba } = candidato
    try {
      let data = lerDadosCircuito(candidato.texto)
      const err = validateCircuit(data) ?? (vazia ? 'a pessoa pediu a bancada vazia' : quebraASimulacao(data))
      if (err) throw new Error(err)
      if (!candidato.nativa) {
        // O registro durável distingue uma revisão aposentada de uma cópia realmente mais nova.
        for (const registro of p.__BANCADA_REVISOES_REINICIADAS__ ?? []) {
          if (registro.original !== candidato.texto) continue
          try {
            const convertida = lerDadosCircuito(registro.envelope)
            if (validateCircuit(convertida) || convertida.salvamento?.revisao !== 0 ||
                JSON.stringify(conteudoCanonico({ components: data.components, wires: data.wires })) !==
                JSON.stringify(conteudoCanonico({ components: convertida.components, wires: convertida.wires }))) continue
            data = convertida
            corrigirLocalReiniciado = true
            break
          } catch { /* Registro incompleto não muda a cópia original. */ }
        }
      }
      revisaoAutosave = Math.max(revisaoAutosave, data.salvamento?.revisao ?? 0)
      validos.push({ ...candidato, data, hora: data.salvamento?.hora ?? horaInformativa(candidato.hora) })
      if (aba) { abasLidas.push({ chave: aba, texto: candidato.texto }); temAba = true }
    } catch (e) {
      recusados.push({ texto: candidato.texto, motivo: String(e) })
      if (candidato.nativa) recusadasDoPrograma.push(candidato.texto)
    }
  }
  copiasRecuperacao = validos
  // antes de qualquer saída, também a que vai direto para a pergunta de recuperação
  // as do programa são guardadas por ele antes da primeira gravação, que não acontece sem isso
  const guardou = !recusados.length || guardarRecusados(recusados) ||
    recusados.every(r => lista.some(c => c.nativa && c.texto === r.texto))
  const destino = guardou ? FICOU_GUARDADA : NAO_COUBE
  // a cópia principal é a do arquivo, no programa, e a do navegador, no HTML
  const noPrograma = p.__TAURI__ !== undefined || p.__BANCADA_CIRCUITO__ !== undefined
  const principalPerdida = p.__BANCADA_PRINCIPAL_PULADA__ === true ||
    recusados.some(r => r.texto === (noPrograma ? p.__BANCADA_CIRCUITO__ : local))
  const temLegado = validos.some(c => c.data.salvamento === undefined)
  reiniciarRevisao = revisaoAutosave === Number.MAX_SAFE_INTEGER
  precisaMigrar = temLegado || reiniciarRevisao
  abriuSemLer = p.__BANCADA_COPIA_PRESA__ === true
  const copias = validos.map(comparavel)
  // formato antigo, sem revisão, ainda na frente: o Rust diz se o principal pode abrir sem pergunta (regra de 30/10/2026)
  const plano = planejar(copias, p.__BANCADA_PERGUNTAR_MIGRACAO__ === false && !temAba && temLegado
    ? copias.find(c => c.copia.nativa && c.texto === p.__BANCADA_CIRCUITO__) : undefined)
  if (plano.perguntar.length) {
    // os índices da pergunta são os da lista: as opções vêm primeiro
    const opcoes = plano.perguntar.map(c => c.copia)
    copiasRecuperacao = [...opcoes, ...validos.filter(c => !opcoes.includes(c))]
    opcoesRecuperacao = opcoes.map(c => ({
      origem: c.origem, hora: c.hora, componentes: c.data.components.length, fios: c.data.wires.length,
    }))
    if (abriuSemLer) avisoAoAbrir = AVISO_PRESA_NA_PERGUNTA
    else if (principalPerdida) avisoAoAbrir = AVISO_CORTADA_NA_PERGUNTA + destino
    return empty
  }
  if (!plano.abre) {
    seguirDe(undefined)
    if (recusados.length || principalPerdida || abriuSemLer || p.__BANCADA_COPIA_CORTADA__) avisoAoAbrir = AVISO_ABRIU_VAZIA + destino
    return empty
  }
  const aberta = plano.abre.copia, escolha = aberta.data
  seguirDe(aberta)
  const onde = guardarVersoes(plano)
  const outras = plano.guardar.filter(g => g.avisar).map(g => g.copia.copia)
  if (outras.length) {
    avisoAoAbrir = avisoOutraVersao(aberta, outras, onde) + (abriuSemLer ? ' ' + AVISO_AINDA_PRESA : '')
  } else if (abriuSemLer) {
    avisoAoAbrir = avisoCopiaPresa(aberta.hora)
  } else if (principalPerdida && !(noPrograma && validos.some(c => !c.nativa && c.data === escolha))) {
    // no programa, a cópia do navegador é tão nova quanto a do arquivo: aberta ela, nada ficou para trás
    avisoAoAbrir = AVISO_ABRIU_ANTERIOR + destino
  }
  bumpCounter([...escolha.components.map((c) => c.id), ...escolha.wires.map((w) => w.id)])
  return daCopiaAutomatica(escolha)
}

/**
 * Guarda o que o plano manda guardar, antes que a gravação passe por cima: a lista do navegador (Versões guardadas) recebe as que
 * a pessoa precisa conhecer e as que só existem no navegador; as do programa, e a da janela, vão também com a primeira gravação,
 * para o Rust pôr em `copias-preservadas`. Devolve onde achá-las.
 */
function guardarVersoes(plano: Plano<ReturnType<typeof comparavel>>): string {
  const noPrograma = programa().__TAURI__ !== undefined
  if (noPrograma) recusadasDoPrograma.push(...plano.guardar.map(g => g.copia.texto))
  const naLista = plano.guardar.filter(g => g.avisar || !g.copia.copia.nativa).map(g => g.copia)
  const local = armazenamentoAcessivel()
  try {
    if (local) {
      if (naLista.length) acrescentarNaLista(local, COPIAS_RECUPERADAS_KEY, naLista.map(c => c.texto))
      return 'Para abrir a outra: Sobre, Versões guardadas.'
    }
  } catch (e) {
    console.warn('Bancada Livre: a outra versão não coube no armazenamento do navegador.', e)
    // a que só existe no navegador precisa ser guardada antes que a gravação passe por cima dela
    versoesPreteridas = naLista.filter(c => !c.copia.nativa).map(c => c.texto)
  }
  return 'A outra fica guardada na pasta copias-preservadas do programa.'
}

/**
 * Salvamentos automáticos que não abriram: guarda à parte e avisa no console, em vez de perder em silêncio. A lista
 * soma as cópias de todas as aberturas (sem repetir); a chave antiga fica com a mais recente. `true`: a lista guardou
 * todas (quem avisa a pessoa só pode prometer isso então, F5-03).
 */
function guardarRecusados(lista: { texto: string; motivo: string }[]): boolean {
  for (const r of lista) console.warn(`Bancada Livre: o circuito salvo não pôde ser aberto (${r.motivo}).`)
  let guardou = false
  try {
    acrescentarNaLista(localStorage, AUTOSAVE_RECUSADOS_KEY, lista.map(r => r.texto))
    guardou = true
    localStorage.setItem(AUTOSAVE_RECUSADO_KEY, lista[lista.length - 1].texto)
  } catch (e) {
    console.warn('Bancada Livre: não foi possível guardar a cópia do circuito salvo.', e)
  }
  return guardou
}

/** Lista de cópias do armazenamento do navegador; um valor que não seja lista entra inteiro, como uma cópia. */
function lerLista(local: Storage, chave: string): string[] {
  const salvo = local.getItem(chave)
  if (!salvo) return []
  try {
    const lista: unknown = JSON.parse(salvo)
    return Array.isArray(lista) && lista.every(c => typeof c === 'string') ? lista : [salvo]
  } catch { return [salvo] }
}
/** Soma cópias à lista, sem repetir. Lança se não couber, e a lista de antes fica como estava. */
function acrescentarNaLista(local: Storage, chave: string, textos: string[]) {
  local.setItem(chave, JSON.stringify([...new Set([...lerLista(local, chave), ...textos])]))
}

/** As versões guardadas em `copias-recuperadas` que ainda abrem, da mais nova para a mais antiga. */
function lerVersoesGuardadas() {
  const local = armazenamentoAcessivel()
  return (local ? lerLista(local, COPIAS_RECUPERADAS_KEY) : []).flatMap((texto) => {
    try {
      const data = lerDadosCircuito(texto)
      return validateCircuit(data) ?? quebraASimulacao(data) ? [] : [{ texto, data, hora: data.salvamento?.hora ?? 0 }]
    } catch { return [] }
  }).sort((a, b) => b.hora - a.hora)
}
/** Tira da lista do navegador uma das `versoesGuardadas`: só a pessoa decide, e a lista nunca encolhe sozinha. */
export function apagarVersaoGuardada(indice: number) {
  const local = armazenamentoAcessivel(), versao = lerVersoesGuardadas()[indice]
  if (!local || !versao) throw new Error('Escolha uma das versões guardadas.')
  local.setItem(COPIAS_RECUPERADAS_KEY, JSON.stringify(lerLista(local, COPIAS_RECUPERADAS_KEY).filter((t) => t !== versao.texto)))
}
/** A partir daqui a janela Sobre avisa que há muita coisa guardada. O navegador guarda uns 5 milhões de caracteres ao todo. */
const MUITO_NO_NAVEGADOR = 2_000_000
const MUITO_NA_PASTA = { arquivos: 200, bytes: 50_000_000 }
export function espacoDasGuardadas() {
  const local = armazenamentoAcessivel(), pasta = programa().__BANCADA_PRESERVADAS__
  const navegador = local ? (local.getItem(COPIAS_RECUPERADAS_KEY)?.length ?? 0) : 0
  return { navegador, pasta, muito: navegador > MUITO_NO_NAVEGADOR ||
    (!!pasta && (pasta.arquivos > MUITO_NA_PASTA.arquivos || pasta.bytes > MUITO_NA_PASTA.bytes)) }
}
export const versoesGuardadas = (): CopiaRecuperacao[] => lerVersoesGuardadas().map(({ data, hora }) => ({
  origem: 'Versão guardada', hora, componentes: data.components.length, fios: data.wires.length }))

function loadShowNames(): boolean {
  try {
    return typeof localStorage === 'undefined' || localStorage.getItem(SHOW_NAMES_KEY) !== '0'
  } catch {
    return true
  }
}

const initial = loadAutosave()

export interface CircuitStore {
  recuperacao: CopiaRecuperacao[] | null
  avisoRecuperacao: string
  escolherRecuperacao: (indice: number) => void
  /** Põe na bancada uma das `versoesGuardadas` (o Desfazer volta). */
  abrirVersaoGuardada: (indice: number) => void
  components: CircuitComponent[]
  wires: Wire[]
  selectedId: string | null
  past: Snapshot[]
  future: Snapshot[]
  clockRunning: boolean
  /** Algum flip-flop ou trava não parou de mudar no último assentamento e ficou indefinido. */
  oscilando: boolean
  /** Texto do aviso quando o salvamento automático falha (vazio quando está gravando normalmente). */
  falhaSalvamento: string
  /** Aviso de que o relógio pulou um atraso grande sem passar borda a borda (vazio quando não pulou). */
  avisoRelogio: string
  clockMs: number
  /** Mostrar o nome do tipo sob cada porta na bancada. */
  showNames: boolean
  /** Conta os circuitos carregados (exemplo ou arquivo): a bancada se enquadra a cada um. */
  carregamentos: number
  /** Tabela-verdade do circuito numa janela flutuante, fora do painel lateral. */
  tabelaSolta: boolean
  /** Linha do tempo dos sinais aberta: enquanto aberta, cada mudança vira uma amostra. */
  linhaAtiva: boolean
  linhaDoTempo: Amostra[]
  /** Mapa de Karnaugh aberto e qual saída ele mostra (posição entre as saídas de 0 ou 1). */
  karnaughAberto: boolean
  karnaughSaida: number
  /** Tabela-verdade esperada, lida de CSV, para conferir o circuito (não vai no arquivo salvo). */
  gabarito: Gabarito | null
  /** Componente aberto na janela de edição (duplo clique), ou null. */
  editandoId: string | null
  /** Aba aberta na paleta. */
  abaPaleta: AbaPaleta
  setAbaPaleta: (aba: AbaPaleta) => void
  /** Modo passo a passo: ligado ou não, e o nível da onda de propagação mostrado. */
  passo: { ativo: boolean; nivel: number }
  setPasso: (passo: { ativo: boolean; nivel: number }) => void
  editar: (id: string | null) => void
  setTabelaSolta: (v: boolean) => void
  setLinhaAtiva: (v: boolean) => void
  limparLinhaDoTempo: () => void
  setKarnaugh: (aberto: boolean, saida?: number) => void
  setGabarito: (g: Gabarito | null) => void
  setShowNames: (v: boolean) => void

  /** Registra o estado atual no histórico antes de uma mutação estrutural. */
  checkpoint: (tag?: string) => void
  undo: () => void
  redo: () => void

  addComponent: (type: ComponentType, x: number, y: number, chip?: ChipId) => void
  /** Guia de CIs: chip aberto (null = fechado). */
  guideChip: ChipId | null
  openGuide: (chip: ChipId) => void
  closeGuide: () => void
  moveComponent: (id: string, x: number, y: number) => void
  toggleSwitch: (id: string) => void
  setPressed: (id: string, pressed: boolean) => void
  /** Liga ou desliga a posição `i` (0 = a de cima) do banco de chaves. */
  toggleChave: (id: string, i: number) => void
  /** Muda o banco de chaves ou a barra de LEDs para 4 ou 8 posições, tirando os fios das que somem. */
  setBits: (id: string, n: number) => void
  setGateInputs: (id: string, n: number) => void
  setDisplayMode: (id: string, mode: DisplayMode) => void
  /** Cor do LED; azul (o padrão) tira o campo do arquivo. */
  setCorLed: (id: string, cor: CorLed) => void
  /** Estado guardado de um flip-flop ou trava (como ligar o circuito já com um valor). */
  setEstadoMemoria: (id: string, q: 0 | 1) => void
  /** Espelha o desenho (entradas à direita, saída à esquerda), ou desfaz o espelho. */
  espelhar: (id: string) => void
  /** Gira 90 graus no sentido horário (0, 90, 180, 270 e volta). */
  girar: (id: string) => void
  setClockFreq: (id: string, hz: number) => void
  setLabel: (id: string, label: string) => void
  connect: (from: PinRef, to: PinRef) => void
  select: (id: string | null) => void
  deleteSelected: () => void
  clearAll: () => void
  applyInputs: (states: Map<string, 0 | 1>) => void

  setClockRunning: (running: boolean) => void
  tickClocks: (deltaMs: number) => void
  stepClock: () => void

  loadCircuit: (components: CircuitComponent[], wires: Wire[]) => void
  toJSON: () => string
  loadJSON: (text: string) => string | null
}

/**
 * O tempo está passando: há CLOCK ou contador na bancada e o relógio não está pausado. O botão sozinho (`clockRunning`) nasce
 * ligado e não diz nada num circuito sem relógio, onde nem aparece para a pessoa pausar.
 */
export const relogioRodando = (s: Pick<CircuitStore, 'components' | 'clockRunning'>) =>
  s.clockRunning && temRelogio(s.components)

export const useCircuit = create<CircuitStore>()((set, get) => ({
  recuperacao: opcoesRecuperacao,
  avisoRecuperacao: reiniciarRevisao ? AVISO_CONTAGEM : avisoAoAbrir,
  escolherRecuperacao: (indice) => {
    if (!Number.isInteger(indice) || !get().recuperacao?.[indice]) {
      throw new Error('Escolha uma das versões apresentadas.')
    }
    const { data } = copiasRecuperacao[indice]
    const copias = copiasRecuperacao.map(comparavel)
    guardarVersoes(repartir(copias, copias[indice]))
    seguirDe(copiasRecuperacao[indice])
    bumpCounter([...data.components.map(c => c.id), ...data.wires.map(w => w.id)])
    set(s => ({ ...daCopiaAutomatica(data), recuperacao: null,
      past: [], future: [], selectedId: null, carregamentos: s.carregamentos + 1 }))
  },
  abrirVersaoGuardada: (indice) => {
    const versao = lerVersoesGuardadas()[indice]
    if (get().recuperacao || !versao) throw new Error('Escolha uma das versões guardadas.')
    const { components, wires } = daCopiaAutomatica(versao.data)
    get().loadCircuit(components, wires)
  },
  components: initial.components,
  wires: initial.wires,
  selectedId: null,
  past: [],
  future: [],
  clockRunning: true,
  oscilando: false,
  falhaSalvamento: '',
  avisoRelogio: '',
  clockMs: 0,
  showNames: loadShowNames(),
  carregamentos: 0,
  tabelaSolta: false,
  linhaAtiva: false,
  linhaDoTempo: [],
  karnaughAberto: false,
  karnaughSaida: 0,
  gabarito: null,
  editandoId: null,
  abaPaleta: 'ENTRADAS',
  setAbaPaleta: (aba) => set({ abaPaleta: aba }),
  passo: { ativo: false, nivel: 0 },
  setPasso: (passo) => set({ passo }),
  editar: (id) => set(id ? { editandoId: id, selectedId: id } : { editandoId: null }),
  setTabelaSolta: (v) => set({ tabelaSolta: v }),
  // ao abrir, começa do momento atual; fechar guarda o que foi visto até lá
  setLinhaAtiva: (v) =>
    set((s) => ({
      linhaAtiva: v,
      linhaDoTempo: v && !s.linhaAtiva ? [amostrar(s.components, s.wires)] : s.linhaDoTempo,
    })),
  limparLinhaDoTempo: () => set((s) => ({ linhaDoTempo: [amostrar(s.components, s.wires)] })),
  setGabarito: (g) => set({ gabarito: g }),
  setKarnaugh: (aberto, saida) => set((s) => ({ karnaughAberto: aberto, karnaughSaida: saida ?? s.karnaughSaida })),

  setShowNames: (v) => {
    try {
      localStorage.setItem(SHOW_NAMES_KEY, v ? '1' : '0')
    } catch {
      /* modo privado/quota */
    }
    set({ showNames: v })
  },

  checkpoint: (tag) => {
    const now = Date.now()
    if (tag && tag === lastTag && now - lastTagAt < COALESCE_MS) {
      lastTagAt = now
      return
    }
    lastTag = tag ?? null
    lastTagAt = now
    set((s) => ({
      past: [...s.past.slice(-(HISTORY_MAX - 1)), { components: s.components, wires: s.wires }],
      future: [],
    }))
  },

  undo: () =>
    set((s) => {
      const prev = s.past[s.past.length - 1]
      if (!prev) return s
      lastTag = null
      return {
        past: s.past.slice(0, -1),
        future: [...s.future, { components: s.components, wires: s.wires }],
        components: prev.components,
        wires: prev.wires,
        selectedId: null,
      }
    }),

  redo: () =>
    set((s) => {
      const next = s.future[s.future.length - 1]
      if (!next) return s
      lastTag = null
      return {
        future: s.future.slice(0, -1),
        past: [...s.past, { components: s.components, wires: s.wires }],
        components: next.components,
        wires: next.wires,
        selectedId: null,
      }
    }),

  guideChip: null,
  openGuide: (chip) => set({ guideChip: chip }),
  closeGuide: () => set({ guideChip: null }),

  addComponent: (type, x, y, chip) => {
    x = limitarPosicao(x)
    y = limitarPosicao(y)
    get().checkpoint()
    set((s) => ({
      components: [
        ...s.components,
        {
          id: nid('c'),
          type,
          x,
          y,
          label: autoLabel(s.components, type),
          ...(type === 'SWITCH' || type === 'PUSH_BUTTON' || type === 'CLOCK'
            ? { state: 0 as const }
            : {}),
          ...(isGate(type) && !entradaUnica(type) ? { inputs: 2 } : {}),
          ...(type === 'DISPLAY' ? { mode: 'bcd' as const } : {}),
          ...(type === 'DIP_SWITCH' ? { bits: 4, estados: [0, 0, 0, 0] as (0 | 1)[] } : {}),
          ...(type === 'LED_BAR' ? { bits: 4 } : {}),
          ...(type === 'CLOCK' || type === 'COUNTER' ? noPassoDosOutros(s.components, type) : {}),
          ...(type === 'IC' ? { chip: chip ?? '7400' } : {}),
        },
      ],
    }))
  },

  moveComponent: (id, x, y) =>
    set((s) => ({ components: s.components.map((c) =>
      (c.id === id ? { ...c, x: limitarPosicao(x), y: limitarPosicao(y) } : c)) })),

  toggleSwitch: (id) =>
    set((s) => ({
      components: s.components.map((c) =>
        c.id === id && c.type === 'SWITCH' ? { ...c, state: c.state === 1 ? 0 : (1 as const) } : c,
      ),
    })),

  toggleChave: (id, i) =>
    set((s) => ({
      components: s.components.map((c) => {
        if (c.id !== id || c.type !== 'DIP_SWITCH') return c
        const estados = Array.from({ length: bitsDe(c) }, (_, j) => c.estados?.[j] ?? 0)
        estados[i] = estados[i] === 1 ? 0 : 1
        return { ...c, estados }
      }),
    })),

  setBits: (id, n) => {
    get().checkpoint()
    set((s) => {
      const comp = s.components.find((c) => c.id === id)
      if (!comp) return s
      const novo: CircuitComponent = { ...comp, bits: n }
      if (comp.type === 'COUNTER') novo.contagem = (comp.contagem ?? 0) % 2 ** n
      if (comp.type === 'DIP_SWITCH') {
        novo.estados = Array.from({ length: n }, (_, j) => comp.estados?.[j] ?? 0)
      }
      const saidas = new Set(allOutputPins(novo))
      const entradas = new Set(inputPins(novo))
      return {
        components: s.components.map((c) => (c.id === id ? novo : c)),
        wires: s.wires.filter(
          (w) => (w.from.comp !== id || saidas.has(w.from.pin)) && (w.to.comp !== id || entradas.has(w.to.pin)),
        ),
      }
    })
  },

  setPressed: (id, pressed) =>
    set((s) => ({
      components: s.components.map((c) =>
        c.id === id && c.type === 'PUSH_BUTTON' ? { ...c, state: pressed ? 1 : (0 as const) } : c,
      ),
    })),

  setGateInputs: (id, n) => {
    get().checkpoint(`fanin:${id}`)
    set((s) => {
      const comp = s.components.find((c) => c.id === id)
      if (!comp) return s
      // Remove fios ligados a pinos de entrada que deixaram de existir.
      const keep = new Set(inputPins({ ...comp, inputs: n }))
      return {
        components: s.components.map((c) => (c.id === id ? { ...c, inputs: n } : c)),
        wires: s.wires.filter((w) => w.to.comp !== id || keep.has(w.to.pin)),
      }
    })
  },

  espelhar: (id) => {
    get().checkpoint()
    set((s) => ({
      components: s.components.map((c) => {
        if (c.id !== id) return c
        const { espelhado, ...resto } = c
        return espelhado ? resto : { ...resto, espelhado: true }
      }),
    }))
  },

  girar: (id) => {
    get().checkpoint()
    set((s) => ({
      components: s.components.map((c) => {
        if (c.id !== id) return c
        const giro = (((c.giro ?? 0) + 90) % 360) as 0 | 90 | 180 | 270
        const { giro: _velho, ...resto } = c
        void _velho
        return giro ? { ...resto, giro } : resto
      }),
    }))
  },

  setEstadoMemoria: (id, q) => {
    get().checkpoint()
    set((s) => ({ components: s.components.map((c) => (c.id === id && isSeq(c.type) ? { ...c, q } : c)) }))
  },

  setCorLed: (id, cor) => {
    get().checkpoint()
    set((s) => ({
      components: s.components.map((c) => {
        if (c.id !== id) return c
        const { cor: _velha, ...resto } = c
        void _velha
        return cor === 'azul' ? resto : { ...resto, cor }
      }),
    }))
  },

  setDisplayMode: (id, mode) => {
    get().checkpoint(`mode:${id}`)
    set((s) => {
      const comp = s.components.find((c) => c.id === id)
      if (!comp) return s
      // raw→bcd reduz de 7 para 4 pinos: descarta fios de pinos extintos.
      const keep = new Set(inputPins({ ...comp, mode }))
      return {
        components: s.components.map((c) => (c.id === id ? { ...c, mode } : c)),
        wires: s.wires.filter((w) => w.to.comp !== id || keep.has(w.to.pin)),
      }
    })
  },

  setClockFreq: (id, hz) => {
    get().checkpoint(`freq:${id}`)
    set((s) => ({
      components: s.components.map((c) => (c.id === id ? { ...c, freq: hz } : c)),
    }))
  },

  setLabel: (id, label) => {
    get().checkpoint(`label:${id}`)
    set((s) => ({
      components: s.components.map((c) => (c.id === id ? { ...c, label } : c)),
    }))
  },

  // Uma entrada aceita apenas um fio: fio novo substitui o existente.
  connect: (from, to) => {
    get().checkpoint()
    set((s) => {
      const wires = s.wires.filter((w) => !(w.to.comp === to.comp && w.to.pin === to.pin))
      return { wires: [...wires, { id: nid('w'), from, to }] }
    })
  },

  select: (id) => set({ selectedId: id }),

  deleteSelected: () => {
    const { selectedId: id, components, wires } = get()
    if (!id) return
    // Seleção órfã (ex.: fio já removido por mudança de fan-in): limpa sem
    // registrar checkpoint vazio no histórico.
    const exists = components.some((c) => c.id === id) || wires.some((w) => w.id === id)
    if (!exists) {
      set({ selectedId: null })
      return
    }
    get().checkpoint()
    set((s) => ({
      components: s.components.filter((c) => c.id !== id),
      wires: s.wires.filter((w) => w.id !== id && w.from.comp !== id && w.to.comp !== id),
      selectedId: null,
    }))
  },

  clearAll: () => {
    get().checkpoint()
    set({ components: [], wires: [], selectedId: null, linhaDoTempo: [] })
  },

  // Aplica apenas em SWITCH e no banco de chaves (chave `id:outN`): PUSH_BUTTON é
  // momentâneo e não pode ficar travado em 1 por um clique na tabela-verdade.
  applyInputs: (states) =>
    set((s) => ({
      components: s.components.map((c) => {
        if (c.type === 'SWITCH' && states.has(c.id)) return { ...c, state: states.get(c.id)! }
        if (c.type === 'DIP_SWITCH') {
          const pinos = allOutputPins(c)
          if (!pinos.some((p) => states.has(`${c.id}:${p}`))) return c
          return { ...c, estados: pinos.map((p, i) => states.get(`${c.id}:${p}`) ?? c.estados?.[i] ?? 0) }
        }
        if (c.type === 'COUNTER') {
          const n = bitsDe(c)
          if (!Array.from({ length: n }, (_, b) => `${c.id}:q${b}`).some((k) => states.has(k))) return c
          let contagem = 0
          for (let b = 0; b < n; b++) contagem |= (states.get(`${c.id}:q${b}`) ?? ((c.contagem ?? 0) >> b) & 1) << b
          return { ...c, contagem }
        }
        return c
      }),
    })),

  setClockRunning: (running) => set({ clockRunning: running }),

  // Tempo virtual: cada CLOCK e COUNTER anda pelas trocas que passaram (ver `trocas`). Um atraso maior que meio período (aba em
  // segundo plano, programa ocupado) é dividido em passos menores, e cada passo assenta os flip-flops: assim
  // nenhuma borda se perde. Só o que passar de MAX_PASSOS_ATRASO passos anda num salto só, para não travar a tela
  // recuperando o tempo; nesse caso a barra de baixo avisa que o relógio pulou.
  tickClocks: (deltaMs) => {
    const estavaSimulando = emSimulacao
    emSimulacao = true
    try {
      const passos = get().components.flatMap((c) =>
        c.type === 'CLOCK' ? [250 / (c.freq ?? 1)] : c.type === 'COUNTER' ? [500 / (c.freq ?? 1)] : [],
      )
      const passo = passos.length > 0 ? Math.min(...passos) : deltaMs
      let resta = Math.min(deltaMs, passo * MAX_PASSOS_ATRASO)
      if (deltaMs > resta) {
        const pulou = Math.round((deltaMs - resta) / 1000)
        avisoRelogioAte = get().clockMs + deltaMs + 20_000
        set((s) => ({
          ...avancar(s, deltaMs - resta),
          avisoRelogio: `O relógio pulou ${pulou} s (computador suspenso ou programa parado): os flip-flops não viram as bordas desse intervalo.`,
        }))
      }
      while (resta > 0) {
        const d = Math.min(resta, passo)
        set((s) => avancar(s, d))
        resta -= d
      }
      if (get().avisoRelogio && get().clockMs > avisoRelogioAte) set({ avisoRelogio: '' })
    } finally { emSimulacao = estavaSimulando }
  },

  // Avança meio período do clock mais rápido (modo passo).
  stepClock: () => {
    // meio período do CLOCK mais rápido, ou um período inteiro do contador mais rápido (um passo da contagem)
    const passos = get().components.flatMap((c) =>
      c.type === 'CLOCK' ? [500 / (c.freq ?? 1)] : c.type === 'COUNTER' ? [1000 / (c.freq ?? 1)] : [],
    )
    if (passos.length === 0) return
    // O passo é um clique da pessoa: se mudou o que se grava (memória dos flip-flops), conta como edição, para o
    // fechamento gravar esse estado antes de autorizar (A-02 da auditoria da 2.2.0-rc.2). As batidas do clock
    // rodando continuam fora da conta.
    const antes = textoDoAutosave(get())
    get().tickClocks(Math.min(...passos))
    if (textoDoAutosave(get()) !== antes) revisaoConteudo++
  },

  loadCircuit: (components, wires) => {
    get().checkpoint()
    bumpCounter([...components.map((c) => c.id), ...wires.map((w) => w.id)])
    set((s) => ({
      components,
      wires,
      oscilando: false,
      selectedId: null,
      editandoId: null,
      carregamentos: s.carregamentos + 1,
      linhaDoTempo: [],
      avisoRelogio: '',
    }))
  },

  toJSON: () => {
    const { components, wires } = get()
    const circuit: Circuit = {
      version: 1,
      meta: { criadoEm: new Date().toISOString().slice(0, 10) },
      components,
      wires,
    }
    // com recuo, para quem abre o arquivo num editor; num circuito enorme, sem, para caber no que o Abrir lê
    const comRecuo = JSON.stringify(circuit, null, 2)
    return comRecuo.length > MAX_JSON_CHARS ? JSON.stringify(circuit) : comRecuo
  },

  loadJSON: (text) => {
    try {
      const data = lerDadosCircuito(text)
      // Valida ANTES do checkpoint do loadCircuit — dados ruins não podem
      // nem derrubar o render nem poluir o histórico de undo.
      const err = validateCircuit(data) ?? quebraASimulacao(data)
      if (err) return err
      revisaoAutosave = Math.max(revisaoAutosave, data.salvamento?.revisao ?? 0)
      if (data.salvamento?.revisao === Number.MAX_SAFE_INTEGER && !copiasRecuperacao.some(c => c.texto === text)) {
        copiasRecuperacao.push({ texto: text, data, nativa: false, origem: 'Arquivo aberto', hora: data.salvamento.hora })
      }
      get().loadCircuit(data.components, data.wires)
      return null
    } catch (e) {
      return e instanceof SyntaxError ? 'Arquivo inválido: JSON malformado.' : String(e instanceof Error ? e.message : e)
    }
  },
}))

idsEmUso = () => {
  const s = useCircuit.getState()
  return new Set([...s.components.map((c) => c.id), ...s.wires.map((w) => w.id)])
}

// Elementos de memória: a cada mudança do circuito (chave, clock, fio novo), procura as bordas do clock e atualiza
// o estado dos flip-flops até tudo parar de mudar. Não é passo do Desfazer: é o circuito reagindo.
// A marca de oscilação vale até a próxima mudança feita fora do assentamento.
let assentando = false
useCircuit.subscribe((s, antes) => {
  if (!emSimulacao && !assentando && (s.components !== antes.components || s.wires !== antes.wires)) {
    revisaoConteudo++
  }
})
/** Elementos que oscilaram e ainda não saíram do estado indefinido: enquanto houver um, e os fios forem os mesmos, o aviso
 * fica. */
let aindaIndefinidos = new Set<string>()
let fiosDaOscilacao: Wire[] = []
const temX = (c: CircuitComponent) => c.q === 'X' || (c.estadoCi?.includes('X') ?? false)

/** Assenta uma vez por mudança: a resposta do próprio assentamento não volta a chamá-lo. */
function assentarBancada() {
  const s = useCircuit.getState()
  const { components, oscilando } = assentar(s.components, s.wires)
  const antes = s.oscilando && fiosDaOscilacao === s.wires ? aindaIndefinidos : new Set<string>()
  fiosDaOscilacao = s.wires
  aindaIndefinidos = new Set(components.filter((c) => oscilando.has(c.id) || (antes.has(c.id) && temX(c))).map((c) => c.id))
  const osc = aindaIndefinidos.size > 0
  if (components === s.components && osc === s.oscilando) return
  assentando = true
  try {
    useCircuit.setState(components === s.components ? { oscilando: osc } : { components, oscilando: osc })
  } finally { assentando = false }
}
useCircuit.subscribe((s, antes) => {
  if (assentando || (s.components === antes.components && s.wires === antes.wires)) return
  assentarBancada()
  // circuito assentado: com a linha do tempo aberta, vira uma amostra (só se algum sinal mudou)
  const { linhaAtiva, linhaDoTempo, components, wires } = useCircuit.getState()
  if (linhaAtiva) {
    const nova = acrescentar(linhaDoTempo, amostrar(components, wires))
    if (nova !== linhaDoTempo) useCircuit.setState({ linhaDoTempo: nova })
  }
})
assentarBancada()

/**
 * Texto do salvamento automático. O nível de cada CLOCK e a contagem de cada COUNTER saem dele: são do tempo
 * virtual, recalculados ao abrir, e mudam a cada batida. Assim o clock rodando não gera gravação nenhuma.
 */
export function textoDoAutosave(snap: Snapshot): string {
  const components = snap.components.map((c) => {
    if (c.type !== 'CLOCK' && c.type !== 'COUNTER') return c
    const copia = { ...c }
    delete copia[c.type === 'CLOCK' ? 'state' : 'contagem']
    return copia
  })
  return JSON.stringify({ version: 1, components, wires: snap.wires })
}

/** Espera entre a mudança e a gravação; mudanças seguidas não adiam a gravação além disso. */
export const ESPERA_AUTOSAVE_MS = 400

// Salvamento automático: grava o circuito no localStorage (e, no programa do Windows, também em arquivo) no máximo
// ESPERA_AUTOSAVE_MS depois de cada mudança, e só se o texto mudou. A espera não recomeça a cada mudança: com um
// circuito que muda sozinho (flip-flops num clock rápido) a gravação continua acontecendo. Ao sair da página (aba
// fechada, janela escondida) e ao fechar a janela do programa, a mudança que ainda esperava é gravada na hora.
// O texto só conta como gravado depois que a gravação deu certo: se falhar, o aviso aparece na barra de baixo, a
// gravação é tentada de novo a cada NOVA_TENTATIVA_MS e ao fechar, e o aviso só sai quando ela der certo. Uma gravação
// em arquivo nunca começa antes de a anterior terminar, e o fechamento espera a que estiver em andamento.
const FALHA_SALVAMENTO =
  'O salvamento automático falhou: use Salvar para guardar o circuito num arquivo antes de fechar.'
/** Intervalo entre as novas tentativas depois de uma gravação que falhou. */
export const NOVA_TENTATIVA_MS = 5000
/** Voltas de gravação ao fechar, quando o circuito muda enquanto a anterior esperava. */
const VOLTAS_AO_FECHAR = 5
if (typeof window !== 'undefined') {
  let timer: number | undefined
  let novaTentativa: number | undefined
  let prev: Snapshot = { components: initial.components, wires: initial.wires }
  // o que já está gravado em cada lugar (ao abrir, o circuito aberto veio de um deles)
  let noLocal = corrigirLocalReiniciado ? '' : textoDoAutosave(prev)
  let noArquivo = textoDoAutosave(prev)
  let emAndamento: Promise<void> | null = null
  let preparado: { circuito: string; envelope: string; migracao?: PlanoMigracao } | null = null
  let migrouNoNativo = false
  let guardouOriginaisWeb = false
  let reinicioIniciado = false
  /** Chave à parte desta aba, depois que outra aba gravou a mesma cópia automática. */
  let chaveDaAba: string | null = null
  const avisar =(falhou: boolean, e?: unknown) => {
    if (falhou) console.warn('Bancada Livre: o salvamento automático falhou.', e)
    const texto = falhou ? FALHA_SALVAMENTO : ''
    if (useCircuit.getState().falhaSalvamento !== texto) useCircuit.setState({ falhaSalvamento: texto })
  }
  /** Grava o que falta gravar. `true`: tudo gravado. */
  const gravar = async (): Promise<boolean> => {
    if (timer !== undefined) window.clearTimeout(timer)
    timer = undefined
    if (useCircuit.getState().recuperacao) return true
    while (emAndamento) await emAndamento
    let falhou = false
    const texto = textoDoAutosave(prev)
    const tauri = programa().__TAURI__
    let envelope: string | undefined
    if (precisaMigrar || texto !== noLocal || (tauri && texto !== noArquivo)) {
      try {
        if (texto.length > MAX_JSON_CHARS) throw new Error(ERRO_TAMANHO)
        if (!preparado || preparado.circuito !== texto) {
          if (revisaoAutosave === Number.MAX_SAFE_INTEGER) {
            // Inclui também bytes produzidos nesta sessão antes de reiniciar o contador. Armazenamento ausente ou
            // ilegível conta como fonte ausente: as cópias já validadas seguem para a migração (BL-RC6-D01).
            let local: string | null = null
            try {
              local = armazenamentoAcessivel()?.getItem(AUTOSAVE_KEY) ?? null
            } catch (e) {
              console.warn('Bancada Livre: armazenamento do navegador ilegível; reinício segue com as outras cópias.', e)
            }
            for (const original of [preparado?.envelope, local]) {
              if (!original || copiasRecuperacao.some(c => c.texto === original)) continue
              try {
                const data = lerDadosCircuito(original)
                if (validateCircuit(data)) continue
                copiasRecuperacao.push({ texto: original, data, nativa: false,
                  origem: 'Salvamento desta sessão', hora: data.salvamento?.hora ?? 0 })
              } catch { /* cópia ilegível não entra entre as preservadas, como na abertura */ }
            }
          }
          if (revisaoAutosave === Number.MAX_SAFE_INTEGER && !reiniciarRevisao) {
            reiniciarRevisao = true
            precisaMigrar = true
            migrouNoNativo = false
            guardouOriginaisWeb = false
            reinicioIniciado = false
            useCircuit.setState({ avisoRecuperacao: AVISO_CONTAGEM })
          }
          const revisao = reiniciarRevisao && !reinicioIniciado ? 1 : revisaoAutosave + 1
          preparado = { circuito: texto, envelope: JSON.stringify({
            ...JSON.parse(texto), salvamento: { hora: Date.now(), revisao }, linhagem: { ...linha, n: ++linha.n },
          }) }
          if (precisaMigrar) preparado.migracao = {
            texto: preparado.envelope,
            copias: copiasRecuperacao.map(c => ({
              original: c.texto, envelope: JSON.stringify({ ...c.data, linhagem: comparavel(c).linhagem ?? { id: marcaDe(c)[0], n: 0, veio: [] },
                salvamento: reiniciarRevisao ? { hora: c.hora, revisao: 0 } : c.data.salvamento ?? { hora: c.hora, revisao: 0 } }),
            })),
            reiniciarRevisao,
          }
          if (reiniciarRevisao) reinicioIniciado = true
          revisaoAutosave = revisao
          noLocal = ''
          noArquivo = ''
        }
        envelope = preparado.envelope
      } catch (e) { falhou = true; avisar(true, e) }
    }
    if (envelope && precisaMigrar && !migrouNoNativo) {
      if (tauri) {
        emAndamento = tauri.core.invoke('migrar_circuitos', { ...preparado!.migracao! })
          .then(resposta => {
            if (!resposta || typeof resposta !== 'object' || (resposta as { ok?: unknown }).ok !== true) {
              throw new Error('A migração não confirmou que todas as cópias foram preservadas.')
            }
            migrouNoNativo = true
            noArquivo = texto
          })
          .catch((e: unknown) => { falhou = true; avisar(true, e) })
          .finally(() => (emAndamento = null))
        await emAndamento
      } else {
        try {
          if (copiasRecuperacao.some(c => c.nativa)) throw new Error('A ponte do programa não está disponível para migrar as cópias.')
          if (!guardouOriginaisWeb) {
            acrescentarNaLista(localStorage, COPIAS_RECUPERADAS_KEY, copiasRecuperacao.map(c => c.texto))
            guardouOriginaisWeb = true
          }
        } catch (e) { falhou = true; avisar(true, e) }
      }
    }
    if (envelope && !falhou && texto !== noLocal) {
      try {
        // no programa, sem armazenamento do navegador o arquivo é a única fonte (BL-RC6-D01); quando a política do PC
        // bloqueia os dados do site, até ler `localStorage` lança, e isso também é "sem armazenamento" (validação da
        // 2.1.1). Quota na escrita, com o armazenamento acessível, continua sendo falha avisada.
        const local = tauri ? armazenamentoAcessivel() : localStorage
        if (local) {
          // sem espaço para guardar as versões não escolhidas, nada é trocado nem apagado, e a falha aparece na tela
          if (versoesPreteridas.length) acrescentarNaLista(local, COPIAS_RECUPERADAS_KEY, versoesPreteridas)
          versoesPreteridas = []
          // outra aba gravou desde a última leitura ou gravação desta: não sobrescrever, guardar à parte e avisar
          if (!chaveDaAba && local.getItem(AUTOSAVE_KEY) !== conhecidoNoLocal) {
            chaveDaAba = AUTOSAVE_ABA_PREFIXO + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
            useCircuit.setState({ avisoRecuperacao: AVISO_OUTRA_ABA })
          }
          if (chaveDaAba) {
            local.setItem(chaveDaAba, envelope)
          } else {
            local.setItem(AUTOSAVE_KEY, envelope)
            conhecidoNoLocal = envelope
            // a aba que segue aberta pode ter gravado de novo depois da pergunta: essa cópia fica
            for (const { chave, texto: lido } of abasLidas) if (local.getItem(chave) === lido) local.removeItem(chave)
            abasLidas = []
          }
        }
        noLocal = texto
      } catch (e) { falhou = true; avisar(true, e) }
    }
    if (envelope && tauri && texto !== noArquivo && (!precisaMigrar || migrouNoNativo)) {
      const recusadas = recusadasDoPrograma
      emAndamento = tauri.core.invoke('salvar_circuito', recusadas.length ? { texto: envelope, recusadas } : { texto: envelope })
        .then(() => {
          noArquivo = texto
          recusadasDoPrograma = []
          versoesPreteridas = []       // o programa acabou de guardá-las
        })
        .catch((e: unknown) => { falhou = true; avisar(true, e) })
        .finally(() => (emAndamento = null))
      await emAndamento
    }
    if (falhou) {
      if (novaTentativa === undefined) {
        novaTentativa = window.setTimeout(() => {
          novaTentativa = undefined
          void gravar()
        }, NOVA_TENTATIVA_MS)
      }
      return false
    }
    if (envelope) {
      precisaMigrar = false
      if (reiniciarRevisao) {
        reiniciarRevisao = false
        useCircuit.setState({ avisoRecuperacao: AVISO_CONTAGEM_REINICIADA })
      }
    }
    avisar(false)
    return true
  }
  useCircuit.subscribe((s) => {
    if (s.components === prev.components && s.wires === prev.wires) return
    prev = { components: s.components, wires: s.wires }
    if (timer !== undefined) return
    timer = window.setTimeout(() => void gravar(), ESPERA_AUTOSAVE_MS)
  })
  if ((precisaMigrar || corrigirLocalReiniciado) && !useCircuit.getState().recuperacao) timer = window.setTimeout(() => void gravar(), ESPERA_AUTOSAVE_MS)
  // ao sair da página, grava o que estiver pendente: mudança esperando o temporizador ou gravação que falhou e
  // aguarda a nova tentativa
  const descarregar = () => {
    if (timer !== undefined || novaTentativa !== undefined) void gravar()
  }
  window.addEventListener?.('pagehide', descarregar)
  window.addEventListener?.('visibilitychange', () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') descarregar()
  })
  // o programa do Windows chama isto ao fechar a janela: espera a gravação em andamento, grava o que faltar e diz se
  // conseguiu (se não, o programa pergunta antes de fechar). Uma mudança feita enquanto a gravação esperava (gravação
  // lenta) entra numa nova volta antes do `true`: o sucesso só vale para o circuito de agora (A-02 da auditoria da
  // 2.2.0-rc.1). A conta é a das edições, sem as batidas do clock, que não pedem gravação. Se a pessoa não parar de
  // editar em VOLTAS_AO_FECHAR voltas, a resposta é `false` e o programa pergunta.
  const aoFechar = async (): Promise<boolean> => {
    for (let volta = 0; volta < VOLTAS_AO_FECHAR; volta++) {
      const edicao = revisaoDeEdicao()
      if (!(await gravar())) return false
      if (revisaoDeEdicao() === edicao) return true
    }
    return false
  }
  ;(window as unknown as { __bancadaAoFechar?: () => Promise<boolean> }).__bancadaAoFechar = aoFechar
}

// Acesso de depuração no dev server (não existe no build de produção nem em testes node).
if (import.meta.env.DEV && typeof window !== 'undefined') {
  ;(window as unknown as Record<string, unknown>).__circuit = useCircuit
}
