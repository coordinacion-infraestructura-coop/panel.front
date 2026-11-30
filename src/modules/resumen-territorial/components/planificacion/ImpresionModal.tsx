// Antes de imprimir: qué columnas van, en qué orden y con qué ancho, más letra y orientación
// (spec-privada-planificacion-programas.md §8). La elección se recuerda por programa en este
// navegador (localStorage: es una comodidad de quien imprime, no un dato compartido).

import { useMemo, useState } from 'react'
import {
  ANCHOS,
  anchoEstimado,
  anchoUtil,
  completarConfig,
  configPorDefecto,
  type AnchoColumna,
  type ColumnaImprimible,
  type ConfigImpresion,
} from '../../planificacionPdf'

const claveStorage = (programaId: number) => `planif-impresion-v1-${programaId}`

export function leerConfigImpresion(programaId: number, cols: ColumnaImprimible[]): ConfigImpresion {
  try {
    const raw = localStorage.getItem(claveStorage(programaId))
    return completarConfig(raw ? (JSON.parse(raw) as ConfigImpresion) : null, cols)
  } catch {
    return configPorDefecto(cols)
  }
}

function guardarConfig(programaId: number, cfg: ConfigImpresion) {
  try { localStorage.setItem(claveStorage(programaId), JSON.stringify(cfg)) } catch { /* sin storage: no se recuerda */ }
}

export function ImpresionModal({ programaId, columnas, cantidad, generando, error, onImprimir, onClose }: {
  programaId: number
  columnas: ColumnaImprimible[]
  cantidad: number
  generando: boolean
  error?: string
  onImprimir: (cfg: ConfigImpresion) => void
  onClose: () => void
}) {
  const [cfg, setCfg] = useState<ConfigImpresion>(() => leerConfigImpresion(programaId, columnas))
  const porKey = useMemo(() => new Map(columnas.map((c) => [c.key, c])), [columnas])
  const usado = anchoEstimado(cfg)
  const util = anchoUtil(cfg.orientacion)
  const pct = Math.round((usado / util) * 100)
  const visibles = cfg.columnas.filter((c) => c.visible).length

  const setCol = (i: number, cambio: Partial<ConfigImpresion['columnas'][number]>) =>
    setCfg((c) => ({ ...c, columnas: c.columnas.map((x, j) => (j === i ? { ...x, ...cambio } : x)) }))
  const mover = (i: number, d: -1 | 1) => setCfg((c) => {
    const j = i + d
    if (j < 0 || j >= c.columnas.length) return c
    const cols = [...c.columnas];
    [cols[i], cols[j]] = [cols[j], cols[i]]
    return { ...c, columnas: cols }
  })
  const todas = (visible: boolean) => setCfg((c) => ({
    ...c, columnas: c.columnas.map((x) => (x.key === 'localidad' ? x : { ...x, visible })),
  }))

  return (
    <div className="fixed inset-0 z-[1000] bg-black/40 flex items-start justify-center overflow-y-auto p-4" onClick={onClose}>
      <div className="bg-white rounded-lg shadow-xl w-full max-w-2xl mt-10" onClick={(e) => e.stopPropagation()}>
        <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between">
          <h3 className="font-semibold text-gov-navy">Imprimir — {cantidad} localidad(es)</h3>
          <button onClick={onClose} className="text-gray-400 hover:text-gray-700" aria-label="Cerrar">✕</button>
        </div>

        <div className="px-5 py-3 flex flex-wrap items-center gap-4 text-sm border-b border-slate-100">
          <label className="flex items-center gap-2">
            Hoja
            <select value={cfg.orientacion} onChange={(e) => setCfg((c) => ({ ...c, orientacion: e.target.value as ConfigImpresion['orientacion'] }))}
              className="border border-slate-300 rounded px-2 py-1">
              <option value="landscape">A4 horizontal</option>
              <option value="portrait">A4 vertical</option>
            </select>
          </label>
          <label className="flex items-center gap-2">
            Letra
            <select value={cfg.tamanoLetra} onChange={(e) => setCfg((c) => ({ ...c, tamanoLetra: Number(e.target.value) }))}
              className="border border-slate-300 rounded px-2 py-1">
              {[5, 6, 7, 8, 9, 10].map((n) => <option key={n} value={n}>{n} pt{n === 7 ? ' (normal)' : ''}</option>)}
            </select>
          </label>
          <div className="flex-1 min-w-[180px]">
            <div className="h-2 rounded bg-slate-100 overflow-hidden">
              <div className={`h-full ${pct > 100 ? 'bg-red-500' : pct > 90 ? 'bg-amber-400' : 'bg-green-500'}`} style={{ width: `${Math.min(pct, 100)}%` }} />
            </div>
            <div className={`text-[11px] mt-0.5 ${pct > 100 ? 'text-red-700 font-semibold' : 'text-gray-500'}`}>
              {pct > 100
                ? `Ocupa ~${pct}% de la hoja: se van a achicar las columnas. Ocultá alguna, bajá la letra o angostá anchos.`
                : `Ocupa ~${pct}% del ancho de la hoja (estimado)`}
            </div>
          </div>
        </div>

        <div className="px-5 py-2 flex items-center gap-3 text-xs text-gray-500">
          <span>{visibles} de {cfg.columnas.length} columnas</span>
          <button className="text-gov-blue" onClick={() => todas(true)}>Mostrar todas</button>
          <button className="text-gov-blue" onClick={() => todas(false)}>Ocultar todas</button>
          <button className="text-gov-blue ml-auto" onClick={() => setCfg(configPorDefecto(columnas))}>Restablecer</button>
        </div>

        <ul className="px-5 pb-3 max-h-[50vh] overflow-y-auto divide-y divide-slate-100">
          {cfg.columnas.map((c, i) => {
            const def = porKey.get(c.key)
            if (!def) return null
            const fija = c.key === 'localidad'
            return (
              <li key={c.key} className={`flex items-center gap-2 py-1.5 text-sm ${c.visible ? '' : 'opacity-50'}`}>
                <input type="checkbox" checked={c.visible} disabled={fija} onChange={(e) => setCol(i, { visible: e.target.checked })}
                  title={fija ? 'La localidad siempre se imprime' : undefined} />
                <span className="flex-1">{def.titulo}</span>
                {c.key !== 'control' && (
                  <select value={c.ancho} disabled={!c.visible} onChange={(e) => setCol(i, { ancho: e.target.value as AnchoColumna })}
                    className="text-xs border border-slate-300 rounded px-1.5 py-0.5">
                    <option value="auto">Ancho automático</option>
                    {Object.entries(ANCHOS).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
                  </select>
                )}
                <button className="text-gray-400 hover:text-gov-navy px-1 disabled:opacity-30" disabled={i === 0} onClick={() => mover(i, -1)} title="Subir">▲</button>
                <button className="text-gray-400 hover:text-gov-navy px-1 disabled:opacity-30" disabled={i === cfg.columnas.length - 1} onClick={() => mover(i, 1)} title="Bajar">▼</button>
              </li>
            )
          })}
        </ul>

        {error && <div className="mx-5 mb-2 text-sm bg-red-50 border border-red-200 text-red-700 rounded px-3 py-2">{error}</div>}
        <div className="px-5 py-3 border-t border-slate-200 flex justify-end gap-2">
          <button onClick={onClose} className="text-sm border border-slate-300 rounded px-3 py-1.5">Cancelar</button>
          <button
            disabled={generando}
            onClick={() => { guardarConfig(programaId, cfg); onImprimir(cfg) }}
            className="text-sm bg-gov-cyan text-white rounded px-3 py-1.5 disabled:opacity-40"
          >
            {generando ? 'Generando…' : '🖨 Generar PDF'}
          </button>
        </div>
      </div>
    </div>
  )
}
