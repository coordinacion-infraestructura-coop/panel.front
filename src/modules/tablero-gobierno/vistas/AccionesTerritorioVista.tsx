import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useDeferredValue, useState } from 'react'
import { tableroApi, type FiltroAcciones } from '../api/tablero.api'
import { EJES, ResumenAcciones, TablaAcciones, TablaAnuncios } from '../components/AccionesTerritorio'
import { Aviso, Cargando, Fuente, Panel } from '../components/Bloques'
import type { ContextoTablero } from './contexto'

const capital = (s: string | null) => (s ? s.charAt(0) + s.slice(1).toLowerCase() : '—')

/** Filtro territorial: la localidad elegida (código INDEC) o el departamento (incluye las
 * acciones departamentales y las de parajes). Sin nada, toda la provincia. */
export function filtroTerritorial(ctx: Pick<ContextoTablero, 'localidad' | 'departamento' | 'codigos'>): FiltroAcciones {
  if (ctx.localidad) return { codigos: ctx.codigos }
  if (ctx.departamento) return { departamento: ctx.departamento }
  return {}
}

function Select({ etiqueta, valor, opciones, onChange }: {
  etiqueta: string; valor: string; opciones: { valor: string; texto: string }[]; onChange: (v: string) => void
}) {
  return (
    <label className="text-xs text-gray-500 flex flex-col gap-1">
      {etiqueta}
      <select value={valor} onChange={(e) => onChange(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm text-gov-navy bg-white min-w-[160px]">
        <option value="">Todos</option>
        {opciones.map((o) => <option key={o.valor} value={o.valor}>{o.texto}</option>)}
      </select>
    </label>
  )
}

/** Acciones en Territorio (spec-datos-externos-acciones-territorio.md §8.2, ADR-037): lo que los
 * ministerios cargan en el tablero provincial, sin lo que ya tenemos de otra fuente. */
export function AccionesTerritorioVista({ ctx, seccion }: { ctx: ContextoTablero; seccion: 'acciones' | 'anuncios' }) {
  const territorio = filtroTerritorial(ctx)
  const [anio, setAnio] = useState('')
  const [ministerio, setMinisterio] = useState('')
  const [eje, setEje] = useState('')
  const [estado, setEstado] = useState('')
  const [texto, setTexto] = useState('')
  const q = useDeferredValue(texto.trim())

  const base: FiltroAcciones = { ...territorio, anio: anio ? Number(anio) : undefined }
  const resumen = useQuery({
    queryKey: ['tablero-gobierno', 'acciones-territorio', 'resumen', base],
    queryFn: () => tableroApi.accionesResumen(base),
    placeholderData: keepPreviousData,
  })
  if (resumen.isError) return <Aviso tono="error">No pudimos cargar las acciones en territorio. Probá de nuevo en un rato.</Aviso>
  if (!resumen.data) return <Cargando />
  const r = resumen.data
  if (!r.actualizado) return <Aviso tono="warn">Todavía no hay datos sincronizados del tablero Acciones en Territorio.</Aviso>

  const filtro: FiltroAcciones = { ...base, ministerio: ministerio || undefined, eje: eje || undefined, estado: estado || undefined, q: q || undefined }
  const fuenteEje = seccion === 'acciones' ? r.acciones.por_eje : r.anuncios.por_eje
  const ejes = seccion === 'acciones' ? EJES : fuenteEje.map((e) => e.clave).filter((e): e is string => Boolean(e))
  const ministerios = (seccion === 'acciones' ? r.acciones.por_ministerio : r.anuncios.por_ministerio).map((m) => m.clave).filter((m): m is string => Boolean(m))
  const estados = (seccion === 'acciones' ? r.acciones.por_estado : r.anuncios.por_estado).map((m) => m.clave).filter((m): m is string => Boolean(m))

  return (
    <div className="space-y-4">
      <ResumenAcciones r={r} conGraficos={seccion === 'acciones'} />

      <Panel titulo={seccion === 'acciones' ? 'Acciones' : 'Anuncios'} ayuda="Hacé clic en una fila para ver el detalle y los comentarios.">
        <div className="flex flex-wrap items-end gap-3 mb-3">
          <Select etiqueta="Año" valor={anio} onChange={setAnio}
            opciones={r.acciones.por_anio.filter((a) => a.clave).sort((a, b) => Number(b.clave) - Number(a.clave)).map((a) => ({ valor: a.clave!, texto: a.clave! }))} />
          <Select etiqueta="Ministerio" valor={ministerio} onChange={setMinisterio} opciones={ministerios.map((m) => ({ valor: m, texto: capital(m) }))} />
          <Select etiqueta="Eje" valor={eje} onChange={setEje} opciones={ejes.map((e) => ({ valor: e, texto: capital(e.replace(/^C[ÓO]RDOBA\s+/i, '')) }))} />
          <Select etiqueta="Estado" valor={estado} onChange={setEstado} opciones={estados.map((e) => ({ valor: e, texto: capital(e) }))} />
          {seccion === 'acciones' && (
            <label className="text-xs text-gray-500 flex flex-col gap-1 flex-1 min-w-[180px]">
              Buscar
              <input type="search" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={100} placeholder="Acción, detalle o localidad"
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm text-gov-navy" />
            </label>
          )}
        </div>
        {seccion === 'acciones'
          ? <TablaAcciones filtro={filtro} vacio="No hay acciones para este filtro." />
          : <TablaAnuncios filtro={filtro} vacio="No hay anuncios para este filtro." />}
      </Panel>

      {r.acciones.a_revisar > 0 && seccion === 'acciones' && (
        <Aviso>
          {r.acciones.a_revisar} acciones pueden estar repetidas con datos que ya tenemos (obras, FOCOM, gas): se muestran con la marca
          "Posible duplicado" y no suman en los totales.
        </Aviso>
      )}
      <Fuente>
        tablero provincial "Acciones en Territorio" (sincronizado a diario). No se muestran las acciones que ya vienen de otras fuentes del
        sistema (obras, FOCOM, préstamos del Fondo Permanente, acciones de gas y anuncios de la planilla de Gobierno).
      </Fuente>
    </div>
  )
}
