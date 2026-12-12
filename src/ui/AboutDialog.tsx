// Bancada Livre · © 2026 Heraldo Antunes · SPDX-License-Identifier: MIT
// Janela "Sobre": versão, autoria, licença, privacidade, uso de IA e terceiros.
// Visível dentro do próprio programa: quem recebe só o HTML também vê os créditos.

import { useEffect } from 'react'
import { version } from '../../package.json'
import bandeira from '../assets/bandeira-brasil.svg?raw'
import { executarNaTela as cmd } from '../comandos'
import { Marca } from './Marca'
import { SOBRE } from './sobre'

// embutida como data URL, no padrão do Marca: o Sobre funciona sem rede
const BANDEIRA = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(bandeira)}`

export function AboutDialog({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Sobre o Bancada Livre">
        <h2>
          <Marca size={32} /> Bancada Livre{' '}
          <img className="bandeira-br" src={BANDEIRA} width={20} height={14} alt="Brasil" title="Feito no Brasil" />
        </h2>
        <p className="about-version">
          Versão {version} · 2026{' '}
          <button
            className="about-nova"
            title="Abre no navegador a página da versão mais recente. O programa não consulta a internet sozinho."
            onClick={() => cmd('versao.ver_nova')}
          >
            Ver se há versão nova
          </button>
        </p>
        <p className="hint">Você tem a versão {version}. Compare com o número que aparece na página aberta.</p>

        <dl className="about-list">
          <dt>Autor</dt>
          <dd>{SOBRE.autor}</dd>

          <dt>Licença</dt>
          <dd>{SOBRE.licenca}</dd>

          <dt>Privacidade</dt>
          <dd>{SOBRE.privacidade}</dd>

          <dt>Registro</dt>
          <dd>{SOBRE.registro}</dd>

          <dt>Como foi feito</dt>
          <dd>{SOBRE.ia}</dd>

          <dt>Componentes de terceiros</dt>
          <dd>{SOBRE.terceiros}</dd>

          <dt>Tecnologias</dt>
          <dd>{SOBRE.tecnologias}</dd>
        </dl>

        <p className="about-hint">
          Ferramenta didática para o ensino de lógica digital. {SOBRE.marcas}
        </p>

        <button className="about-close" onClick={onClose}>
          Fechar
        </button>
      </div>
    </div>
  )
}
