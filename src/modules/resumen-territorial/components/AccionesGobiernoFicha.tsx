// Sección "Acciones del Gobierno" de la Ficha de Localidad
// (spec-datos-externos-acciones-territorio.md §8.1, ADR-037). Solo Admin y Autoridad, como el
// resto del Tablero de Gobierno: para los demás roles no se muestra.
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { usePortalUser } from '../../../shared/hooks/usePortalUser'
import { tableroApi } from '../../tablero-gobierno/api/tablero.api'
import { ResumenAcciones, TablaAcciones, TablaAnuncios } from '../../tablero-gobierno/components/AccionesTerritorio'
import { fmtFecha } from '../../tablero-gobierno/formato'

const ROLES = ['Admin', 'Autoridad']

export function AccionesGobiernoFicha({ idGeo }: { idGeo: string | null }) {
  const { data: usuario } = usePortalUser()
  const habilitado = !!usuario && ROLES.includes(usuario.rol) && !!idGeo
  const [pestana, setPestana] = useState<'acciones' | 'anuncios'>('acciones')

  // El código INDEC de la localidad sale del filtro del Tablero (puente id_geo ↔ INDEC).
  const meta = useQuery({ queryKey: ['tablero-gobierno', 'meta'], queryFn: tableroApi.meta, staleTime: 5 * 60_000, enabled: habilitado })
  const codigo = meta.data?.localidades.find((l) => l.id_geo === idGeo)?.codigo_indec
  const filtro = { codigos: codigo ? [codigo] : undefined }
  const resumen = useQuery({
    queryKey: ['tablero-gobierno', 'acciones-territorio', 'resumen', filtro],
    queryFn: () => tableroApi.accionesResumen(filtro),
    enabled: habilitado && !!codigo,
    staleTime: 2 * 60_000,
  })

  if (!usuario || !ROLES.includes(usuario.rol)) return null

  const cuerpo = (() => {
    if (!idGeo || (meta.data && !codigo)) return <p className="text-sm text-gray-400 italic">Esta localidad no tiene código de gobierno local: no se pueden cruzar sus acciones.</p>
    if (meta.isError || resumen.isError) return <p className="text-sm text-red-600">No pudimos cargar las acciones del Gobierno. Probá de nuevo en un rato.</p>
    if (!resumen.data) return <p className="text-sm text-gray-400">Cargando…</p>
    if (!resumen.data.actualizado) return <p className="text-sm text-gray-400 italic">Todavía no hay datos sincronizados del tablero Acciones en Territorio.</p>
    return (
      <div className="space-y-4">
        <ResumenAcciones r={resumen.data} />
        <div className="inline-flex border border-slate-200 rounded-md overflow-hidden" role="tablist" aria-label="Acciones o anuncios">
          {(['acciones', 'anuncios'] as const).map((p) => (
            <button key={p} type="button" role="tab" aria-selected={pestana === p} onClick={() => setPestana(p)}
              className={`text-sm px-3 py-1.5 ${pestana === p ? 'bg-slate-100 font-semibold text-gov-navy' : 'text-gray-500'}`}>
              {p === 'acciones' ? `Acciones (${resumen.data.acciones.cantidad + resumen.data.acciones.a_revisar})` : `Anuncios (${resumen.data.anuncios.cantidad})`}
            </button>
          ))}
        </div>
        {pestana === 'acciones'
          ? <TablaAcciones filtro={filtro} vacio="Sin acciones del Gobierno registradas para esta localidad." />
          : <TablaAnuncios filtro={filtro} vacio="Sin anuncios registrados para esta localidad." />}
        <p className="text-[11px] text-gray-400">
          Fuente: tablero provincial "Acciones en Territorio", actualizado el {fmtFecha(resumen.data.actualizado)}. No repite lo que ya
          muestran otras secciones (obras, FOCOM, Fondo Permanente, gas, anuncios de Gobierno). Hacé clic en una fila para ver el detalle.
        </p>
      </div>
    )
  })()

  return (
    <div className="px-6 py-5">
      <div className="flex items-center gap-2 mb-3">
        <span aria-hidden>🗺️</span>
        <h3 className="text-base font-bold text-gov-navy">Acciones del Gobierno</h3>
        <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Acceso restringido</span>
      </div>
      {cuerpo}
    </div>
  )
}
