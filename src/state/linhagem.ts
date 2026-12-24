// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Qual cópia do salvamento automático abre, e quais ficaram para trás de verdade (auditoria da 2.2.1-rc.6, F6-01).
//
// O número de revisão só compara cópias que descendem uma da outra. Por isso cada abertura do programa tem um id, e cada
// salvamento leva `linhagem`: o id, a posição `n` dentro dela e, em `veio`, as aberturas de que ele descende, com a última
// gravação de cada uma. Uma cópia está superada quando aparece aí. Duas pastas com a mesma origem que andaram separadas
// (backup, outro computador) têm aberturas diferentes, e nenhuma supera a outra.
//
// `vistas`: versões de fora que a pessoa já conhece (não escolheu, ou foi avisada). Não abrem nem perguntam de novo, mas não
// descendem: o programa guarda os bytes antes de tirá-las do lugar (salvamento.rs só aceita `veio` como prova).
// `semLer`: havia cópia presa por outro programa ao abrir. O que aparecer depois fora da linha nunca vence sozinho.
//
// `vistas` e `semLer` são o que a pessoa viu e o que aconteceu num lugar: valem só nele (F7-04). `lugar` é a marca do computador e da
// pasta (salvamento.rs, `lugar`), conferida ao abrir. Num arquivo levado para outra pasta ou outro computador, os dois são ignorados.
// `veio` vale em qualquer lugar: diz de quem o circuito descende, e não o que alguém decidiu.
//
// Fica na raiz do envelope, e não em `salvamento`, que nas versões antigas tem tamanho limitado: elas ignoram este campo.

export type Marca = [id: string, n: number]
export interface Linhagem { id: string; n: number; veio: Marca[]; lugar?: string; vistas?: Marca[]; semLer?: true }

export interface CopiaComparavel {
  texto: string
  /** Peças e fios, em forma canônica. */
  conteudo: string
  /** Ausente no formato antigo, sem envelope. */
  revisao?: number
  hora: number
  linhagem?: Linhagem
  /** Guardada à parte por outra aba do navegador: é outra linha, mesmo sem dizer. */
  separada?: boolean
  /** A cópia da janela (armazenamento do navegador): nenhum outro lugar a guarda, e a gravação seguinte passa por cima. */
  daJanela?: boolean
}

/** Aberturas lembradas em cada lista: uma cópia mais antiga que isso conta como não provada, o lado seguro. */
export const MAX_MARCAS = 24

const eMarca = (m: unknown): m is Marca => Array.isArray(m) && m.length === 2 && typeof m[0] === 'string' && Number.isSafeInteger(m[1]) && m[1] >= 0
/** A linhagem de um envelope, com o que só vale em `lugar` se for dele; ou nada, se faltar ou vier torta (vale como as de antes). */
export function lerLinhagem(valor: unknown, lugar: string): Linhagem | undefined {
  const l = valor as Linhagem | undefined
  if (!l || typeof l !== 'object' || !eMarca([l.id, l.n]) || !Array.isArray(l.veio) || !l.veio.every(eMarca)) return undefined
  if (l.vistas !== undefined && (!Array.isArray(l.vistas) || !l.vistas.every(eMarca))) return undefined
  return lugar && l.lugar === lugar ? l : { id: l.id, n: l.n, veio: l.veio }
}

/** Impressão dos bytes de uma cópia sem linhagem (duas contas de 32 bits): serve de id para ela. */
export function impressao(texto: string): string {
  let a = 0xdeadbeef, b = 0x41c6ce57
  for (let i = 0; i < texto.length; i++) {
    const c = texto.charCodeAt(i)
    a = Math.imul(a ^ c, 2654435761)
    b = Math.imul(b ^ c, 1597334677)
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, '0')
  return '#' + hex(a ^ (b >>> 15)) + hex(b ^ (a >>> 13))
}

export const marcaDe = (c: Pick<CopiaComparavel, 'texto' | 'linhagem'>): Marca =>
  c.linhagem ? [c.linhagem.id, c.linhagem.n] : [impressao(c.texto), 0]
const contem = (lista: Marca[] | undefined, [id, n]: Marca) => !!lista?.some((m) => m[0] === id && m[1] >= n)

/** Junta listas, com a maior posição de cada abertura; as mais novas ficam no fim, e o que passar do limite sai do começo. */
export function juntar(...listas: (Marca[] | undefined)[]): Marca[] {
  const mapa = new Map<string, number>()
  for (const [id, n] of listas.flatMap((l) => l ?? [])) {
    const maior = Math.max(n, mapa.get(id) ?? 0)
    mapa.delete(id)
    mapa.set(id, maior)
  }
  return [...mapa].slice(-MAX_MARCAS)
}

/** `x` ficou para trás de `y`: `y` descende dela, ou a pessoa já a conhece. */
export function superada(x: CopiaComparavel, y: CopiaComparavel): boolean {
  const l = y.linhagem, m = marcaDe(x)
  if (!l) return false
  return (l.id === m[0] && l.n > m[1]) || contem(l.veio, m) || contem(l.vistas, m)
}

/** Prova de verdade: `y` descende de `x`. Ser conhecida da pessoa (`vistas`) não conta. */
const provada = (x: CopiaComparavel, y: CopiaComparavel) =>
  !!y.linhagem && superada(x, { ...y, linhagem: { ...y.linhagem, vistas: undefined } })

/**
 * Faltando a linhagem de uma das duas, só a revisão e a hora: vale se concordam, e nunca contra uma gravação feita sem ler tudo.
 * Uma versão antiga do programa grava a janela junto com o arquivo: se a janela tem linhagem e o arquivo não, ele veio de fora.
 */
function maisVelhaPelosNumeros(x: CopiaComparavel, y: CopiaComparavel): boolean {
  if ((x.linhagem && y.linhagem) || x.separada || y.separada || (x.daJanela && x.linhagem)) return false
  if (x.linhagem?.semLer || y.linhagem?.semLer) return false
  return x.revisao !== undefined && y.revisao !== undefined && y.revisao > x.revisao && y.hora >= x.hora
}

/** O destino de todas as cópias que abrem. Cada uma está em exatamente uma das listas (`iguais` tem o conteúdo da que abre). */
export interface Plano<T> {
  /** A que abre sozinha, ou a escolhida. Ausente com a bancada vazia e enquanto se pergunta. */
  abre?: T
  iguais: T[]
  /** Versões que não descendem uma da outra: a pessoa escolhe, e nada muda antes. */
  perguntar: T[]
  /** Ficam guardadas antes que a gravação passe por cima. `avisar`: a pessoa precisa saber que existem. */
  guardar: { copia: T; avisar: boolean }[]
  /** Descendem delas a que abre, uma das perguntadas ou uma das guardadas: podem sair. */
  superadas: T[]
}

/** Reparte as cópias, dada a que abre: sozinha, ou escolhida pela pessoa na pergunta. */
export function repartir<T extends CopiaComparavel>(copias: T[], abre: T): Plano<T> {
  const outras = copias.filter((c) => c !== abre)
  const semProva = outras.filter((c) => c.conteudo !== abre.conteudo && !provada(c, abre))
  // de cada conteúdo, uma só; e a que está contida em outra guardada pode sair
  const guardar = semProva.filter((c, i) => !semProva.some((o) => o !== c && o.conteudo !== c.conteudo && provada(c, o)) &&
    semProva.findIndex((o) => o.conteudo === c.conteudo) === i)
  const conhecida = (c: T) => superada(c, abre)
  return {
    abre, perguntar: [],
    iguais: outras.filter((c) => c.conteudo === abre.conteudo || (semProva.includes(c) && !guardar.includes(c) && guardar.some((g) => g.conteudo === c.conteudo))),
    // caladas: a que a pessoa já viu; e, na primeira abertura depois de atualizar, a do arquivo que ficou para trás nos números. Com
    // linhagem na que abre, uma do arquivo sem linhagem que ela não conhece veio de fora
    guardar: guardar.map((copia) => ({ copia, avisar: semProva.some((c) => c.conteudo === copia.conteudo && !conhecida(c) &&
      (!!c.daJanela || !!c.linhagem || !!abre.linhagem || !maisVelhaPelosNumeros(c, abre))) })),
    superadas: outras.filter((c) => c.conteudo !== abre.conteudo && !guardar.some((g) => g.conteudo === c.conteudo)),
  }
}

/**
 * O caminho único da abertura (F7-01 a F7-03): recebe as cópias de todos os lugares e diz o que acontece com cada uma.
 * `principalCalado`: no formato antigo, o principal que o Rust autoriza a abrir sem pergunta (regra de 30/10/2026).
 */
export function planejar<T extends CopiaComparavel>(copias: T[], principalCalado?: T): Plano<T> {
  const nada: Plano<T> = { iguais: [], perguntar: [], guardar: [], superadas: [] }
  if (!copias.length) return nada
  const naFrente = copias.filter((x) => !copias.some((y) => y !== x && y.conteudo !== x.conteudo &&
    (superada(x, y) || maisVelhaPelosNumeros(x, y))))
  // de cada conteúdo, a cópia que sabe mais: com linhagem, e a mais nova
  const melhor = (a: T, b: T) => Number(!!b.linhagem) - Number(!!a.linhagem) || (b.revisao ?? -1) - (a.revisao ?? -1) || b.hora - a.hora
  const umaDeCada = (l: T[]) => [...new Set(l.map((c) => c.conteudo))].map((k) => l.filter((c) => c.conteudo === k).sort(melhor)[0])
  const versoes = umaDeCada(naFrente)
  if (versoes.length === 1) return repartir(copias, versoes[0])
  const semLer = versoes.filter((c) => c.linhagem?.semLer)
  if (semLer.length === 1) return repartir(copias, semLer[0])
  if (principalCalado && versoes.every((c) => !c.linhagem)) return repartir(copias, principalCalado)
  // já que se pergunta, entram também as que perderam só pelos números e mereceriam aviso (F7-02)
  const opcoes = versoes.length ? versoes : umaDeCada(copias)
  const faltam = umaDeCada(copias.filter((c) => (c.daJanela || c.linhagem || opcoes.some((o) => o.linhagem)) && !opcoes.some((o) => o.conteudo === c.conteudo || superada(c, o))))
  const perguntar = [...opcoes, ...faltam.filter((c) => !faltam.some((o) => o !== c && provada(c, o)))].sort((a, b) => copias.indexOf(a) - copias.indexOf(b))
  const resto = copias.filter((c) => !perguntar.includes(c))
  const iguais = resto.filter((c) => perguntar.some((o) => o.conteudo === c.conteudo))
  const superadas = resto.filter((c) => !iguais.includes(c) && perguntar.some((o) => provada(c, o)))
  const guardar = resto.filter((c) => !iguais.includes(c) && !superadas.includes(c)).map((copia) => ({ copia, avisar: false }))
  return { iguais, perguntar, guardar, superadas }
}

/** A linha de uma abertura que continua de `aberta` (nada, com a bancada vazia), tendo visto `todas`. */
export function novaLinha(id: string, aberta: CopiaComparavel | undefined, todas: CopiaComparavel[], semLer: boolean, lugar: string): Linhagem {
  const veio = aberta ? juntar(aberta.linhagem?.veio, [marcaDe(aberta)]) : []
  const vistas = juntar(aberta?.linhagem?.vistas, todas.map(marcaDe)).filter((m) => !contem(veio, m))
  return { id, n: 0, veio, ...(lugar ? { lugar } : {}), ...(vistas.length ? { vistas } : {}), ...(semLer ? { semLer: true } : {}) }
}
