// Acciones en Territorio (spec-datos-externos-acciones-territorio.md §8, ADR-037): bloques que
// usan el Tablero de Gobierno y la Ficha de Localidad. Reglas de la spec:
// - lo que ya tenemos de otra fuente no llega (lo filtra el backend);
// - "revisar" se marca como posible duplicado y no suma;
// - montos siempre con su moneda; pesos y dólares nunca se suman;
// - detalle y comentarios contraídos, se expanden al hacer clic en la fila.
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { Fragment, useState } from 'react'
import { BarChart } from '../../../shared/components/informe/BarChart'
import {
  tableroApi,
  type AccionTerritorio,
  type AnuncioTerritorio,
  type FiltroAcciones,
  type MontoMoneda,
  type ResumenAccionesTerritorio,
} from '../api/tablero.api'
import { Aviso, Cargando, Kpi, Kpis, Panel } from './Bloques'
import { fmtFecha, fmtMontoCorto, fmtMontoMoneda, fmtN, fmtPct } from '../formato'

const POR_PAGINA = 25

export const EJES = [
  'PRODUCTIVA Y DESARROLLISTA',
  'INCLUSIVA Y SOSTENIBLE',
  'ACCESIBLE E INTEGRADA',
  'SEGURA Y PROTEGIDA',
  'FEDERAL E INNOVADORA',
]

const capital = (s: string | null | undefined) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '—')
/** Los anuncios traen "CÓRDOBA PRODUCTIVA Y …"; las acciones, el eje sin "Córdoba". */
const ejeCorto = (e: string | null | undefined) => capital(e?.replace(/^C[ÓO]RDOBA\s+/i, '') ?? null)

function montos(ms: MontoMoneda[]) {
  if (!ms.length) return 'sin montos cargados'
  return ms.map((m) => fmtMontoCorto(m.monto, m.moneda)).join(' · ')
}

function EstadoAccion({ estado }: { estado: string | null }) {
  const e = (estado ?? '').toUpperCase()
  const cls = e.startsWith('CUMPLIDO') ? 'bg-emerald-50 text-emerald-700'
    : e.startsWith('EN EJECU') ? 'bg-sky-50 text-sky-700'
    : e.startsWith('PENDIENTE') ? 'bg-amber-50 text-amber-700'
    : 'bg-slate-100 text-slate-600'
  return <span className={`inline-block whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded-full ${cls}`}>{capital(estado)}</span>
}

function Relacion({ relacion }: { relacion: AccionTerritorio['relacion'] }) {
  if (relacion === 'revisar')
    return <span className="inline-block whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded-full bg-orange-50 text-orange-700" title="Puede estar repetida con un dato que ya tenemos: no suma en los totales">Posible duplicado</span>
  if (relacion === 'complementa')
    return <span className="inline-block whitespace-nowrap text-[11px] font-semibold px-2 py-0.5 rounded-full bg-violet-50 text-violet-700" title="Entrega con fecha del Fondo Permanente: complementa las etapas que ya tenemos">Complementa</span>
  return null
}

// ── Resumen ──────────────────────────────────────────────────────────────────

export function ResumenAcciones({ r, conGraficos = true }: { r: ResumenAccionesTerritorio; conGraficos?: boolean }) {
  const a = r.acciones
  const ars = a.montos.find((m) => m.moneda === 'ARS')
  const usd = a.montos.find((m) => m.moneda === 'USD')
  return (
    <div className="space-y-4">
      <Kpis>
        <Kpi label="Acciones" valor={fmtN(a.cantidad)} detalle={a.a_revisar ? `+ ${fmtN(a.a_revisar)} a revisar (no suman)` : undefined} />
        <Kpi label="Inversión en pesos" valor={fmtMontoCorto(ars?.monto ?? null, 'ARS')} detalle={ars ? `${fmtN(ars.cantidad_con_monto)} acciones con monto` : 'sin montos cargados'} />
        {usd && <Kpi label="Inversión en dólares" valor={fmtMontoMoneda(usd.monto, 'USD')} detalle={`${fmtN(usd.cantidad_con_monto)} acciones con monto`} />}
        <Kpi label="Anuncios" valor={fmtN(r.anuncios.cantidad)} />
        <Kpi
          label="Cumplidas"
          valor={fmtPct(a.cantidad ? (a.por_estado.find((e) => e.clave?.toUpperCase().startsWith('CUMPLIDO'))?.cantidad ?? 0) / a.cantidad : null)}
          detalle="de las acciones"
        />
      </Kpis>
      {conGraficos && a.cantidad > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel titulo="Por eje de gobierno">
            <BarChart labels={a.por_eje.map((e) => ejeCorto(e.clave))} values={a.por_eje.map((e) => e.cantidad)} horizontal height={Math.max(160, a.por_eje.length * 30)} />
            <ul className="mt-2 text-xs text-gray-500 space-y-0.5">
              {a.por_eje.map((e) => <li key={e.clave ?? '-'}>{ejeCorto(e.clave)}: {montos(e.montos)}</li>)}
            </ul>
          </Panel>
          <Panel titulo="Por ministerio">
            <BarChart labels={a.por_ministerio.map((e) => capital(e.clave))} values={a.por_ministerio.map((e) => e.cantidad)} horizontal height={Math.max(180, a.por_ministerio.length * 22)} />
          </Panel>
        </div>
      )}
    </div>
  )
}

// ── Tabla de acciones ────────────────────────────────────────────────────────

export function TablaAcciones({ filtro, vacio }: { filtro: FiltroAcciones; vacio: string }) {
  const [pagina, setPagina] = useState(0)
  const [abierta, setAbierta] = useState<number | null>(null)
  const clave = JSON.stringify(filtro)
  const [claveAnterior, setClaveAnterior] = useState(clave)
  if (clave !== claveAnterior) {
    // Filtro nuevo: volver a la primera página.
    setClaveAnterior(clave)
    setPagina(0)
    setAbierta(null)
  }
  const q = useQuery({
    queryKey: ['tablero-gobierno', 'acciones-territorio', 'acciones', filtro, pagina],
    queryFn: () => tableroApi.acciones({ ...filtro, limit: POR_PAGINA, offset: pagina * POR_PAGINA }),
    placeholderData: keepPreviousData,
  })
  if (q.isError) return <Aviso tono="error">No pudimos cargar las acciones. Probá de nuevo en un rato.</Aviso>
  if (!q.data) return <Cargando />
  const { items, total } = q.data
  if (!total) return <Aviso tono="warn">{vacio}</Aviso>
  const paginas = Math.ceil(total / POR_PAGINA)

  return (
    <div className="space-y-2">
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs uppercase tracking-wide text-gray-500 border-b border-slate-200">
              <th className="py-2 pr-2 w-6" aria-label="Detalle" />
              <th className="py-2 pr-3">Fecha</th>
              <th className="py-2 pr-3">Lugar</th>
              <th className="py-2 pr-3">Ministerio</th>
              <th className="py-2 pr-3">Acción</th>
              <th className="py-2 pr-3">Estado</th>
              <th className="py-2 pr-3 text-right">Monto</th>
            </tr>
          </thead>
          <tbody>
            {items.map((a) => {
              const abiertaFila = abierta === a.id
              const tieneTexto = Boolean(a.detalle || a.comentarios)
              return (
                <Fragment key={a.id}>
                  <tr
                    className={`border-b border-slate-100 align-top ${tieneTexto ? 'cursor-pointer hover:bg-slate-50' : ''} ${abiertaFila ? 'bg-slate-50' : ''}`}
                    onClick={() => tieneTexto && setAbierta(abiertaFila ? null : a.id)}
                  >
                    <td className="py-2 pr-2">
                      {tieneTexto && (
                        <button
                          type="button"
                          aria-expanded={abiertaFila}
                          aria-label={abiertaFila ? 'Ocultar detalle' : 'Ver detalle'}
                          onClick={(e) => { e.stopPropagation(); setAbierta(abiertaFila ? null : a.id) }}
                          className="text-gov-blue font-bold w-5"
                        >
                          {abiertaFila ? '−' : '+'}
                        </button>
                      )}
                    </td>
                    <td className="py-2 pr-3 whitespace-nowrap">{a.fecha ? fmtFecha(a.fecha) : a.anio ?? '—'}</td>
                    <td className="py-2 pr-3">
                      {a.nivel_territorial === 'localidad' ? capital(a.localidad) : (
                        <span title="Acción de nivel departamental o de un paraje sin localidad en el padrón">
                          {a.localidad.toUpperCase().startsWith('TODO EL') ? 'Todo el departamento' : capital(a.localidad)}
                          <span className="text-gray-400"> · {capital(a.departamento)}</span>
                        </span>
                      )}
                    </td>
                    <td className="py-2 pr-3">{capital(a.ministerio)}</td>
                    <td className="py-2 pr-3">
                      <div className="max-w-[380px]">{a.accion ?? '—'}</div>
                      <div className="text-xs text-gray-500">
                        {[a.tipo && capital(a.tipo), a.eje && ejeCorto(a.eje)].filter(Boolean).join(' · ')}
                        {a.avance != null && ` · avance ${fmtPct(a.avance)}`}
                      </div>
                      <Relacion relacion={a.relacion} />
                    </td>
                    <td className="py-2 pr-3"><EstadoAccion estado={a.estado} /></td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap tabular-nums">{fmtMontoMoneda(a.monto, a.moneda)}</td>
                  </tr>
                  {abiertaFila && (
                    <tr className="border-b border-slate-200 bg-slate-50">
                      <td />
                      <td colSpan={6} className="pb-3 pr-3 text-sm text-gray-700 space-y-2">
                        {a.detalle && (
                          <div>
                            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Detalle</div>
                            <p className="whitespace-pre-wrap">{a.detalle}</p>
                          </div>
                        )}
                        {a.comentarios && (
                          <div>
                            <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Comentarios</div>
                            <p className="whitespace-pre-wrap">{a.comentarios}</p>
                          </div>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <Paginador pagina={pagina} paginas={paginas} total={total} cargando={q.isFetching} onCambiar={setPagina} />
    </div>
  )
}

// ── Tabla de anuncios ────────────────────────────────────────────────────────

export function TablaAnuncios({ filtro, vacio }: { filtro: FiltroAcciones; vacio: string }) {
  const [pagina, setPagina] = useState(0)
  const [abierto, setAbierto] = useState<number | null>(null)
  const clave = JSON.stringify(filtro)
  const [claveAnterior, setClaveAnterior] = useState(clave)
  if (clave !== claveAnterior) {
    setClaveAnterior(clave)
    setPagina(0)
    setAbierto(null)
  }
  const q = useQuery({
    queryKey: ['tablero-gobierno', 'acciones-territorio', 'anuncios', filtro, pagina],
    queryFn: () => tableroApi.anuncios({ ...filtro, limit: POR_PAGINA, offset: pagina * POR_PAGINA }),
    placeholderData: keepPreviousData,
  })
  if (q.isError) return <Aviso tono="error">No pudimos cargar los anuncios. Probá de nuevo en un rato.</Aviso>
  if (!q.data) return <Cargando />
  const { items, total } = q.data
  if (!total) return <Aviso tono="warn">{vacio}</Aviso>

  return (
    <div className="space-y-2">
      <ul className="divide-y divide-slate-100">
        {items.map((a: AnuncioTerritorio) => {
          const abiertoFila = abierto === a.id_origen
          return (
            <li key={a.id_origen} className="py-2">
              <button
                type="button"
                aria-expanded={abiertoFila}
                onClick={() => setAbierto(abiertoFila ? null : a.id_origen)}
                className="w-full text-left flex flex-wrap items-start gap-x-3 gap-y-1"
              >
                <span className="text-gov-blue font-bold w-4">{abiertoFila ? '−' : '+'}</span>
                <span className="text-sm text-gray-500 w-20 shrink-0">{fmtFecha(a.fecha)}</span>
                <span className="flex-1 min-w-[220px] text-sm text-gov-navy">{a.anuncio ?? '—'}</span>
                <EstadoAccion estado={a.estado_desagregado ?? a.estado} />
              </button>
              <div className="ml-7 text-xs text-gray-500">
                {[a.ministerio, a.eje && ejeCorto(a.eje), a.alcance].filter(Boolean).join(' · ')}
                {a.fuente === 'gobierno' && ' · también en la planilla de Gobierno'}
              </div>
              {abiertoFila && (
                <div className="ml-7 mt-2 text-sm text-gray-700 space-y-1">
                  {a.detalle && <p className="whitespace-pre-wrap">{a.detalle}</p>}
                  {a.fuentes.length > 0 && (
                    <ul className="space-y-0.5">
                      {a.fuentes.map((u) => (
                        <li key={u}>
                          <a href={u} target="_blank" rel="noopener noreferrer" className="text-gov-blue hover:underline break-all">{u}</a>
                        </li>
                      ))}
                    </ul>
                  )}
                  {!a.detalle && !a.fuentes.length && <p className="text-gray-400">Sin detalle ni fuentes cargadas.</p>}
                </div>
              )}
            </li>
          )
        })}
      </ul>
      <Paginador pagina={pagina} paginas={Math.ceil(total / POR_PAGINA)} total={total} cargando={q.isFetching} onCambiar={setPagina} />
    </div>
  )
}

function Paginador({ pagina, paginas, total, cargando, onCambiar }: {
  pagina: number; paginas: number; total: number; cargando: boolean; onCambiar: (p: number) => void
}) {
  return (
    <div className="flex items-center justify-between text-xs text-gray-500">
      <span>{fmtN(total)} en total{cargando ? ' · cargando…' : ''}</span>
      {paginas > 1 && (
        <div className="flex items-center gap-2">
          <button type="button" disabled={pagina === 0} onClick={() => onCambiar(pagina - 1)} className="border rounded px-2 py-1 disabled:opacity-40">Anterior</button>
          <span>Página {pagina + 1} de {fmtN(paginas)}</span>
          <button type="button" disabled={pagina >= paginas - 1} onClick={() => onCambiar(pagina + 1)} className="border rounded px-2 py-1 disabled:opacity-40">Siguiente</button>
        </div>
      )}
    </div>
  )
}
