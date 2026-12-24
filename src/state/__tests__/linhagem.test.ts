// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Tabela de estados da 2.2.1-rc.7 (F6-01), do lado da página: todas as combinações do que pode haver nos cinco lugares onde o
// circuito fica guardado, com a cópia presa soltando durante a sessão, depois dela ou nunca, e sessões seguidas de gravações.
// O disco é uma imitação da regra de salvamento.rs; a de verdade tem a sua tabela em src-tauri/src/tabela_de_estados.rs.
import { describe, expect, it } from 'vitest'
import { impressao, juntar, lerLinhagem, marcaDe, MAX_MARCAS, novaLinha, planejar, repartir, superada, type CopiaComparavel, type Linhagem, type Plano } from '../linhagem'

type Copia = CopiaComparavel
let relogio = 0
const copia = (conteudo: string, revisao: number | undefined, hora: number, linhagem?: Linhagem): Copia =>
  ({ conteudo, revisao, hora, linhagem, texto: JSON.stringify([conteudo, revisao, hora, linhagem]) })

const LUGARES = ['P', 'A', 'T', 'R'] as const
type Lugar = (typeof LUGARES)[number]
/** `ultima`: a mais nova da linha; `anterior`: antepassada dela; `outra`: outra linha; `antiga`: formato sem envelope. */
const ESTADOS = ['ausente', 'cortada', 'ultima', 'anterior', 'outra', 'antiga'] as const
type Estado = (typeof ESTADOS)[number]
interface Arquivo { copia: Copia | null; cortada?: string; presa: boolean }
interface Mundo { disco: Partial<Record<Lugar, Arquivo>>; sobras: Arquivo[]; janela: Copia | null; guardadas: Set<string>; navegador: Set<string> }

const base = (comId: boolean, horaDaOutra: number) => ({
  ultima: copia('ultima', 5, 50, comId ? { id: 's1', n: 3, veio: [['s0', 2]] } : undefined),
  anterior: copia('anterior', 4, 40, comId ? { id: 's1', n: 2, veio: [['s0', 2]] } : undefined),
  // de outra linha e com número maior: é o caso em que a revisão engana, e às vezes o relógio também
  outra: copia('outra', 9, horaDaOutra, comId ? { id: 'z1', n: 7, veio: [] } : undefined),
  antiga: copia('antiga', undefined, 20),
  // só na janela: trabalho desta versão que o arquivo não tem
  daqui: copia('daqui', 2, 25, { id: 'j1', n: 4, veio: [] }),
})

/** Uma abertura: o que a página decide com o que dá para ler, e `n` gravações pela regra do disco. */
function sessao(m: Mundo, gravacoes: number, escolher = 0, aoGravar: (k: number) => void = () => {}) {
  const arquivos = () => [...LUGARES.map((l) => m.disco[l]).filter((a): a is Arquivo => !!a), ...m.sobras]
  const presa = arquivos().some((a) => a.presa)
  const lidas = [...arquivos().filter((a) => !a.presa && a.copia).map((a) => a.copia!), ...(m.janela ? [{ ...m.janela, daJanela: true }] : [])]
  const inicial = planejar(lidas), perguntou = inicial.perguntar.length > 0
  const d = perguntou ? repartir(lidas, inicial.perguntar[escolher % inicial.perguntar.length]) : inicial
  const furos = [...foraDasListas(lidas, inicial), ...foraDasListas(lidas, d)]
  const cortadas = arquivos().filter((a) => !a.presa && a.cortada).length
  const aberta = d.abre, outras = d.guardar.filter((g) => g.avisar).map((g) => g.copia)
  const avisou = presa || outras.length > 0 || (cortadas > 0 && !aberta)
  // Versões guardadas, e a da janela também com a primeira gravação (store.ts, guardarVersoes)
  for (const g of d.guardar) if (g.avisar || g.copia.daJanela) m.navegador.add(g.copia.conteudo)
  const linha = novaLinha(`n${++relogio}`, aberta, lidas, presa, 'aqui')
  const sessaoGravadas = new Set<string>()
  let ultima: Copia | undefined
  const guardar = (a: Arquivo | undefined, contra: Copia): boolean => {
    if (!a) return true
    if (a.presa) return false
    const sai = a.copia && (a.copia.texto === contra.texto || sessaoGravadas.has(a.copia.texto) ||
      (a.copia.linhagem && superada(a.copia, { ...contra, linhagem: { ...contra.linhagem!, vistas: undefined } })))
    if (!sai) m.guardadas.add(a.copia?.conteudo ?? a.cortada!)
    return true
  }
  for (let k = 0; k < gravacoes; k++) {
    aoGravar(k)
    const novo = copia(`trabalho-${linha.id}-${k}`, 1 + Math.max(0, ...lidas.map((c) => c.revisao ?? 0)) + k, 100 + ++relogio, { ...linha, n: ++linha.n })
    ultima = novo
    m.janela = novo
    const velho = m.disco.P
    if (velho?.presa) { m.sobras.push({ copia: novo, presa: false }); continue }
    guardar(velho, novo)
    m.disco.P = { copia: novo, presa: false }
    if (velho?.copia) {
      if (!guardar(m.disco.A, novo)) { m.sobras.push(velho); continue }
      m.disco.A = velho
    }
    for (const l of ['T', 'R'] as const) if (m.disco[l] && guardar(m.disco[l], novo)) delete m.disco[l]
    m.sobras = m.sobras.filter((a) => !guardar(a, novo))
    sessaoGravadas.add(novo.texto)
  }
  return { perguntou, aberta, outras, avisou, ultima, presa, furos }
}
/** Cada cópia legível está em exatamente uma lista, e só sai sem ser guardada a que tem prova. */
function foraDasListas(lidas: Copia[], p: Plano<Copia>): string[] {
  const listas = [p.abre ? [p.abre] : [], p.iguais, p.perguntar, p.guardar.map((g) => g.copia), p.superadas]
  const ficam = [...(p.abre ? [p.abre] : []), ...p.perguntar, ...p.guardar.map((g) => g.copia)]
  const semVistas = (y: Copia): Copia => ({ ...y, linhagem: y.linhagem && { ...y.linhagem, vistas: undefined } })
  return lidas.flatMap((c) => {
    const vezes = listas.filter((l) => l.includes(c)).length
    if (vezes !== 1) return [`${c.conteudo} está em ${vezes} listas`]
    if (p.superadas.includes(c) && !ficam.some((y) => superada(c, semVistas(y)))) return [`${c.conteudo} saiu sem prova`]
    if (p.iguais.includes(c) && !ficam.some((y) => y.conteudo === c.conteudo)) return [`${c.conteudo} não é igual a nenhuma que fica`]
    return []
  })
}
const existe = (m: Mundo, conteudo: string) => m.guardadas.has(conteudo) || m.navegador.has(conteudo) || m.janela?.conteudo === conteudo ||
  [...LUGARES.map((l) => m.disco[l]), ...m.sobras].some((a) => a && (a.copia?.conteudo === conteudo || a.cortada === conteudo))

function* combinacoes(): Generator<Record<Lugar, Estado>> {
  for (const P of ESTADOS) for (const A of ESTADOS) for (const T of ESTADOS) for (const R of ESTADOS) yield { P, A, T, R }
}

describe('todas as combinações dos lugares', () => {
  const modos = [true, false].flatMap((comId) => (['durante', 'depois', 'nunca'] as const).map((solta) => ({ comId, solta, horaDaOutra: 30 })))
  for (const { comId, solta, horaDaOutra } of [...modos, ...modos.filter((m) => m.solta === 'depois').map((m) => ({ ...m, horaDaOutra: 1e9 }))]) {
    it(`${comId ? 'com' : 'sem'} id de linhagem, a presa solta ${solta}${horaDaOutra > 30 ? ', e a de outra linha é mais nova no relógio' : ''}`, () => {
      let casos = 0
      const falhas: string[] = []
      for (const estados of combinacoes()) for (const J of ['ausente', 'ultima', 'anterior', 'outra', 'antiga', 'daqui'] as const) for (const presa of ['', ...LUGARES] as const) {
        if (presa && estados[presa] === 'ausente') continue
        if (!presa && solta !== 'durante') continue
        casos++
        const b = base(comId, horaDaOutra), m: Mundo = { disco: {}, sobras: [], janela: J === 'ausente' ? null : b[J], guardadas: new Set(), navegador: new Set() }
        for (const l of LUGARES) if (estados[l] !== 'ausente') m.disco[l] = estados[l] === 'cortada'
          ? { copia: null, cortada: `cortada-${l}`, presa: l === presa } : { copia: b[estados[l] as keyof typeof b], presa: l === presa }
        const nome = () => `${LUGARES.map((l) => l + '=' + estados[l] + (l === presa ? '(presa)' : '')).join(' ')} J=${J}`
        const cobrar = (ok: boolean, o_que: () => string) => { if (!ok && falhas.length < 5) falhas.push(`${nome()}: ${o_que()}`) }
        const havia = [...new Set([...LUGARES.flatMap((l) => m.disco[l]?.copia?.conteudo ?? m.disco[l]?.cortada ?? []), ...(m.janela ? [m.janela.conteudo] : [])])]
        const presaArq = presa ? m.disco[presa] : undefined
        const nuncaLida = presaArq?.copia?.conteudo ?? presaArq?.cortada

        const um = sessao(m, 3, casos, (k) => { if (solta === 'durante' && k === 1 && presaArq) presaArq.presa = false })
        cobrar(!um.furos.length, () => um.furos.join('; '))
        // a da janela que não abre, e não é antepassada nem igual: a pessoa sabe dela
        const j = J === 'ausente' ? undefined : b[J]
        if (j && um.aberta && j.conteudo !== um.aberta.conteudo && !superada(j, um.aberta)) cobrar(um.perguntou || um.outras.some((o) => o.conteudo === j.conteudo || superada(j, o)), () => 'a da janela ficou de fora, e ninguém disse')
        cobrar(!presa || um.avisou, () => 'havia cópia presa e ninguém avisou')
        if (solta === 'depois' && presaArq) presaArq.presa = false
        let hoje = um.ultima!
        // abrir e gravar mais três vezes: os erros anteriores só apareciam na 2ª ou na 3ª gravação
        for (let volta = 0; volta < 3; volta++) {
          const s = sessao(m, 3, casos)
          cobrar(!s.furos.length, () => s.furos.join('; '))
          cobrar(!s.perguntou && s.aberta?.conteudo === hoje.conteudo, () => `volta ${volta}: o trabalho de hoje não abriu (${s.perguntou ? 'perguntou' : 'abriu'} ${s.aberta?.conteudo})`)
          hoje = s.ultima!
        }
        const superadas = new Set<string>(havia.includes('ultima') ? ['anterior'] : [])
        for (const c of havia) cobrar(existe(m, c) || superadas.has(c) || c === um.aberta?.conteudo, () => `${c} sumiu`)
        if (nuncaLida) cobrar(existe(m, nuncaLida) || superadas.has(nuncaLida) || nuncaLida === um.aberta?.conteudo, () => `${nuncaLida}, que ninguém leu, sumiu`)
      }
      expect(falhas).toEqual([])
      expect(casos).toBeGreaterThan(5000)
    })
  }
})

describe('linhas que andaram separadas', () => {
  it('duas pastas com a mesma origem (backup ou outro computador): nenhuma supera a outra, e a pergunta aparece', () => {
    const origem = copia('origem', 5, 50, { id: 's1', n: 3, veio: [] })
    const aqui = { ...copia('aqui', 9, 90, { ...novaLinha('aqui', origem, [origem], false, 'aqui'), n: 4 }) }
    const la = { ...copia('la', 6, 95, { ...novaLinha('la', origem, [origem], false, 'aqui'), n: 1 }) }
    expect(superada(origem, aqui) && superada(origem, la)).toBe(true)
    expect(superada(aqui, la) || superada(la, aqui)).toBe(false)
    expect(planejar([aqui, la, origem])).toMatchObject({ perguntar: [{ conteudo: 'aqui' }, { conteudo: 'la' }], superadas: [{ conteudo: 'origem' }] })
  })
  it('o backup de uma gravação do meio da sessão, continuado em outro lugar, também não é superado', () => {
    const doMeio = copia('meio', 6, 60, { id: 's1', n: 2, veio: [] })
    const continuou = copia('continuou', 7, 70, { ...novaLinha('fora', doMeio, [doMeio], false, 'aqui'), n: 1 })
    const aqui = copia('aqui', 9, 90, { id: 's1', n: 5, veio: [] })
    expect(planejar([continuou, aqui]).perguntar).toHaveLength(2)
    expect(superada(doMeio, aqui)).toBe(true)
  })
  it('depois da escolha, a mesma pergunta não volta, e a preterida não conta como antepassada para o disco', () => {
    const a = copia('a', 5, 50, { id: 'a', n: 1, veio: [] }), b = copia('b', 6, 60, { id: 'b', n: 1, veio: [] })
    const linha = novaLinha('c', a, [a, b], false, 'aqui')
    expect(linha.veio).toEqual([['a', 1]])
    expect(linha.vistas).toEqual([['b', 1]])
    expect(planejar([copia('c', 7, 70, { ...linha, n: 1 }), b])).toMatchObject({ abre: { conteudo: 'c' }, guardar: [{ copia: { conteudo: 'b' }, avisar: false }] })
  })
  it('F7-04: o que a pessoa viu num computador não vale em outro', () => {
    const aqui = copia('aqui', 5, 50, { id: 'a', n: 1, veio: [] }), la = copia('la', 6, 60, { id: 'b', n: 1, veio: [] })
    // em "aqui" ela escolheu a de aqui; o arquivo vai para o outro computador, onde "la" é o trabalho de lá
    const levado = { ...novaLinha('c', aqui, [aqui, la], true, 'aqui'), n: 1 }
    expect(planejar([copia('levado', 7, 70, lerLinhagem(levado, 'aqui')), la])).toMatchObject({ abre: { conteudo: 'levado' }, perguntar: [] })
    for (const fora of ['outro', '']) {
      const l = lerLinhagem(levado, fora)!
      expect([l.vistas, l.semLer, l.veio]).toEqual([undefined, undefined, [['a', 1]]])
      expect(planejar([copia('levado', 7, 70, l), { ...la, daJanela: true }]).perguntar).toHaveLength(2)
    }
  })
  it('versão de outra aba ainda sem linhagem: pergunta, mesmo com revisão e hora de acordo', () => {
    expect(planejar([copia('principal', 7, 70), { ...copia('aba', 8, 80), separada: true }]).perguntar).toHaveLength(2)
  })
  it('editada numa versão antiga, que descarta a linhagem: a mais nova abre, e a de antes fica guardada com aviso', () => {
    const nova = copia('nova', 5, 50, { id: 's1', n: 3, veio: [] }), dela = copia('na-2.2.0', 6, 60)
    expect(planejar([dela, nova, { ...dela, daJanela: true }])).toMatchObject({ abre: { conteudo: 'na-2.2.0' }, perguntar: [], guardar: [{ copia: { conteudo: 'nova' }, avisar: true }] })
  })
  it('F7-01: arquivo sem linhagem, de números maiores, ao lado de uma janela com linhagem: veio de fora, e pergunta', () => {
    const janela = { ...copia('daqui', 5, 50, { id: 's1', n: 3, veio: [] }), daJanela: true }
    expect(planejar([copia('de-fora', 9, 90), janela]).perguntar).toHaveLength(2)
  })
  it('F7-02: a janela que perde pelos números para uma das opções entra na pergunta', () => {
    const janela = { ...copia('daqui', 1, 10), daJanela: true }
    expect(planejar([copia('b', 5, 50), copia('c', 2, 60), janela]).perguntar.map((c) => c.conteudo)).toEqual(['b', 'c', 'daqui'])
  })
  it('arquivo sem linhagem, mais velho, posto por cima do trabalho: abre o trabalho, e avisa da outra', () => {
    const janela = { ...copia('daqui', 6, 60, { id: 's1', n: 3, veio: [] }), daJanela: true }
    expect(planejar([copia('de-fora', 2, 20), janela])).toMatchObject({ abre: { conteudo: 'daqui' }, guardar: [{ copia: { conteudo: 'de-fora' }, avisar: true }] })
  })
  it('atualização comum: a anterior do arquivo, sem linhagem e mais velha, é guardada sem aviso', () => {
    expect(planejar([copia('agora', 6, 60), copia('antes', 5, 50)])).toMatchObject({ abre: { conteudo: 'agora' }, guardar: [{ avisar: false }] })
  })
})

describe('peças da regra', () => {
  it('a lista guarda a maior posição de cada abertura e só as últimas', () => {
    expect(juntar([['a', 3], ['b', 1]], [['a', 2]])).toEqual([['b', 1], ['a', 3]])
    const muitas = Array.from({ length: 40 }, (_, i): [string, number] => [`s${i}`, i])
    expect(juntar(muitas)).toHaveLength(MAX_MARCAS)
    expect(juntar(muitas).slice(-1)[0]).toEqual(['s39', 39])
  })
  it('linhagem torta vale como ausente', () => {
    for (const ruim of [null, 5, {}, { id: 'a', n: -1, veio: [] }, { id: 'a', n: 1, veio: [['b']] }, { id: 'a', n: 1, veio: [], vistas: 'x' }]) {
      expect(lerLinhagem(ruim, 'aqui')).toBeUndefined()
    }
    expect(lerLinhagem({ id: 'a', n: 1, veio: [['b', 2]] }, 'aqui')).toBeDefined()
  })
  it('a impressão muda com um caractere e serve de id para a cópia sem linhagem', () => {
    expect(impressao('abc')).not.toBe(impressao('abd'))
    expect(marcaDe({ texto: 'abc' })).toEqual([impressao('abc'), 0])
  })
})
