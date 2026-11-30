// Planilla imprimible de la planificación de programas (spec-privada-planificacion-programas.md
// §8). Es para control manual: el funcionario la imprime filtrada (casi siempre un departamento
// o una localidad) y marca con lapicera. Estética simple a propósito: título en negrita, nombres
// de columna, datos, el color del estado (o de la prioridad) en cada fila, y una columna vacía
// para el check. Qué columnas van, en qué orden y con qué ancho lo elige quien imprime
// (`ImpresionModal`), junto con el tamaño de letra y la orientación.

import type { Columna, Estado, FilaPlan, Prioridad, Programa } from './api/planificacion.api'
import { generoIntendente, textoVinculado } from './api/planificacion.api'

type RGB = [number, number, number]
const rgb = (hex: string | null | undefined): RGB | undefined => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec((hex ?? '').trim())
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : undefined
}
const fmtNum = (n: number | null | undefined) => (n == null ? '' : n.toLocaleString('es-AR'))
const fmtFecha = (iso: string | null | undefined) => (iso ? iso.slice(0, 10).split('-').reverse().join('/') : '')
const fmtMonto = (n: number | null | undefined) => {
  if (n == null) return ''
  if (Math.abs(n) >= 1_000_000) return `$${(n / 1_000_000).toLocaleString('es-AR', { maximumFractionDigits: 1 })} M`
  return `$${n.toLocaleString('es-AR')}`
}
const siNo = (v: boolean | null | undefined) => (v == null ? '' : v ? 'Sí' : 'No')

// ── columnas imprimibles ───────────────────────────────────────────────────────

export type AnchoColumna = 'auto' | 'angosta' | 'media' | 'ancha' | 'muy_ancha'
/** Ancho en puntos de cada opción (A4 horizontal útil ≈ 786 pt, vertical ≈ 539 pt). */
export const ANCHOS: Record<Exclude<AnchoColumna, 'auto'>, { pt: number; etiqueta: string }> = {
  angosta: { pt: 40, etiqueta: 'Angosta' },
  media: { pt: 70, etiqueta: 'Media' },
  ancha: { pt: 110, etiqueta: 'Ancha' },
  muy_ancha: { pt: 170, etiqueta: 'Muy ancha' },
}
/** Ancho que se estima para una columna "auto" al calcular si la tabla entra en la hoja. */
export const ANCHO_AUTO_ESTIMADO = 55

export interface ColumnaImprimible {
  key: string
  titulo: string
  anchoSugerido: AnchoColumna
  derecha?: boolean
  negrita?: boolean
  valor: (f: FilaPlan) => string
}

export interface ContextoColumnas {
  programa: Programa
  prioridades: Prioridad[]
  estados: Estado[]
  columnas: Columna[]
}

/** Todas las columnas que se pueden imprimir, en el orden de la pantalla. */
export function columnasImprimibles(c: ContextoColumnas): ColumnaImprimible[] {
  const prioById = new Map(c.prioridades.map((x) => [x.id, x]))
  const estById = new Map(c.estados.map((x) => [x.id, x]))
  const conPanel = !!c.programa.fuente
  const valorColumna = (col: Columna, v: unknown): string => {
    if (v == null || v === '') return ''
    if (typeof v === 'boolean') return v ? 'Sí' : 'No'
    if (col.tipo === 'monto') return fmtMonto(Number(v))
    if (col.tipo === 'numero') return fmtNum(Number(v))
    if (col.tipo === 'fecha') return fmtFecha(String(v))
    return String(v)
  }
  const cols: ColumnaImprimible[] = [
    { key: 'control', titulo: 'Casilla de control', anchoSugerido: 'auto', valor: () => '' },
    { key: 'localidad', titulo: 'Localidad', anchoSugerido: 'ancha', negrita: true, valor: (f) => f.localidad },
    { key: 'tipo', titulo: 'Tipo', anchoSugerido: 'auto', valor: (f) => (f.tipo_localidad ? f.tipo_localidad.slice(0, 1).toUpperCase() : '') },
    { key: 'habitantes', titulo: 'Habitantes', anchoSugerido: 'auto', derecha: true, valor: (f) => fmtNum(f.habitantes) },
    { key: 'copart', titulo: 'Copart. anual', anchoSugerido: 'auto', derecha: true, valor: (f) => fmtMonto(f.coparticipacion_anual?.monto) },
    {
      key: 'visita', titulo: 'Visita gob.', anchoSugerido: 'auto',
      valor: (f) => (f.visita_gobernador == null ? '' : f.visita_gobernador.visitada ? `Sí ${fmtFecha(f.visita_gobernador.fecha_ultima)}`.trim() : 'No'),
    },
    { key: 'semaforo', titulo: 'Semáforo', anchoSugerido: 'auto', valor: (f) => f.semaforo ?? '' },
    { key: 'intendente', titulo: 'Intendente/a', anchoSugerido: 'auto', valor: (f) => generoIntendente(f) },
  ]
  if (conPanel) {
    cols.push({
      key: 'en_panel', titulo: '¿En el panel?', anchoSugerido: 'auto',
      valor: (f) => (f.en_panel
        ? f.en_panel.estado === 'si'
          ? ['Sí', ...f.en_panel.lineas.map((l) => l.estado_general?.label).filter(Boolean)].join(' · ')
          : f.en_panel.estado === 'no' ? 'No' : 'Sin dato'
        : ''),
    })
  }
  cols.push(
    { key: 'prioridad', titulo: 'Prioridad', anchoSugerido: 'auto', valor: (f) => (f.prioridad_id != null ? prioById.get(f.prioridad_id)?.nombre ?? '' : '') },
    { key: 'estado', titulo: 'Estado', anchoSugerido: 'auto', valor: (f) => (f.estado_id != null ? estById.get(f.estado_id)?.nombre ?? '' : '') },
    { key: 'ok_gob', titulo: 'OK gob.', anchoSugerido: 'auto', valor: (f) => siNo(f.ok_gobernador_panel ?? f.ok_gobernador) },
    ...c.columnas.map((col): ColumnaImprimible => (col.tipo === 'vinculada'
      ? {
          // Dato del panel del programa (spec §14): solo lectura, se formatea según su tipo.
          key: `col:${col.clave}`,
          titulo: col.nombre,
          anchoSugerido: 'auto',
          derecha: ['cantidad_viviendas', 'monto', 'lotes', 'superficie', 'valor_fiscal', 'costo_total_infra',
            'cordon_cuneta_ml', 'adoquinado_m2', 'entregado', 'en_curso'].includes(col.campo_fuente ?? ''),
          valor: (f) => textoVinculado(f.vinculados?.[col.clave]),
        }
      : {
          key: `col:${col.clave}`,
          titulo: col.nombre,
          anchoSugerido: col.tipo === 'texto_largo' ? 'muy_ancha' : 'auto',
          derecha: col.tipo === 'monto' || col.tipo === 'numero',
          valor: (f) => valorColumna(col, f.valores[col.clave]),
        })),
  )
  return cols
}

// ── configuración de la impresión ──────────────────────────────────────────────

export interface ConfigImpresion {
  /** Columnas en el orden en que se imprimen; las que no están o tienen `visible: false` no van. */
  columnas: { key: string; visible: boolean; ancho: AnchoColumna }[]
  orientacion: 'landscape' | 'portrait'
  tamanoLetra: number
}

export function configPorDefecto(cols: ColumnaImprimible[]): ConfigImpresion {
  return {
    columnas: cols.map((c) => ({ key: c.key, visible: true, ancho: c.anchoSugerido })),
    orientacion: 'landscape',
    tamanoLetra: 7,
  }
}

/** Une una configuración guardada con las columnas de hoy: descarta las que ya no existen y
 * agrega al final, visibles, las nuevas. */
export function completarConfig(guardada: ConfigImpresion | null, cols: ColumnaImprimible[]): ConfigImpresion {
  const base = configPorDefecto(cols)
  if (!guardada) return base
  const existe = new Set(cols.map((c) => c.key))
  const conservadas = guardada.columnas.filter((c) => existe.has(c.key))
  const ya = new Set(conservadas.map((c) => c.key))
  return {
    columnas: [...conservadas, ...base.columnas.filter((c) => !ya.has(c.key))],
    orientacion: guardada.orientacion === 'portrait' ? 'portrait' : 'landscape',
    tamanoLetra: Math.min(10, Math.max(5, Number(guardada.tamanoLetra) || 7)),
  }
}

const MARGEN = 28
const ANCHO_CONTROL = 18
/** Ancho útil de la hoja en puntos. */
export const anchoUtil = (orientacion: ConfigImpresion['orientacion']) => (orientacion === 'landscape' ? 842 : 595) - MARGEN * 2

/** Ancho estimado de la tabla con esa configuración (para avisar si no entra). */
export function anchoEstimado(cfg: ConfigImpresion): number {
  return cfg.columnas.filter((c) => c.visible).reduce((s, c) => {
    if (c.key === 'control') return s + ANCHO_CONTROL
    const base = c.ancho === 'auto' ? ANCHO_AUTO_ESTIMADO : ANCHOS[c.ancho].pt
    return s + base * (cfg.tamanoLetra / 7)
  }, 0)
}

// ── PDF ────────────────────────────────────────────────────────────────────────

export interface ImpresionPlanificacion extends ContextoColumnas {
  filas: FilaPlan[]
  /** Nombre en negrita del encabezado: el departamento o la localidad filtrada. */
  titulo: string
  /** Filtros aplicados, en texto (va debajo del título). */
  filtros: string
  config: ConfigImpresion
}

export async function imprimirPlanificacion(p: ImpresionPlanificacion): Promise<void> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([import('jspdf'), import('jspdf-autotable')])
  const autoTable = autoTableMod.default
  const doc = new jsPDF({ orientation: p.config.orientacion, unit: 'pt', format: 'a4' })
  const PW = doc.internal.pageSize.getWidth()
  const PH = doc.internal.pageSize.getHeight()
  const M = MARGEN
  const prioById = new Map(p.prioridades.map((x) => [x.id, x]))
  const estById = new Map(p.estados.map((x) => [x.id, x]))

  const porKey = new Map(columnasImprimibles(p).map((c) => [c.key, c]))
  const elegidas = p.config.columnas
    .filter((c) => c.visible && porKey.has(c.key))
    .map((c) => ({ ...porKey.get(c.key)!, ancho: c.ancho }))
  const conControl = elegidas.some((c) => c.key === 'control')

  // ── encabezado ──
  doc.setTextColor(0, 0, 0)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9)
  doc.text(`Planificación de programas — ${p.programa.nombre}`, M, M + 4)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(16)
  doc.text(p.titulo, M, M + 24)
  doc.setFont('helvetica', 'normal'); doc.setFontSize(8)
  const fecha = new Date().toLocaleDateString('es-AR')
  doc.text(doc.splitTextToSize(`${p.filas.length} localidad(es) · ${p.filtros} · Impreso el ${fecha}`, PW - M * 2) as string[], M, M + 38)

  // Referencia de colores: sólo los que aparecen en las filas impresas.
  const usados: { nombre: string; bg: RGB; fg?: RGB }[] = []
  const vistos = new Set<string>()
  for (const f of p.filas) {
    const est = f.estado_id != null ? estById.get(f.estado_id) : undefined
    const pri = f.prioridad_id != null ? prioById.get(f.prioridad_id) : undefined
    const item = est?.color_bg ? { k: `e${est.id}`, nombre: est.nombre, bg: est.color_bg, fg: est.color_texto }
      : pri?.color_bg ? { k: `p${pri.id}`, nombre: `${pri.codigo} · ${pri.nombre}`, bg: pri.color_bg, fg: pri.color_texto }
      : null
    if (item && !vistos.has(item.k) && rgb(item.bg)) {
      vistos.add(item.k)
      usados.push({ nombre: item.nombre, bg: rgb(item.bg)!, fg: rgb(item.fg) })
    }
  }
  let x = M
  let y = M + 54
  doc.setFontSize(7.5)
  for (const u of usados) {
    const w = doc.getTextWidth(u.nombre) + 12
    if (x + w > PW - M) { x = M; y += 14 }
    doc.setFillColor(...u.bg); doc.setDrawColor(150, 150, 150); doc.setLineWidth(0.4)
    doc.rect(x, y - 8, w, 11, 'FD')
    doc.setTextColor(...(u.fg ?? [0, 0, 0] as RGB))
    doc.text(u.nombre, x + 6, y)
    x += w + 6
  }
  doc.setTextColor(0, 0, 0)
  const startY = y + (usados.length ? 12 : 0)

  // ── tabla ──
  // La casilla de control va sin título (las fuentes base de jsPDF no tienen ✓).
  const head = elegidas.map((c) => (c.key === 'control' ? '' : c.titulo))
  type Celda = string | { content: string; colSpan?: number; styles?: Record<string, unknown> }
  const body: Celda[][] = []
  const colorFila: (RGB | undefined)[] = []
  const textoFila: (RGB | undefined)[] = []
  const varios = new Set(p.filas.map((f) => f.departamento)).size > 1
  const ordenadas = varios
    ? [...p.filas].sort((a, b) => a.departamento.localeCompare(b.departamento, 'es'))
    : p.filas
  let depActual: string | null = null
  for (const f of ordenadas) {
    if (varios && f.departamento !== depActual) {
      depActual = f.departamento
      body.push([{ content: f.departamento, colSpan: head.length, styles: { fontStyle: 'bold', fontSize: p.config.tamanoLetra + 2, halign: 'left', fillColor: [235, 235, 235] } }])
      colorFila.push(undefined); textoFila.push(undefined)
    }
    const est = f.estado_id != null ? estById.get(f.estado_id) : undefined
    const pri = f.prioridad_id != null ? prioById.get(f.prioridad_id) : undefined
    // Misma regla que la pantalla (spec §4.3): color del estado; si no tiene, el de la prioridad.
    colorFila.push(rgb(est?.color_bg) ?? rgb(pri?.color_bg))
    textoFila.push(est?.color_bg ? rgb(est.color_texto) : rgb(pri?.color_texto))
    body.push(elegidas.map((c) => c.valor(f)))
  }

  const columnStyles: Record<number, Record<string, unknown>> = {}
  elegidas.forEach((c, i) => {
    const st: Record<string, unknown> = {}
    if (c.key === 'control') { st.cellWidth = ANCHO_CONTROL; st.halign = 'center' }
    else if (c.ancho !== 'auto') st.cellWidth = ANCHOS[c.ancho].pt * (p.config.tamanoLetra / 7)
    if (c.derecha) st.halign = 'right'
    if (c.negrita) st.fontStyle = 'bold'
    columnStyles[i] = st
  })
  // Si los anchos fijos se pasan de la hoja, se achican en proporción para que la tabla entre.
  const util = PW - M * 2
  const fijos = Object.values(columnStyles).reduce((s, st) => s + (Number(st.cellWidth) || 0), 0)
  const autos = elegidas.filter((c) => c.key !== 'control' && c.ancho === 'auto').length
  const disponible = util - autos * 30
  if (fijos > disponible && fijos > 0) {
    const k = Math.max(disponible, util * 0.4) / fijos
    Object.values(columnStyles).forEach((st) => { if (st.cellWidth) st.cellWidth = Number(st.cellWidth) * k })
  }

  autoTable(doc, {
    startY,
    margin: { left: M, right: M, bottom: 30 },
    head: [head],
    body,
    theme: 'grid',
    tableWidth: 'auto',
    styles: { fontSize: p.config.tamanoLetra, cellPadding: 3, overflow: 'linebreak', textColor: [0, 0, 0], lineColor: [120, 120, 120], lineWidth: 0.4, valign: 'middle' },
    headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: 'bold', lineWidth: 0.6 },
    columnStyles,
    didParseCell: (d) => {
      if (d.section !== 'body') return
      const bg = colorFila[d.row.index]
      const esControl = conControl && d.column.index === 0
      if (bg && !esControl) d.cell.styles.fillColor = bg
      const fg = textoFila[d.row.index]
      if (bg && fg && !esControl) d.cell.styles.textColor = fg
    },
    didDrawCell: (d) => {
      // Casilla vacía para marcar con lapicera.
      if (conControl && d.section === 'body' && d.column.index === 0 && typeof d.cell.raw === 'string') {
        const s = 8
        doc.setDrawColor(0, 0, 0); doc.setLineWidth(0.6)
        doc.rect(d.cell.x + (d.cell.width - s) / 2, d.cell.y + (d.cell.height - s) / 2, s, s)
      }
    },
    didDrawPage: () => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(7); doc.setTextColor(90, 90, 90)
      doc.text(`${p.programa.nombre} — ${p.titulo} — ${fecha}`, M, PH - 14)
      doc.text(`Página ${doc.getNumberOfPages()}`, PW - M, PH - 14, { align: 'right' })
    },
  })

  const nombre = `${p.programa.nombre}_${p.titulo}`.normalize('NFKD').replace(/[̀-ͯ]/g, '').replace(/\W+/g, '_')
  doc.save(`planificacion_${nombre}_${new Date().toISOString().slice(0, 10)}.pdf`)
}
