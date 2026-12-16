// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
import React, { useEffect } from 'react'
import ReactDOM from 'react-dom/client'
import { version } from '../package.json'
import { avisarQuePintou } from './abertura'
import { executar, listar } from './comandos'
import App from './ui/App'
import { ErrorBoundary } from './ui/ErrorBoundary'
import './styles.css'

// Cada ação é um comando: um agente de IA que controla o navegador usa o programa aberto sem clicar.
declare global {
  interface Window {
    bancadaLivre: { versao: string; listar: typeof listar; executar: typeof executar }
  }
}
window.bancadaLivre = { versao: version, listar, executar }

// O efeito do componente de fora roda depois de toda a interface montar (a bancada, a recuperação ou a tela de erro):
// só então a tela de abertura do programa pode sair.
function Raiz() {
  useEffect(() => avisarQuePintou(), [])
  return (
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  )
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <Raiz />
  </React.StrictMode>,
)
