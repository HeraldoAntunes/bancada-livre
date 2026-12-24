// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Erros achados na 2.2.0 e corrigidos na 2.2.1: cada teste reprova no código de antes.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { propagationLevels } from '../engine/propagation'
import { assentar } from '../engine/sequencial'
import { simulate } from '../engine/simulate'
import { CHIPS } from '../engine/ics'
import { chaveDaTabela, circuitTruthTable, tabelaDaTela } from '../engine/truthTable'
import type { CircuitComponent, Wire } from '../engine/types'
import { relogioRodando, useCircuit } from '../state/store'
import fonteDaTabela from '../ui/TabelaDoCircuito.tsx?raw'

const telas = import.meta.glob<string>('../ui/*.tsx', { query: '?raw', import: 'default', eager: true })

const st = () => useCircuit.getState()
let n = 0
const fio = (de: string, para: string): Wire => {
  const [a, b] = de.split(':')
  const [c, d] = para.split(':')
  return { id: `w${++n}`, from: { comp: a, pin: b }, to: { comp: c, pin: d } }
}
const peca = (id: string, type: CircuitComponent['type'], o: Partial<CircuitComponent> = {}): CircuitComponent => ({ id, type, x: 0, y: 0, ...o })
const um = peca('um', 'LEVEL_HIGH')
const zero = peca('zero', 'LEVEL_LOW')
/** CI com VCC e GND ligados. */
const ci = (id: string, chip: '7474' | '7476' | '74161' | '74164' | '7400' | '7408', o: Partial<CircuitComponent> = {}) => ({
  pecas: [peca(id, 'IC', { chip, ...o })],
  fios: [fio('um:out', `${id}:p${CHIPS[chip].vcc}`), fio('zero:out', `${id}:p${CHIPS[chip].gnd}`)],
})
const json = (components: CircuitComponent[], wires: Wire[]) => JSON.stringify({ version: 1, components, wires })

/** Navegador de mentira, com o que estiver guardado; devolve o store aberto do zero. */
async function abrirPrograma(guardado: Record<string, string>, extra: Record<string, unknown> = {}, armazenamento?: object) {
  const mapa = new Map(Object.entries(guardado))
  const localStorage = armazenamento ?? {
    getItem: (k: string) => mapa.get(k) ?? null, setItem: (k: string, v: string) => void mapa.set(k, v),
    removeItem: (k: string) => void mapa.delete(k), key: (i: number) => [...mapa.keys()][i] ?? null,
    get length() { return mapa.size },
  }
  vi.useFakeTimers()
  vi.stubGlobal('localStorage', localStorage)
  vi.stubGlobal('window', { setTimeout, clearTimeout, addEventListener: () => {}, localStorage, ...extra })
  vi.resetModules()
  return { mapa, ...(await import('../state/store')) }
}
const AUTOSAVE = 'simulador-portas:autosave'

beforeEach(() => useCircuit.setState({ components: [], wires: [], past: [], future: [], clockMs: 0, oscilando: false }))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('assentamento que não para', () => {
  const u = ci('u', '7476')
  const oscila = () => [[um, zero, ...u.pecas], [...u.fios, fio('u:p15', 'u:p7'), fio('u:p10', 'u:p8')]] as const

  it('7476 com 1Q no 2PR e 2Q̄ no 2CLR: abre, sem estourar a pilha', () => {
    const [pecas, fios] = oscila()
    expect(st().loadJSON(json([...pecas], [...fios]))).toBeNull()
    st().stepClock()
    expect(st().components).toHaveLength(3)
  })

  it('guardado no programa, o circuito não impede a próxima abertura', async () => {
    const [pecas, fios] = oscila()
    const { useCircuit: novo } = await abrirPrograma({ [AUTOSAVE]: json([...pecas], [...fios]) })
    expect(novo.getState().components).toHaveLength(3)
  })

  it('ligações sorteadas nos quatro CIs com memória e nos flip-flops: sempre param, e parar é parar', () => {
    let s = 7
    const rnd = (k: number) => {
      s = (s + 0x6d2b79f5) | 0
      let t = Math.imul(s ^ (s >>> 15), 1 | s)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * k)
    }
    for (let k = 0; k < 1500; k++) {
      const cis = [ci('u', (['7474', '7476', '74161', '74164'] as const)[k % 4]), ci('v', (['7474', '7476', '74161', '74164'] as const)[rnd(4)])]
      const pecas = [um, zero, ...cis.flatMap((c) => c.pecas), peca('f', 'FF_JK'), peca('t', 'LATCH_D'), peca('n', 'NOT'), peca('a', 'NAND', { inputs: 2 })]
      const saidas = [...cis.flatMap((c) => CHIPS[c.pecas[0].chip as '7474'].seq!.saidas.map((p) => `${c.pecas[0].id}:p${p}`)), 'f:q', 'f:qn', 't:q', 't:qn', 'n:out', 'a:out', 'um:out', 'zero:out']
      const entradas = [...cis.flatMap((c) => { const q = CHIPS[c.pecas[0].chip as '7474'].seq!; return [...q.sincronas, ...q.assincronas].map((p) => `${c.pecas[0].id}:p${p}`) }), 'f:j', 'f:k', 'f:clk', 'f:pr', 'f:clr', 't:d', 't:en', 'n:in0', 'a:in0', 'a:in1']
      const fios = [...cis.flatMap((c) => c.fios), ...entradas.filter(() => rnd(3) > 0).map((e) => fio(saidas[rnd(saidas.length)], e))]
      expect(() => st().loadCircuit(pecas, fios), JSON.stringify(fios)).not.toThrow()
      // o que ficou é estável: assentar outra vez não muda nada além do que foi marcado como oscilando
      const r = assentar(st().components, st().wires)
      const mudou = r.components.filter((c, i) => c !== st().components[i]).map((c) => c.id)
      if (!st().oscilando) expect(mudou, JSON.stringify([r.components.filter((c) => mudou.includes(c.id)), st().components.filter((c) => mudou.includes(c.id)), fios.map((w) => `${w.from.comp}:${w.from.pin}>${w.to.comp}:${w.to.pin}`)])).toEqual([])
    }
  })
})

it('o aviso de oscilação fica enquanto o flip-flop que oscilou está indefinido, e sai quando ele se define', () => {
  // trava D com a própria saída invertida no D: oscila enquanto EN = 1 e fica indefinida depois
  const pecas = [peca('en', 'SWITCH', { state: 0 }), peca('ck', 'SWITCH', { state: 0 }), peca('d', 'SWITCH', { state: 1 }), peca('t', 'LATCH_D'), peca('x', 'XOR', { inputs: 2 }), peca('l', 'LED')]
  st().loadCircuit(pecas, [fio('en:out', 't:en'), fio('t:q', 'x:in0'), fio('d:out', 'x:in1'), fio('x:out', 't:d'), fio('t:q', 'l:in')])
  expect(st().oscilando).toBe(false)
  st().toggleSwitch('en')
  expect(st().oscilando).toBe(true)
  st().toggleSwitch('en')
  st().toggleSwitch('ck')
  st().moveComponent('l', 50, 50)
  expect(st().components.find((c) => c.id === 't')!.q).toBe('X')
  expect(st().oscilando).toBe(true)
  st().setEstadoMemoria('t', 1)
  expect(st().oscilando).toBe(false)
  st().toggleSwitch('en')
  expect(st().oscilando).toBe(true)
  st().loadCircuit([peca('l', 'LED')], [])
  expect(st().oscilando).toBe(false)
})

describe('PR e CLR ativos juntos nos CIs', () => {
  it.each([['7474', 'p10', 'p13', 'p5', 'p9', 'p8'], ['7476', 'p7', 'p8', 'p15', 'p11', 'p10']] as const)(
    '%s com o 2PR em 0 e o 2CLR vindo do 1Q em 0: as duas saídas em 1, como na folha de dados', (chip, pr, clr, q1, q2, nq2) => {
      const u = ci('u', chip)
      const s = simulate([um, zero, ...u.pecas], [...u.fios, fio('zero:out', `u:${pr}`), fio(`u:${q1}`, `u:${clr}`)])
      expect([s.pins.get(`u:${pr}`), s.pins.get(`u:${clr}`)]).toEqual([0, 0])
      expect([s.pins.get(`u:${q2}`), s.pins.get(`u:${nq2}`)]).toEqual([1, 1])
    })
})

describe('salvar e reabrir', () => {
  it('um circuito de 20 mil peças salvo abre de novo', () => {
    const muitas = Array.from({ length: 20_000 }, (_, i) => peca(`c${i}`, 'LED', { x: (i % 200) * 60, y: Math.floor(i / 200) * 60, label: 'S1' }))
    st().loadCircuit(muitas, [])
    const arquivo = st().toJSON()
    st().clearAll()
    expect(st().loadJSON(arquivo)).toBeNull()
    expect(st().components).toHaveLength(20_000)
  })

  it.each([1, 3])('fechar com o clock em 1 e reabrir não dá borda (7476 e flip-flop com o clock invertido), passo %i', async (passos) => {
    const u = ci('u', '7476')
    st().loadCircuit(
      [peca('ck', 'CLOCK', { freq: 1, state: 0 }), um, zero, peca('n', 'NOT'), ...u.pecas, peca('f', 'FF_T')],
      [...u.fios, fio('ck:out', 'u:p1'), fio('um:out', 'u:p4'), fio('um:out', 'u:p16'), fio('ck:out', 'n:in0'), fio('n:out', 'f:clk'), fio('um:out', 'f:t')],
    )
    for (let i = 0; i < passos; i++) st().stepClock()
    const memoria = (c: CircuitComponent[]) => [c.find((x) => x.id === 'u')!.estadoCi, c.find((x) => x.id === 'f')!.q]
    const { textoDoAutosave } = await import('../state/store')
    const { components } = st()
    expect(components[0].state).toBe(1)
    const { useCircuit: novo } = await abrirPrograma({ [AUTOSAVE]: textoDoAutosave(st()) })
    expect(memoria(novo.getState().components)).toEqual(memoria(components))
  })
})

describe('cópia automática estragada', () => {
  it('sem outra cópia, a bancada vazia vem com um aviso', async () => {
    const { useCircuit: novo, mapa, AUTOSAVE_RECUSADOS_KEY } = await abrirPrograma({ [AUTOSAVE]: '{"version":1,"components":[{"id":"a"' })
    expect(novo.getState().avisoRecuperacao).toMatch(/não pôde ser aberto/)
    expect(mapa.get(AUTOSAVE_RECUSADOS_KEY)).toContain('components')
  })
})

describe('o circuito que não abre não some nem impede a abertura', () => {
  const bom = json([peca('l', 'LED')], [])
  const programa = (invoke: unknown, extra = {}) => ({ __TAURI__: { core: { invoke } }, ...extra })

  it('arquivo principal pulado (estragado ou preso): abre a anterior e avisa', async () => {
    const { useCircuit: novo } = await abrirPrograma({}, programa(vi.fn(async () => {}), {
      __BANCADA_CIRCUITO__: '', __BANCADA_PRINCIPAL_PULADA__: true, __BANCADA_RESERVAS__: [{ texto: bom, hora: 1 }] }))
    expect(novo.getState().components).toHaveLength(1)
    expect(novo.getState().avisoRecuperacao).toMatch(/abriu uma anterior/)
  })

  // F5-01: a cópia presa que não é o principal também precisa de aviso
  it('outra cópia do programa presa ao abrir: avisa, com ou sem circuito aberto', async () => {
    const { useCircuit: com } = await abrirPrograma({}, programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: bom, __BANCADA_COPIA_PRESA__: true }))
    expect(com.getState().avisoRecuperacao).toMatch(/presa por outro programa.*não foi apagada/)
    const { useCircuit: sem } = await abrirPrograma({}, programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: '', __BANCADA_COPIA_PRESA__: true }))
    expect(sem.getState().avisoRecuperacao).toMatch(/começou vazia.*ficou guardada/)
  })

  // F7-05: só há cópia cortada, e ela não é a principal nem a da janela
  it('só cópia cortada fora do principal: abre vazia com aviso; com outra boa, não avisa', async () => {
    const { useCircuit: vazia } = await abrirPrograma({}, programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: '', __BANCADA_COPIA_CORTADA__: true }))
    expect(vazia.getState().avisoRecuperacao).toMatch(/começou vazia.*ficou guardada/)
    const { useCircuit: boa } = await abrirPrograma({}, programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: bom, __BANCADA_COPIA_CORTADA__: true }))
    expect(boa.getState().avisoRecuperacao).toBe('')
  })

  // F5-03: a promessa de cópia guardada só aparece quando ela foi guardada
  it('cópia recusada que não coube: o aviso diz que ela não foi guardada', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const mapa = new Map([[AUTOSAVE, '{"version":1,"components":[{"id":"a"']])
    const cheio = { getItem: (k: string) => mapa.get(k) ?? null, key: (i: number) => [...mapa.keys()][i] ?? null, length: 1,
      setItem: () => { throw new Error('QuotaExceededError') }, removeItem: () => {} }
    const { useCircuit: novo } = await abrirPrograma({}, {}, cheio)
    expect(novo.getState().avisoRecuperacao).toMatch(/Não foi possível guardar/)
    expect(novo.getState().avisoRecuperacao).not.toMatch(/ficou guardada/)
    // no programa, quem guarda a cópia dele é o próprio programa, antes de gravar
    mapa.clear()
    const { useCircuit: nativo } = await abrirPrograma({}, programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: '{"cortado' }), cheio)
    expect(nativo.getState().avisoRecuperacao).toMatch(/ficou guardada/)
  })

  it('principal pulado, mas com a cópia do navegador, que é tão nova quanto: sem alarme', async () => {
    const { useCircuit: novo } = await abrirPrograma({ [AUTOSAVE]: JSON.stringify({ ...JSON.parse(bom), salvamento: { revisao: 5, hora: 9 } }) },
      programa(vi.fn(async () => {}), { __BANCADA_CIRCUITO__: '', __BANCADA_PRINCIPAL_PULADA__: true }))
    expect(novo.getState().components).toHaveLength(1)
    expect(novo.getState().avisoRecuperacao).toBe('')
  })

  it.each([['formato antigo', bom, 'migrar_circuitos'], ['formato atual', JSON.stringify({ ...JSON.parse(bom), salvamento: { revisao: 5, hora: 9 } }), 'salvar_circuito']])(
    'arquivo preso e depois solto (%s): o salvamento volta sozinho, sem nova edição, e o aviso sai', async (_nome, copia, comando) => {
      let preso = true
      const invoke = vi.fn(async (c: string) => {
        if (preso) throw new Error('O arquivo já está sendo usado por outro processo')
        return c === 'migrar_circuitos' ? { ok: true } : undefined
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const { useCircuit: novo } = await abrirPrograma({}, programa(invoke, { __BANCADA_CIRCUITO__: '', __BANCADA_PRINCIPAL_PULADA__: true, __BANCADA_RESERVAS__: [{ texto: copia, hora: 1 }] }))
      novo.getState().addComponent('LED', 0, 0)
      await vi.advanceTimersByTimeAsync(12_000)
      expect(novo.getState().falhaSalvamento).toMatch(/falhou/)
      preso = false
      invoke.mockClear()
      await vi.advanceTimersByTimeAsync(5_500)
      expect(invoke).toHaveBeenCalledWith(comando, expect.anything())
      expect(novo.getState().falhaSalvamento).toBe('')
      // e as mudanças seguintes vão pelo caminho comum
      invoke.mockClear()
      novo.getState().addComponent('LED', 9, 9)
      await vi.advanceTimersByTimeAsync(500)
      expect(invoke).toHaveBeenCalledWith('salvar_circuito', { texto: expect.stringContaining('"revisao"') })
    })

  it('cópia comum não dá aviso nenhum', async () => {
    const { useCircuit: novo } = await abrirPrograma({ [AUTOSAVE]: bom })
    expect(novo.getState().avisoRecuperacao).toBe('')
  })

  it('a tela de erro abre vazia uma vez, com as cópias guardadas e mandadas ao programa na primeira gravação', async () => {
    const sessao = new Map([['bancada-livre:abrir-vazia', '1']])
    vi.stubGlobal('sessionStorage', { getItem: (k: string) => sessao.get(k) ?? null, removeItem: (k: string) => void sessao.delete(k) })
    const invoke = vi.fn(async () => {})
    const { useCircuit: novo, mapa, AUTOSAVE_RECUSADOS_KEY } = await abrirPrograma({}, programa(invoke, { __BANCADA_CIRCUITO__: bom }))
    expect(novo.getState().components).toEqual([])
    expect(novo.getState().avisoRecuperacao).toMatch(/começou vazia/)
    expect(JSON.parse(mapa.get(AUTOSAVE_RECUSADOS_KEY)!)).toEqual([bom])
    expect(sessao.size).toBe(0)
    expect(invoke).not.toHaveBeenCalled()
    novo.getState().addComponent('LED', 0, 0)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledWith('salvar_circuito', expect.objectContaining({ recusadas: [bom] }))
    invoke.mockClear()
    novo.getState().addComponent('LED', 0, 0)
    await vi.advanceTimersByTimeAsync(500)
    expect(invoke).toHaveBeenCalledWith('salvar_circuito', { texto: expect.any(String) })
  })

  it('circuito que quebra a simulação é recusado ao abrir, sem trocar a bancada', async () => {
    vi.doMock('../engine/sequencial', async (original) => ({
      ...(await original<typeof import('../engine/sequencial')>()),
      assentar: (c: CircuitComponent[]) => {
        if (c.some((x) => x.id === 'bomba')) throw new RangeError('Maximum call stack size exceeded')
        return { components: c, oscilando: new Set() }
      },
    }))
    const bomba = json([peca('bomba', 'LED')], [])
    const { useCircuit: novo, mapa, AUTOSAVE_RECUSADOS_KEY } = await abrirPrograma({ [AUTOSAVE]: bomba })
    vi.doUnmock('../engine/sequencial')
    expect(novo.getState().components).toEqual([])
    expect(JSON.parse(mapa.get(AUTOSAVE_RECUSADOS_KEY)!)).toEqual([bomba])
    expect(novo.getState().loadJSON(bom)).toBeNull()
    expect(novo.getState().loadJSON(bomba)).toMatch(/Não foi possível simular/)
    expect(novo.getState().components.map((c) => c.id)).toEqual(['l'])
  })
})

describe('chave da tabela da tela', () => {
  const base = [peca('a', 'SWITCH', { state: 0, label: 'A' }), peca('ck', 'CLOCK', { state: 0 }), ...ci('u', '7400').pecas, peca('f', 'FF_T', { q: 0, clkVisto: 0 }), peca('m', 'IC', { chip: '7474', estadoCi: [0, 0] })]
  const com = (id: string, o: Partial<CircuitComponent>) => base.map((c) => (c.id === id ? { ...c, ...o } : c))
  const antes = chaveDaTabela(base, [])

  it.each([['u', { chip: '7408' }], ['f', { q: 1 }], ['m', { estadoCi: [1, 0] }], ['ck', { state: 1 }], ['a', { label: 'B' }], ['a', { campoNovo: 1 }]] as [string, object][])(
    'muda com %s %o', (id, o) => expect(chaveDaTabela(com(id, o), [])).not.toBe(antes))

  it.each([['a', { state: 1 }], ['u', { x: 90, y: 5 }], ['u', { giro: 90, espelhado: true }], ['f', { clkVisto: 1 }]] as [string, object][])(
    'não muda com %s %o', (id, o) => expect(chaveDaTabela(com(id, o), [])).toBe(antes))

  it('a montagem não muda com a memória nem com o CLOCK rodando: a tabela pedida de 6 a 8 entradas não some', () => {
    for (const [id, o] of [['f', { q: 1 }], ['m', { estadoCi: [1, 1] }], ['ck', { state: 1 }]] as [string, Partial<CircuitComponent>][]) {
      expect(chaveDaTabela(com(id, o), [], true)).toBe(chaveDaTabela(base, [], true))
    }
    expect(fonteDaTabela).toContain('useEffect(() => setWantBig(false), [montagem])')
    expect(chaveDaTabela(com('u', { chip: '7408' }), [], true)).not.toBe(chaveDaTabela(base, [], true))
  })

  it('a tabela guardada é sempre a do circuito pedido, também depois de muitas trocas', () => {
    const fios = [fio('a:out', 'g:in0'), fio('ck:out', 'g:in1'), fio('g:out', 's:in')]
    for (let i = 0; i < 40; i++) {
      const cs = [peca('a', 'SWITCH', { label: 'A' }), peca('ck', 'CLOCK', { state: (i % 2) as 0 | 1 }), peca('g', (['AND', 'OR', 'XOR', 'NOR'] as const)[(i >> 1) % 4], { inputs: 2 }), peca('s', 'LED', { label: 'S' })]
      for (const rodando of [true, false]) {
        const r = tabelaDaTela(chaveDaTabela(cs, fios), chaveDaTabela(cs, fios, true), cs, fios, rodando)
        expect(r).toEqual({ tabela: circuitTruthTable(cs, fios, 8), pesada: false, faltam: 0 })
      }
    }
  })

  it('tabela pesada com o clock rodando: no máximo 1/10 do tempo, sempre declarada; parado, a de agora', () => {
    let hora = 0
    let contas = 0
    const custo = 60
    const cs = (n: number) => [peca('a', 'SWITCH', { label: 'A' }), peca('k', 'CLOCK'), peca('m', 'IC', { chip: '74164', estadoCi: [0, 1, 2, 3, 4, 5, 6, 7].map((b) => ((n >> b) & 1) as 0 | 1) }), peca('s', 'LED', { label: 'S' })]
    const fios = [fio('a:out', 's:in')]
    const pede = (n: number, rodando: boolean) => {
      let leituras = 0
      return tabelaDaTela(chaveDaTabela(cs(n), fios), chaveDaTabela(cs(n), fios, true), cs(n), fios, rodando, () => {
        // a 1ª leitura é a da folga; as duas seguintes cercam o cálculo
        if (++leituras === 3) { hora += custo; contas++ }
        return hora
      })
    }
    let atrasadas = 0
    for (let n = 1; n <= 200; n++) {
      const antes = contas
      const r = pede(n, true)
      if (n <= 8) expect(contas).toBe(antes + 1)
      if (r.faltam > 0) { atrasadas++; expect(r.pesada).toBe(true) }
      hora += 50
    }
    expect(atrasadas).toBeGreaterThan(100)
    // fora as 8 primeiras, sempre feitas na hora
    expect((contas - 8) * custo).toBeLessThanOrEqual(hora / 10)
    const parado = pede(201, false)
    expect(parado).toMatchObject({ pesada: false, faltam: 0 })
    expect(parado.tabela.rows).toHaveLength(2)
  })

  it('sem CLOCK nem contador o relógio não está rodando, mesmo com o botão ligado, e a tabela pesada nunca se declara atrasada', () => {
    const rodando = (cs: CircuitComponent[], clockRunning = true) => relogioRodando({ components: cs, clockRunning })
    const semRelogio = [peca('a', 'SWITCH'), peca('f', 'FF_T'), peca('l', 'LED')]
    expect(rodando(semRelogio)).toBe(false)
    expect(rodando([])).toBe(false)
    expect(rodando([...semRelogio, peca('k', 'CLOCK')])).toBe(true)
    expect(rodando([...semRelogio, peca('c', 'COUNTER')])).toBe(true)
    expect(rodando([...semRelogio, peca('k', 'CLOCK')], false)).toBe(false)
    // 24 estados de memória, cada cálculo de 60 ms, uma mudança a cada 50 ms
    let hora = 0
    for (let n = 1; n <= 24; n++) {
      const cs = [peca('a', 'SWITCH', { label: 'A' }), peca('m', 'IC', { chip: '74164', estadoCi: [0, 1, 2, 3, 4, 5, 6, 7].map((b) => ((n >> b) & 1) as 0 | 1) }), peca('f3', 'LED', { label: 'S' })]
      let leituras = 0
      const t = tabelaDaTela(chaveDaTabela(cs, []), chaveDaTabela(cs, [], true), cs, [], rodando(cs), () => (++leituras === 3 ? (hora += 60) : hora))
      expect([t.pesada, t.faltam]).toEqual([false, 0])
      hora += 50
    }
  })

  it('ninguém lê o botão do relógio sem olhar se há relógio', () => {
    // só o próprio CLOCK e o próprio contador mostram o botão, e podem ler direto
    const leem = Object.entries(telas).filter(([, codigo]) => /\bs\.clockRunning\b/.test(codigo)).map(([nome]) => nome.split('/').pop()).sort()
    expect(leem).toEqual(['CamposDoComponente.tsx', 'ComponentView.tsx'])
  })

  it('a tabela da tela usa a chave', () => {
    expect(fonteDaTabela).toContain('const chave = chaveDaTabela(components, wires)')
    expect(fonteDaTabela).toContain('[chave, wantBig, auto, rodando, refazer]')
    // o gabarito nunca é conferido contra uma tabela que pode estar atrasada
    expect(fonteDaTabela).toContain('gabarito && table && !pesada ? conferir')
  })
})

describe('contador automático', () => {
  it('depois de escolher a contagem 9 na tabela, Avançar vai a 10', () => {
    st().loadCircuit([peca('ct', 'COUNTER', { bits: 4, freq: 1, contagem: 0 })], [])
    st().stepClock()
    st().applyInputs(new Map([['ct:q3', 1], ['ct:q2', 0], ['ct:q1', 0], ['ct:q0', 1]]))
    st().stepClock()
    expect(st().components[0].contagem).toBe(10)
  })

})

it('os níveis do passo a passo também saem para um circuito que oscila', () => {
  const u = ci('u', '7476')
  expect(() => propagationLevels([um, zero, ...u.pecas], [...u.fios, fio('u:p15', 'u:p7'), fio('u:p10', 'u:p8')])).not.toThrow()
})
