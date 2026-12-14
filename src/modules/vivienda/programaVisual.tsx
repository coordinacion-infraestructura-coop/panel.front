// Referencia visual por programa (pedido del área técnica, 2026-12-04 — spec checklist v1.8.0):
// cada pantalla de carga muestra en qué programa se está trabajando, con el color del programa,
// para que un operador no cargue datos en el programa equivocado. Mismos colores que el
// Tablero analítico (naranja / celeste / verde), definidos acá una sola vez.
import type { ReactNode } from 'react'

export type ProgramaVisual = 'cc' | 'ch' | 'ml'

export const PROGRAMA_VISUAL: Record<ProgramaVisual, { nombre: string; color: string; fondo: string }> = {
  cc: { nombre: 'Cordón Cuneta y Adoquinado', color: '#d17612', fondo: '#fdf3e7' }, // naranja (gov-orange)
  ch: { nombre: 'Córdoba Hogar', color: '#398ebd', fondo: '#eaf4fa' },              // celeste (gov-blue)
  ml: { nombre: 'Mi Lugar', color: '#16a34a', fondo: '#eaf7ee' },                   // verde
}

/** Franja de color con el nombre del programa, para el encabezado de cada pantalla. */
export function ProgramaBanda({ programa, children }: { programa: ProgramaVisual; children?: ReactNode }) {
  const v = PROGRAMA_VISUAL[programa]
  return (
    <div
      className="flex items-center gap-2 rounded-lg border-l-[6px] px-3 py-1.5 text-sm"
      style={{ borderLeftColor: v.color, backgroundColor: v.fondo }}
    >
      <span className="w-2.5 h-2.5 rounded-full flex-shrink-0" style={{ backgroundColor: v.color }} aria-hidden="true" />
      <span className="text-[11px] font-bold uppercase tracking-wide text-gray-500">Programa</span>
      <span className="font-bold" style={{ color: v.color }}>{v.nombre}</span>
      {children}
    </div>
  )
}
