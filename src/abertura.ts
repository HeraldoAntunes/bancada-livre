// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// No programa do Windows, a tela de abertura (src-tauri/src/abertura.rs) espera a página pintar para sair. O main.tsx
// chama isto de um efeito do componente que envolve a interface, que roda depois de ela montar (M-03 da auditoria da
// 2.2.0-rc.1: chamar logo depois do render podia avisar com a bancada ainda vazia). Depois disso, dois quadros de
// animação garantem que a tela já mostrou o simulador; aí a página avisa o programa, uma vez só. No navegador não há
// programa: nada acontece. Devolve a função que cancela o quadro pendente (desmontagem do efeito).
import { programa } from './state/store'

let avisou = false

export function avisarQuePintou(
  quadro: (f: () => void) => unknown = (f) => requestAnimationFrame(f),
  cancelar: (id: unknown) => void = (id) => cancelAnimationFrame(id as number),
): () => void {
  const tauri = programa().__TAURI__
  if (!tauri || avisou) return () => undefined
  let pendente: unknown
  pendente = quadro(() => {
    pendente = quadro(() => {
      if (avisou) return
      avisou = true
      // se o aviso falhar, a tela de abertura sai sozinha no limite de tempo dela
      void tauri.core.invoke('abertura_pronta').catch(() => undefined)
    })
  })
  return () => cancelar(pendente)
}
