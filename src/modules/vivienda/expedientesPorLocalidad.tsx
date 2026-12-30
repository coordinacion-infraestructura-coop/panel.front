// Varios expedientes por localidad en CC / CH / ML.
// Spec docs/files/spec-vivienda-varios-expedientes-por-localidad.md (v1.0.0):
// una fila por expediente. La localidad puede repetirse y el número de
// expediente no (409 EXPEDIENTE_DUPLICADO). En CC/CH, una localidad repetida
// sin número da 422 EXPEDIENTE_REQUERIDO (D1).
import { normalizeName } from '../../shared/utils/normalizeName'

export function claveLocalidad(nombre: string | null | undefined, departamento: string | null | undefined): string {
  return `${normalizeName(nombre ?? '')}|${normalizeName(departamento ?? '')}`
}

/** Filas activas por localidad, para mostrar "N exptes." junto al nombre. */
export function agruparPorLocalidad<T>(
  filas: T[],
  nombre: (f: T) => string | null | undefined,
  departamento: (f: T) => string | null | undefined,
): Map<string, T[]> {
  const m = new Map<string, T[]>()
  for (const f of filas) {
    const k = claveLocalidad(nombre(f), departamento(f))
    const lista = m.get(k)
    if (lista) lista.push(f)
    else m.set(k, [f])
  }
  return m
}

export function BadgeExpedientes({ cantidad }: { cantidad: number }) {
  if (cantidad < 2) return null
  return (
    <span
      className="ml-1.5 px-1.5 py-0.5 rounded-full text-[10px] font-semibold normal-case whitespace-nowrap align-middle"
      style={{ background: '#FFF3E0', color: '#E65100' }}
      title={`Esta localidad tiene ${cantidad} expedientes en el panel`}
    >
      {cantidad} exptes.
    </span>
  )
}

/** Título de modal o panel: "SERRANO · Expte. 0135-047383/2026", para no confundir dos fichas de la misma localidad. */
export function conExpediente(nombre: string, expediente: string | null | undefined): string {
  return expediente ? `${nombre} · Expte. ${expediente}` : nombre
}

export interface ConflictoExpediente {
  existingId: string
  mensaje: string
}

/** 409 EXPEDIENTE_DUPLICADO o 422 EXPEDIENTE_REQUERIDO → datos para el aviso con "Ir a editar". */
export function conflictoExpediente(err: unknown): ConflictoExpediente | null {
  const detail = (err as { response?: { data?: { detail?: { code?: string; existing_id?: string; message?: string } } } })
    ?.response?.data?.detail
  if (
    detail && typeof detail === 'object'
    && (detail.code === 'EXPEDIENTE_DUPLICADO' || detail.code === 'EXPEDIENTE_REQUERIDO')
    && detail.existing_id
  ) {
    return { existingId: detail.existing_id, mensaje: detail.message ?? 'Ese expediente ya está en el panel.' }
  }
  return null
}

/** Aviso del alta cuando la localidad elegida ya tiene registros en el panel. */
export function AvisoLocalidadConExpedientes({
  existentes, exigirNumero = true,
}: {
  existentes: { id: string; expediente?: string | null }[]
  exigirNumero?: boolean
}) {
  if (existentes.length === 0) return null
  const numeros = existentes.map((e) => e.expediente || 'sin N°').join(', ')
  return (
    <p role="status" className="text-xs text-sky-900 bg-sky-50 border border-sky-200 rounded px-3 py-2">
      Esta localidad ya tiene {existentes.length} {existentes.length === 1 ? 'expediente' : 'expedientes'} en el panel
      ({numeros}). Se va a cargar uno nuevo
      {exigirNumero ? ': completá el N° de expediente.' : '.'}
    </p>
  )
}
