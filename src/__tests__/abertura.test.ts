// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// A página avisa o programa que pintou (a tela de abertura do Windows espera esse aviso para sair).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import mainTsx from '../main.tsx?raw'
import mainRs from '../../src-tauri/src/main.rs?raw'

afterEach(() => {
  vi.unstubAllGlobals()
  vi.resetModules()
})
// cada teste com o módulo novo: o aviso sai uma vez só por abertura da página
const avisarQuePintou: typeof import('../abertura').avisarQuePintou = (...args) => modulo!.avisarQuePintou(...args)
let modulo: typeof import('../abertura') | undefined
beforeEach(async () => { modulo = await import('../abertura') })

describe('tela de abertura', () => {
  it('no programa, avisa depois de dois quadros, uma vez', async () => {
    const invoke = vi.fn(() => Promise.resolve())
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } })
    const fila: (() => void)[] = []
    avisarQuePintou((f) => fila.push(f))
    expect(invoke).not.toHaveBeenCalled()
    fila.shift()!()
    expect(invoke).not.toHaveBeenCalled()
    fila.shift()!()
    expect(invoke).toHaveBeenCalledTimes(1)
    expect(invoke).toHaveBeenCalledWith('abertura_pronta')
    expect(fila).toHaveLength(0)
  })

  // M-03: no StrictMode o efeito monta, desmonta e monta de novo; a desmontagem cancela o quadro pendente, e o aviso sai
  // uma vez só, também se a página pedir de novo
  it('desmontar cancela o quadro pendente, e o aviso sai uma vez só', () => {
    const invoke = vi.fn(() => Promise.resolve())
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } })
    const fila = new Map<number, () => void>()
    let proximo = 0
    const quadro = (f: () => void) => { fila.set(++proximo, f); return proximo }
    const cancelar = (id: unknown) => void fila.delete(id as number)
    const desfazer = avisarQuePintou(quadro, cancelar)
    desfazer()
    expect(fila.size).toBe(0)
    avisarQuePintou(quadro, cancelar)
    const rodar = () => { for (const [id, f] of [...fila]) { fila.delete(id); f() } }
    rodar()
    rodar()
    expect(invoke).toHaveBeenCalledTimes(1)
    avisarQuePintou(quadro, cancelar)
    rodar()
    rodar()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  it('no navegador, não faz nada', () => {
    vi.stubGlobal('window', {})
    const quadro = vi.fn()
    avisarQuePintou(quadro)
    expect(quadro).not.toHaveBeenCalled()
  })

  it('se o aviso falhar, a página segue (a tela sai no limite de tempo dela)', async () => {
    const invoke = vi.fn(() => Promise.reject(new Error('sem programa')))
    vi.stubGlobal('window', { __TAURI__: { core: { invoke } } })
    avisarQuePintou((f) => f())
    await Promise.resolve()
    expect(invoke).toHaveBeenCalledTimes(1)
  })

  // M-03 (auditoria da 2.2.0-rc.1): o aviso saía logo depois de chamar render, antes de a interface montar (com a
  // montagem atrasada, a raiz ainda estava vazia). Agora sai de um efeito do componente que envolve a interface: os
  // efeitos do pai rodam depois de todos os filhos montarem, também quando a tela de erro toma o lugar da bancada
  it('o main.tsx avisa de um efeito do componente de fora, depois de a interface montar', () => {
    expect(mainTsx).not.toMatch(/\)\s*\n\s*avisarQuePintou\(\)/)
    const raiz = mainTsx.slice(mainTsx.indexOf('function Raiz()'))
    expect(raiz).toMatch(/useEffect\(\(\) => avisarQuePintou\(\), \[\]\)/)
    expect(raiz.indexOf('<ErrorBoundary>')).toBeGreaterThan(raiz.indexOf('useEffect'))
    expect(mainTsx).toMatch(/<Raiz \/>/)
    expect(mainRs).toMatch(/fn abertura_pronta\(\)/)
    expect(/generate_handler!\[([^\]]+)\]/.exec(mainRs)![1]).toContain('abertura_pronta')
  })

  it('o programa mostra a tela só depois de instalar e da segunda janela, e some antes do aviso de erro', () => {
    const mostrar = mainRs.indexOf('abertura::mostrar()')
    expect(mostrar).toBeGreaterThan(mainRs.indexOf('instalacao::ao_abrir()'))
    expect(mostrar).toBeGreaterThan(mainRs.indexOf('sistema::janela_unica('))
    expect(mostrar).toBeLessThan(mainRs.indexOf('tauri::Builder::default()'))
    const aviso = mainRs.slice(mainRs.indexOf('fn avisar_que_nao_abriu()'))
    expect(aviso.indexOf('abertura::sumir_na_hora()')).toBeLessThan(aviso.indexOf('sistema::avisar_erro(NAO_ABRIU)'))
    // o aviso de que a janela não abriu passa sempre por aqui (aparece uma vez só)
    expect(mainRs.match(/sistema::avisar_erro\(NAO_ABRIU\)/g)).toHaveLength(1)
  })
})
