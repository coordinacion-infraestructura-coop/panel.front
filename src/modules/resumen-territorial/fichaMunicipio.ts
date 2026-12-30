// Ficha de municipio (imprimible) — junta datos de 7 fuentes para un municipio y
// arma un PDF y un Excel. Todo client-side, con el token del usuario.

import type { VisitaGobernador } from './visitaGobernador'
import apiClient from '../../shared/api/client'
import { exportToXlsx } from '../../shared/utils/exportTable'
import { gasiferaPitApi } from '../gasifera/api/gasiferaPit.api'
import type { AccionTerritorio } from '../gasifera/api/gasiferaPit.api'
import { atpApi } from '../gralgob/api/atp.api'
import type { Compromiso, CronogramaPago } from '../gralgob/api/atp.api'
import { checklistTecnicoApi, cordobaHogarApi, cordonCunetaApi, miLugarApi } from '../vivienda/api/vivienda.api'
import type { EstadoCC, EstadoCH, EstadoML } from '../vivienda/types/vivienda.types'
import { fichaLocalidadApi } from './api/fichaLocalidad.api'
import type { FichaGobierno } from './types/resumenTerritorial.types'
import { calcularDemografia, fmtCrecimiento, fmtDensidad } from './utils/departamentoAgregados'

const norm = (s: string) =>
  (s ?? '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

const fmtNum = (n: number | null | undefined) => (n == null ? '—' : Number(n).toLocaleString('es-AR'))
const fmtMoney = (n: number | null | undefined) => (n == null ? '—' : `$ ${Math.round(n).toLocaleString('es-AR')}`)
const fmtFecha = (s: string | null | undefined) => {
  if (!s) return '—'
  // Una fecha sin hora ("2026-03-12") se parsea como UTC y en Argentina cae el día anterior.
  try { return new Date(s.length <= 10 ? `${s}T12:00` : s).toLocaleDateString('es-AR') } catch { return s }
}
const semLabel = (c?: string | null) =>
  c ? ({ verde: 'Verde', amarillo: 'Amarillo', rojo: 'Rojo' } as Record<string, string>)[c.toLowerCase()] ?? c : '—'

/** avance ≈ posición del estado_general en el listado General de su catálogo (0–100 %). */
function avancePct(estadoId: number | null | undefined, catalogo: { id: number; orden: number; dimension?: string }[]): string {
  const estados = catalogo.filter((x) => x.dimension === 'general')
  if (estadoId == null || !estados.length) return '—'
  const e = estados.find((x) => x.id === estadoId)
  if (!e) return '—'
  const ords = estados.map((x) => x.orden)
  const min = Math.min(...ords), max = Math.max(...ords)
  if (max === min) return '—'
  return `${Math.round(((e.orden - min) / (max - min)) * 100)}%`
}
const labelEstado = (id: number | null | undefined, estados: { id: number; label: string }[]) =>
  id == null ? '—' : (estados.find((e) => e.id === id)?.label ?? '—')
const bgEstado = (id: number | null | undefined, estados: { id: number; bg?: string }[]) =>
  (id == null ? null : (estados.find((e) => e.id === id)?.bg ?? null)) || null

// Fila de gestión ya procesada para la ficha. `categoria_general_id`,
// `campo_trabajo`, `ministerio_agencia` y `tipo_gestion` ya vienen resueltos a
// nombre. `estado`/`urgencia` se conservan aunque el PDF ya no los muestre —
// los sigue usando `fichaMunicipioXlsx`.
interface GestionFila {
  id_gestion: string
  categoria_general_id?: string   // "Categoría General" (catálogo)
  campo_trabajo?: string          // "Categoría" = Campo de Trabajo (categoria_id, catálogo editable)
  ministerio_agencia?: string     // "Ministerio / Agencia" (catálogo)
  tipo_gestion?: string           // "Tipo de Gestión" (catálogo, con fallback al valor crudo)
  derivado_a?: string             // del evento más reciente con metadata_json.derivado_a
  costo_estimado?: number | null  // "Monto"
  detalle: string
  fecha_ingreso: string
  dias_transcurridos?: number | null
  estado: string
  urgencia?: string
  nro_expediente?: string | null
  ultimo_mov: string
}

/** Orden de la tabla de gestiones: primero las que tienen Nro. de expediente,
 *  y dentro de cada grupo las más nuevas primero (fecha de ingreso desc,
 *  con días transcurridos asc como desempate si la fecha falta o empata). */
function compararGestionFila(a: GestionFila, b: GestionFila): number {
  const aExp = a.nro_expediente?.trim() ? 1 : 0
  const bExp = b.nro_expediente?.trim() ? 1 : 0
  if (aExp !== bExp) return bExp - aExp
  const af = a.fecha_ingreso || ''
  const bf = b.fecha_ingreso || ''
  if (af !== bf) return bf.localeCompare(af)
  const ad = a.dias_transcurridos ?? Number.POSITIVE_INFINITY
  const bd = b.dias_transcurridos ?? Number.POSITIVE_INFINITY
  return ad - bd
}

// Forma cruda de un item de GET /api/v1/privada/gestiones (subset que usa la ficha).
interface GestionApiItem {
  id_gestion: string
  categoria_general_id?: string | null
  categoria_id?: number | null
  ministerio_agencia_id?: string | null
  tipo_gestion?: string | null
  costo_estimado?: number | null
  detalle?: string | null
  fecha_ingreso?: string | null
  dias_transcurridos?: number | null
  estado?: string | null
  urgencia?: string | null
  nro_expediente?: string | null
}

// Fila de acción en territorio de svc-gasifera ya resuelta para la ficha.
interface GasiferaFila {
  id: string
  area: string
  accion: string
  etapa: string          // detalle_accion
  estado: string
  monto_solicitado: number | null
}

// Fila de compromiso ATP (svc-gralgob) + su cronograma de entregas.
interface AtpFila {
  id: string
  ministerio_destino: string
  fecha_anuncio: string
  destino: string
  monto: number | null
  entregado: number | null   // abs(total_pagado) — mismo criterio que AtpPage.tsx
  entregas: { periodo: string; monto: number }[]
}

// Subset de ResumenLocalidad (svc-datos-externos, ADR-025) que necesita la
// ficha — ambos callers (ResumenTerritorialPage y FichaLocalidadPage) ya
// tienen el objeto completo en mano al pedir la ficha, así que se pasa acá
// en vez de volver a pedir el snapshot entero dentro de armarFichaMunicipio.
export interface DatosExternosLocalidad {
  poblacion_2022: number | null // de Gobierno (la del Tablero de Gobierno)
  poblacion_censo_2022?: number | null
  viviendas_2022: number | null
  transferencias_periodo: string | null
  transferencias_total: number | null
  transferencias_per_capita: number | null
  transferencias_por_concepto: Record<string, number> | null
  superficie_km2?: number | null
  poblacion_2010?: number | null
  /** Restringido: el backend sólo lo envía a los roles `Admin` y `Autoridad`. */
  ficha_gobierno?: FichaGobierno | null
  /** Líneas del snapshot — sólo para el criterio viejo de visita (snapshot sin E5g). */
  programas?: { area: string }[]
  /** E5g: visita según la planilla de visitas del gobernador. */
  visita_gobernador?: VisitaGobernador | null
}

const siNo = (v: boolean | null | undefined) => (v == null ? '—' : v ? 'Sí' : 'No')

/** Filas "etiqueta / valor" del bloque "Datos institucionales (Gobierno)" —
 * una sola definición para pantalla, PDF y Excel. `null` si la respuesta no
 * trajo la ficha (cualquier rol que no sea `Admin` o `Autoridad`): el bloque no se
 * dibuja. Sólo se listan los campos con dato: desde que la ficha sale de
 * "0. Resumen General - Vista" la fuente trae únicamente el partido (spec
 * Fase 1 v1.2.0 §3.2), y el resto quedaría como una lista de guiones. */
export function filasFichaGobierno(fg: FichaGobierno | null | undefined): { campo: string; valor: string }[] | null {
  if (!fg) return null
  const filas = [
    { campo: 'Intendente / Jefe comunal', dato: fg.intendente, valor: fg.intendente ?? '—' },
    { campo: 'Partido', dato: fg.partido, valor: fg.partido ?? '—' },
    { campo: 'Reelecto', dato: fg.reelecto, valor: siNo(fg.reelecto) },
    { campo: 'Continuidad', dato: fg.continuidad, valor: siNo(fg.continuidad) },
    { campo: 'Contacto del intendente', dato: fg.contacto_intendente, valor: fg.contacto_intendente ?? '—' },
    { campo: 'Legislador departamental', dato: fg.legislador, valor: fg.legislador ?? '—' },
    { campo: 'Partido del legislador', dato: fg.partido_legislador, valor: fg.partido_legislador ?? '—' },
    { campo: 'Electores', dato: fg.electores, valor: fmtNum(fg.electores) },
    { campo: 'Empleados municipales', dato: fg.empleados, valor: fmtNum(fg.empleados) },
    { campo: 'Masa salarial', dato: fg.masa_salarial, valor: fmtMoney(fg.masa_salarial) },
  ]
    .filter((f) => f.dato != null)
    .map(({ campo, valor }) => ({ campo, valor }))
  return filas.length ? filas : null
}

export const TITULO_FICHA_GOBIERNO = 'Datos institucionales (Gobierno)'

const CONCEPTO_LABEL: Record<string, string> = {
  coparticipacion_ley_8663: 'Coparticipación Ley Provincial N° 8663',
  fasamu: 'FASAMU',
  fofindes: 'FOFINDES',
  fondo_compensacion: 'Fondo Compensación',
  bono_consenso_fiscal: 'Bono Consenso Fiscal',
}
const CONCEPTO_ORDEN = ['coparticipacion_ley_8663', 'fasamu', 'fofindes', 'fondo_compensacion', 'bono_consenso_fiscal']

export interface FichaMunicipio {
  departamento: string
  localidad: string
  demografica: {
    color_semaforo: string
    tipo_localidad: string
    /** Población de Gobierno (la del Tablero de Gobierno); la de Privada solo si falta. */
    habitantes: string
    /** Censo 2022 solo si difiere de `habitantes`; si no, null y no se muestra. */
    habitantes_censo: string | null
    electores: string
    intendente: string
    partido: string
    legislador_departamental: string
    partido_legislador: string
  }
  // Una entrada por expediente: una localidad puede tener varios (spec varios-expedientes-por-localidad).
  cordobaHogar: { expediente: string; fecha_anuncio: string; monto: string; casas: string; ok_gob: string; estado_general: string; estado_bg: string | null; avance: string }[]
  cordonCuneta: { expediente: string; monto: string; estado_general: string; estado_bg: string | null; updated_at: string; volumen: string; avance: string; ok_gob: string }[]
  miLugar: { lotes: string; monto: string; etecnico: string; ejuridico: string; efinanciero: string; estado_general: string; estado_bg: string | null; avance: string; updated_at: string; ok_gob: string }[]
  gestiones: { total: number; filas: GestionFila[] }
  gasifera: { total: number; filas: GasiferaFila[] }
  atp: { total: number; filas: AtpFila[] }
  /** Visita del gobernador según la planilla de visitas (E5g) — mismo criterio que el filtro
   *  del Resumen Territorial. `fechas` = la fecha de la última visita, si la hay. `sinDato` =
   *  la localidad no figura en la planilla. */
  visitaGobernador: { visitado: boolean; fechas: string[]; sinDato?: boolean }
  datosExternos: {
    poblacion_2022: string
    /** Censo 2022 solo si difiere de la de Gobierno; si no, null y no se muestra. */
    poblacion_censo_2022: string | null
    viviendas_2022: string
    transferencias_periodo: string
    transferencias_total: string
    transferencias_per_capita: string
    porConcepto: { concepto: string; monto: string }[]
    superficie_km2: string
    densidad: string
    poblacion_2010: string
    crecimiento_intercensal: string
  }
  /** `null` salvo para los roles `Admin` y `Autoridad` (lo decide el backend). */
  fichaGobierno: { campo: string; valor: string }[] | null
}

async function catCategoriasMap(): Promise<Map<string, string>> {
  const data = await apiClient.get<{ id: string; nombre: string }[]>('/api/v1/privada/catalogos/categorias').then((r) => r.data)
  return new Map((data ?? []).map((c) => [c.id, c.nombre]))
}

/** Mapa id→nombre de un catálogo simple de Privada (`ministerios`, `tipos-gestion`, …). */
async function catalogoNombreMap(nombre: string): Promise<Map<string, string>> {
  const data = await apiClient.get<{ id: string; nombre: string }[]>(`/api/v1/privada/catalogos/${nombre}`).then((r) => r.data)
  return new Map((data ?? []).map((c) => [c.id, c.nombre]))
}

/** Mapa id→label del catálogo editable "categorias" (E1) = Campo de Trabajo. */
async function campoTrabajoMap(): Promise<Map<number, string>> {
  const data = await apiClient.get<{ id: number; label: string }[]>('/api/v1/privada/categorias').then((r) => r.data)
  return new Map((data ?? []).map((c) => [c.id, c.label]))
}

/** Del registro de eventos de una gestión: última fecha de evento + `derivado_a`
 *  (metadata_json del evento más reciente que lo tenga). */
async function movimientosDeGestion(idGestion: string): Promise<{ ultimo_mov: string; derivado_a: string }> {
  try {
    const data = await apiClient
      .get<{ fecha_evento?: string | null; metadata_json?: unknown }[]>(`/api/v1/privada/gestiones/${idGestion}/eventos`)
      .then((r) => r.data)
    const evs = [...(data ?? [])].sort((a, b) => (b.fecha_evento ?? '').localeCompare(a.fecha_evento ?? ''))
    const ultimo_mov = evs.length ? (evs[0].fecha_evento ?? '').slice(0, 10) : ''
    let derivado_a = ''
    for (const ev of evs) {
      let meta: unknown = ev.metadata_json
      if (typeof meta === 'string') { try { meta = JSON.parse(meta) } catch { meta = null } }
      const d = (meta as { derivado_a?: unknown } | null)?.derivado_a
      if (typeof d === 'string' && d.trim()) { derivado_a = d.trim(); break }
    }
    return { ultimo_mov, derivado_a }
  } catch {
    return { ultimo_mov: '', derivado_a: '' }
  }
}

/** Compara (departamento, localidad) de una fuente contra el municipio de la
 *  ficha — exige coincidencia de localidad siempre y de departamento sólo
 *  cuando la fuente lo trae (evita colisión de nombres de localidad repetidos
 *  entre departamentos, mismo riesgo que documentó §2 sobre el join viejo por
 *  nombre normalizado en spec-resumen-territorial-ficha-localidad.md). */
function mismoMunicipio(departamento: string, nl: string, depto?: string | null, loc?: string | null): boolean {
  if (norm(loc ?? '') !== nl) return false
  return !depto || norm(depto) === norm(departamento)
}

/** Junta toda la ficha para (departamento, localidad). `datosExternos` es
 *  opcional — ambos callers ya tienen el `ResumenLocalidad` de esta
 *  localidad en mano (snapshot de `resumen_territorial`), así que lo pasan
 *  directo en vez de pedir el snapshot entero de nuevo acá adentro. Sin él
 *  (ej. uso futuro sin ese contexto), la sección queda en "—", igual que el
 *  resto de las secciones opcionales. */
export async function armarFichaMunicipio(
  departamento: string,
  localidad: string,
  datosExternos?: DatosExternosLocalidad | null,
): Promise<FichaMunicipio> {
  const nl = norm(localidad)
  const demografia = calcularDemografia(
    datosExternos
      ? [{
          poblacion_2022: datosExternos.poblacion_2022,
          poblacion_2010: datosExternos.poblacion_2010,
          superficie_km2: datosExternos.superficie_km2,
        }]
      : [],
  )
  const [li, di, chPanel, ccPanel, mlProyectos, mlEstados, gestResp, catMap, minMap, tipoMap, campoMap, gasResp, atpResp, chkCatalogos] = await Promise.all([
    fichaLocalidadApi.localidad(departamento, localidad).catch(() => null),
    fichaLocalidadApi.departamento(departamento).catch(() => null),
    cordobaHogarApi.getPanel().catch(() => null),
    cordonCunetaApi.getPanel().catch(() => null),
    // Sin filtro del servidor: compara el nombre por igualdad exacta y Mi Lugar
    // guarda su propia grafía. Se filtra abajo sin tildes/mayúsculas, como CH/CC.
    miLugarApi.getProyectos().catch(() => [] as Awaited<ReturnType<typeof miLugarApi.getProyectos>>),
    miLugarApi.getEstados().catch(() => [] as EstadoML[]),
    apiClient.get<{ items: GestionApiItem[]; total: number }>('/api/v1/privada/gestiones', {
      params: { departamento, localidad, limit: 200 },
    }).then((r) => r.data).catch(() => ({ items: [] as GestionApiItem[], total: 0 })),
    catCategoriasMap().catch(() => new Map<string, string>()),
    catalogoNombreMap('ministerios').catch(() => new Map<string, string>()),
    catalogoNombreMap('tipos-gestion').catch(() => new Map<string, string>()),
    campoTrabajoMap().catch(() => new Map<number, string>()),
    gasiferaPitApi.accionesTerritorio().catch(() => ({ items: [] as AccionTerritorio[], total: 0 })),
    atpApi.compromisos().catch(() => ({ items: [] as Compromiso[], total: 0 })),
    checklistTecnicoApi.getCatalogos().catch(() => null),
  ])

  const chEstados: EstadoCH[] = chPanel?.estados ?? []
  const ccEstados: EstadoCC[] = ccPanel?.estados ?? []

  const chRows = (chPanel?.localidades ?? []).filter((x) => norm(x.localidad) === nl)
  const ccRows = (ccPanel?.municipios ?? []).filter((x) => norm(x.municipio) === nl)
  const mlRows = (mlProyectos ?? []).filter((p) => norm(p.localidad_nombre) === nl)

  // Por gestión: último movimiento (join por id_gestión, evento más reciente por
  // fecha_evento) + "Derivado A" (metadata_json.derivado_a del último evento que lo tenga).
  const items = gestResp.items ?? []
  const movs = await Promise.all(items.map((g) => movimientosDeGestion(g.id_gestion)))

  // svc-gasifera y svc-gralgob no ofrecen filtro por departamento/localidad en
  // sus endpoints de solo lectura (carve-out §12 de sus specs de sync) — se
  // trae la lista completa (datasets moderados, mismo criterio que sus
  // paneles preliminares) y se filtra acá, igual que CH/CC/ML.
  const gasItems = (gasResp.items ?? []).filter((a) => mismoMunicipio(departamento, nl, a.departamento, a.localidad))
  const atpItems = (atpResp.items ?? []).filter((c) => mismoMunicipio(departamento, nl, c.departamento, c.localidad))
  const atpCronogramas = await Promise.all(
    atpItems.map((c) => atpApi.cronograma(c.id).catch(() => [] as CronogramaPago[])),
  )

  return {
    departamento,
    localidad,
    demografica: {
      color_semaforo: semLabel(li?.color_semaforo),
      tipo_localidad: li?.tipo_localidad ?? '—',
      // Misma población que el Tablero de Gobierno y el resto del Resumen Territorial
      // (spec-datos-externos-fase1 v1.3.0); el padrón de Privada queda como respaldo.
      habitantes: fmtNum(datosExternos?.poblacion_2022 ?? li?.habitantes),
      habitantes_censo:
        datosExternos?.poblacion_2022 != null
        && datosExternos.poblacion_censo_2022 != null
        && datosExternos.poblacion_censo_2022 !== datosExternos.poblacion_2022
          ? fmtNum(datosExternos.poblacion_censo_2022)
          : null,
      electores: fmtNum(li?.electores),
      intendente: li?.intendente_jefe_comunal ?? '—',
      partido: li?.partido_politico ?? '—',
      legislador_departamental: di?.legislador_departamental ?? '—',
      partido_legislador: di?.partido_politico ?? '—',
    },
    cordobaHogar: chRows.map((chRow) => ({
      expediente: chRow.expediente || 'Sin expediente',
      fecha_anuncio: fmtFecha(chRow.fecha_anuncio),
      monto: fmtNum(chRow.monto),
      casas: fmtNum(chRow.cantidad_casas),
      ok_gob: chRow.ok_gob || '—',
      estado_general: labelEstado(chRow.estado_general, chEstados),
      estado_bg: bgEstado(chRow.estado_general, chEstados),
      avance: avancePct(chRow.estado_general, chEstados),
    })),
    cordonCuneta: ccRows.map((ccRow) => ({
      expediente: ccRow.expediente || 'Sin expediente',
      monto: fmtNum(ccRow.monto),
      estado_general: labelEstado(ccRow.estado_general, ccEstados),
      estado_bg: bgEstado(ccRow.estado_general, ccEstados),
      updated_at: fmtFecha(ccRow.updated_at),
      volumen: [
        ccRow.cordon_cuneta_ml != null ? `${fmtNum(ccRow.cordon_cuneta_ml)} m (cordón cuneta)` : null,
        ccRow.adoquinado_m2 != null ? `${fmtNum(ccRow.adoquinado_m2)} m² (adoquinado)` : null,
      ].filter(Boolean).join(' · ') || '—',
      avance: avancePct(ccRow.estado_general, ccEstados),
      ok_gob: ccRow.ok_gob || '—',
    })),
    miLugar: mlRows.map((p) => ({
      lotes: fmtNum(p.lotes),
      monto: fmtNum(p.monto),
      // El Técnico es el estado del expediente del Checklist Técnico, no del catálogo de Mi Lugar.
      etecnico: labelEstado(p.etecnico, chkCatalogos?.estados_expediente ?? []),
      ejuridico: labelEstado(p.ejuridico, mlEstados),
      efinanciero: labelEstado(p.efinanciero, mlEstados),
      estado_general: labelEstado(p.estado_general, mlEstados),
      estado_bg: bgEstado(p.estado_general, mlEstados),
      avance: avancePct(p.estado_general, mlEstados),
      updated_at: fmtFecha(p.updated_at),
      ok_gob: p.ok_gob || '—',
    })),
    gestiones: {
      total: gestResp.total ?? items.length,
      filas: items.map((g, i) => ({
        id_gestion: g.id_gestion,
        categoria_general_id: catMap.get(g.categoria_general_id ?? '') ?? g.categoria_general_id ?? '—',
        campo_trabajo: g.categoria_id != null ? (campoMap.get(g.categoria_id) ?? '—') : '—',
        ministerio_agencia: minMap.get(g.ministerio_agencia_id ?? '') ?? g.ministerio_agencia_id ?? '—',
        tipo_gestion: tipoMap.get(g.tipo_gestion ?? '') ?? g.tipo_gestion ?? '—',
        derivado_a: movs[i].derivado_a,
        costo_estimado: g.costo_estimado ?? null,
        detalle: g.detalle ?? '',
        fecha_ingreso: (g.fecha_ingreso ?? '').slice(0, 10),
        dias_transcurridos: g.dias_transcurridos,
        estado: g.estado ?? '',
        urgencia: g.urgencia ?? undefined,
        nro_expediente: g.nro_expediente,
        ultimo_mov: movs[i].ultimo_mov,
      })).sort(compararGestionFila),
    },
    gasifera: {
      total: gasItems.length,
      filas: gasItems.map((a) => ({
        id: a.id,
        area: a.area || '—',
        accion: a.accion || '—',
        etapa: a.detalle_accion || '—',
        estado: a.estado || '—',
        monto_solicitado: a.monto_inversion_solicitado ?? null,
      })),
    },
    atp: {
      total: atpItems.length,
      filas: atpItems.map((c, i) => ({
        id: c.id,
        ministerio_destino: c.ministerio_destino || '—',
        fecha_anuncio: fmtFecha(c.fecha_anuncio),
        destino: c.destino || '—',
        monto: c.monto ?? null,
        entregado: c.total_pagado != null ? Math.abs(c.total_pagado) : null,
        entregas: (atpCronogramas[i] ?? []).map((p) => ({ periodo: p.periodo, monto: p.monto })),
      })),
    },
    visitaGobernador:
      datosExternos?.visita_gobernador !== undefined
        ? {
            visitado: datosExternos.visita_gobernador?.visitada === true,
            fechas: datosExternos.visita_gobernador?.fecha_ultima
              ? [fmtFecha(datosExternos.visita_gobernador.fecha_ultima)]
              : [],
            sinDato: datosExternos.visita_gobernador == null,
          }
        : {
            // Snapshot anterior a E5g: criterio viejo (tener ATP) hasta el próximo recálculo.
            visitado: atpItems.length > 0 || (datosExternos?.programas ?? []).some((p) => p.area === 'gralgob'),
            fechas: [...new Set(atpItems.map((c) => c.fecha_anuncio).filter((x): x is string => !!x))]
              .sort()
              .map((x) => fmtFecha(x)),
          },
    datosExternos: {
      poblacion_2022: fmtNum(datosExternos?.poblacion_2022),
      poblacion_censo_2022:
        datosExternos?.poblacion_censo_2022 != null && datosExternos.poblacion_censo_2022 !== datosExternos.poblacion_2022
          ? fmtNum(datosExternos.poblacion_censo_2022)
          : null,
      viviendas_2022: fmtNum(datosExternos?.viviendas_2022),
      transferencias_periodo: datosExternos?.transferencias_periodo ?? '—',
      transferencias_total: fmtMoney(datosExternos?.transferencias_total),
      transferencias_per_capita: fmtMoney(datosExternos?.transferencias_per_capita),
      porConcepto: CONCEPTO_ORDEN
        .filter((c) => datosExternos?.transferencias_por_concepto?.[c] != null)
        .map((c) => ({ concepto: CONCEPTO_LABEL[c], monto: fmtMoney(datosExternos!.transferencias_por_concepto![c]) })),
      superficie_km2:
        datosExternos?.superficie_km2 == null
          ? '—'
          : `${datosExternos.superficie_km2.toLocaleString('es-AR', { maximumFractionDigits: 2 })} km²`,
      densidad: fmtDensidad(demografia.densidad),
      poblacion_2010: fmtNum(datosExternos?.poblacion_2010),
      crecimiento_intercensal: fmtCrecimiento(demografia.crecimiento_intercensal),
    },
    fichaGobierno: filasFichaGobierno(datosExternos?.ficha_gobierno),
  }
}

/** "Sí · 12/3/2026" / "No" — texto único para la ficha en pantalla, PDF y Excel. */
export function textoVisitaGobernador(f: Pick<FichaMunicipio, 'visitaGobernador'>): string {
  const { visitado, fechas, sinDato } = f.visitaGobernador
  if (sinDato) return 'Sin dato'
  if (!visitado) return 'No'
  return fechas.length ? `Sí · ${fechas.join(', ')}` : 'Sí'
}

// ── PDF ─────────────────────────────────────────────────────────────────────
const RGB = (hex: string): [number, number, number] => {
  const m = /^#?([\da-f]{2})([\da-f]{2})([\da-f]{2})$/i.exec(hex.trim())
  return m ? [parseInt(m[1], 16), parseInt(m[2], 16), parseInt(m[3], 16)] : [148, 163, 184]
}

export async function fichaMunicipioPdf(f: FichaMunicipio): Promise<void> {
  const [{ jsPDF }, { HERALDICO_PNG }] = await Promise.all([
    import('jspdf'), import('./heraldico'),
  ])
  const doc = new jsPDF({ unit: 'pt', format: 'a4' })
  const PW = doc.internal.pageSize.getWidth()
  const PH = doc.internal.pageSize.getHeight()
  const M = 56              // ~2 cm
  const W = PW - M * 2
  const VALX = M + 190      // columna de valores
  const BOTTOM = PH - 64    // reserva para el pie
  const NAVY: [number, number, number] = [23, 44, 63]
  const GRAY: [number, number, number] = [110, 116, 122]
  const INK: [number, number, number] = [33, 37, 41]
  const SEM: Record<string, [number, number, number]> = {
    verde: [46, 125, 50], amarillo: [249, 168, 37], rojo: [198, 40, 40],
  }
  let y = M

  const ensure = (space: number) => { if (y + space > BOTTOM) { doc.addPage(); y = M } }
  const setInk = () => doc.setTextColor(...INK)

  const heading = (t: string) => {
    ensure(46)
    y += 18
    doc.setFont('helvetica', 'bold'); doc.setFontSize(10.5); doc.setTextColor(...NAVY)
    doc.text(t.toUpperCase(), M, y)
    y += 6
    doc.setDrawColor(...NAVY); doc.setLineWidth(0.8); doc.line(M, y, M + W, y)
    y += 15
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10)
  }
  const kv = (k: string, v: string, chipHex?: string | null) => {
    ensure(16)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5)
    doc.setTextColor(...GRAY); doc.text(k, M, y)
    let x = VALX
    if (chipHex) { doc.setFillColor(...RGB(chipHex)); doc.circle(VALX + 4, y - 3, 4, 'F'); x = VALX + 14 }
    setInk(); doc.setFontSize(10)
    doc.text(doc.splitTextToSize(v || '—', W - (x - M)) as string[], x, y)
    y += 15
  }
  const semaforoKv = (label: string) => {
    ensure(16)
    doc.setFontSize(9.5); doc.setTextColor(...GRAY); doc.text('Semáforo', M, y)
    const c = SEM[label.toLowerCase()]
    if (c) { doc.setFillColor(...c); doc.circle(VALX + 4, y - 3, 4, 'F') }
    setInk(); doc.setFontSize(10); doc.text(label || '—', VALX + (c ? 14 : 0), y)
    y += 15
  }
  const vacio = () => { ensure(16); doc.setFont('helvetica', 'italic'); doc.setFontSize(9.5); doc.setTextColor(...GRAY); doc.text('Sin datos cargados', M, y); doc.setFont('helvetica', 'normal'); y += 15 }

  const hoy = new Date().toLocaleDateString('es-AR')

  // ── Encabezado con membrete ──
  const logoH = 48, logoW = logoH * (186 / 218)
  try { doc.addImage(HERALDICO_PNG, 'PNG', M, y, logoW, logoH) } catch { /* sin logo */ }
  const hx = M + logoW + 14
  doc.setFont('helvetica', 'bold'); doc.setFontSize(7.5); doc.setTextColor(...GRAY)
  doc.text('GOBIERNO DE LA PROVINCIA DE CÓRDOBA · SECRETARÍA GENERAL DE GOBIERNO', hx, y + 6)
  doc.setFontSize(7); doc.text('FICHA DE MUNICIPIO', hx, y + 17)
  doc.setFont('helvetica', 'bold'); doc.setFontSize(19); doc.setTextColor(...NAVY)
  doc.text(doc.splitTextToSize(f.localidad, W - (hx - M)) as string[], hx, y + 36)
  y += Math.max(logoH, 40) + 20
  doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRAY)
  doc.text(
    `${f.departamento}${f.demografica.tipo_localidad !== '—' ? `  ·  Tipo ${f.demografica.tipo_localidad}` : ''}  ·  Datos al ${hoy}`,
    M, y,
  )
  y += 8
  doc.setDrawColor(...NAVY); doc.setLineWidth(1.4); doc.line(M, y, M + W, y)
  y += 14

  // ── Franja de KPIs ──
  const progDgv = f.cordobaHogar.length + f.cordonCuneta.length + f.miLugar.length
  const kpis: [string, string][] = [
    ['Habitantes', f.demografica.habitantes],
    ['Electores', f.demografica.electores],
    ['Gestiones', String(f.gestiones.total)],
    ['Programas DGV', String(progDgv)],
  ]
  const kw = (W - 3 * 10) / 4, kh = 40
  kpis.forEach(([lab, val], i) => {
    const x = M + i * (kw + 10)
    doc.setDrawColor(210); doc.setLineWidth(0.7); doc.roundedRect(x, y, kw, kh, 3, 3)
    doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.setTextColor(...NAVY)
    doc.text(val, x + 8, y + 20)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRAY)
    doc.text(lab.toUpperCase(), x + 8, y + 32)
  })
  y += kh

  // ── Ficha Demográfica ──
  heading('Ficha Demográfica')
  semaforoKv(f.demografica.color_semaforo)
  kv('Habitantes', f.demografica.habitantes)
  if (f.demografica.habitantes_censo) kv('Habitantes (Censo 2022, difiere)', f.demografica.habitantes_censo)
  kv('Electores', f.demografica.electores)
  kv('Intendente / Jefe Comunal', f.demografica.intendente)
  kv('Partido Político', f.demografica.partido)
  kv('Legislador Departamental', f.demografica.legislador_departamental)
  kv('Visita del gobernador', textoVisitaGobernador(f))

  heading('Córdoba Hogar · DGV')
  if (f.cordobaHogar.length) {
    f.cordobaHogar.forEach((ch, i) => {
      if (i) { ensure(10); y += 8 }
      kv('Expediente', ch.expediente)
      kv('Fecha de anuncio', ch.fecha_anuncio)
      kv('Monto', ch.monto)
      kv('Viviendas', ch.casas)
      kv('Ok Ministro', ch.ok_gob)
      kv('Estado General', ch.estado_general, ch.estado_bg)
      kv('Porcentaje de avance', ch.avance)
    })
  } else vacio()

  heading('Cordón Cuneta · DGV')
  if (f.cordonCuneta.length) {
    f.cordonCuneta.forEach((cc, i) => {
      if (i) { ensure(10); y += 8 }
      kv('Expediente', cc.expediente)
      kv('Monto', cc.monto)
      kv('Estado General', cc.estado_general, cc.estado_bg)
      kv('Última modificación', cc.updated_at)
      kv('Volumen', cc.volumen)
      kv('Porcentaje de avance', cc.avance)
      kv('Ok Gobernador', cc.ok_gob)
    })
  } else vacio()

  heading('Programa Mi Lugar · DGV')
  if (f.miLugar.length) {
    f.miLugar.forEach((m, i) => {
      if (i) { ensure(10); y += 8 }
      kv('Lotes', m.lotes)
      kv('Monto', m.monto)
      kv('Estado Técnico', m.etecnico)
      kv('Estado Jurídico', m.ejuridico)
      kv('Estado Presupuestario', m.efinanciero)
      kv('Estado General', m.estado_general, m.estado_bg)
      kv('Porcentaje de avance', m.avance)
      kv('Última modificación', m.updated_at)
      kv('Ok Gobernador', m.ok_gob)
    })
  } else vacio()

  // ── Gestiones ──
  // Siempre en bloque vertical (etiqueta / valor), una gestión tras otra.
  heading(`Gestiones — Demandas Subsecretaría de Municipios  |  Total ${f.gestiones.total}`)
  if (!f.gestiones.filas.length) {
    vacio()
  } else {
    f.gestiones.filas.forEach((g, i) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5)
      const detLns = doc.splitTextToSize(`Detalle: ${g.detalle || '—'}`, W) as string[]
      ensure(120 + detLns.length * 12 + (i ? 24 : 0))
      if (i && y > M) {
        y += 8
        doc.setDrawColor(220); doc.setLineWidth(0.6); doc.line(M, y, M + W, y)
        y += 16
      }
      // Campo de Trabajo (categoria_id, catálogo editable) — encabeza el bloque
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setInk()
      doc.text(doc.splitTextToSize(`Campo de Trabajo: ${g.campo_trabajo || '—'}`, W) as string[], M, y); y += 14
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK)
      doc.text(detLns, M, y); y += detLns.length * 12
      doc.setTextColor(...GRAY)
      doc.text(`Fecha de ingreso: ${g.fecha_ingreso || '—'}   |   Días transcurridos: ${g.dias_transcurridos ?? '—'}`, M, y); y += 12
      doc.text(`Ministerio / Agencia: ${g.ministerio_agencia || '—'}`, M, y); y += 12
      doc.text(`Categoría General: ${g.categoria_general_id || '—'}`, M, y); y += 12
      doc.text(`Tipo de Gestión: ${g.tipo_gestion || '—'}`, M, y); y += 12
      doc.text(`Último movimiento: ${g.ultimo_mov || '—'}`, M, y); y += 12
      doc.text(`Derivado A: ${g.derivado_a || '—'}`, M, y); y += 12
      doc.text(`Monto: ${g.costo_estimado != null ? fmtNum(g.costo_estimado) : '—'}`, M, y); y += 12
      doc.text(`Nro expediente: ${g.nro_expediente || 'Sin Expediente'}`, M, y); y += 4
    })
  }

  // ── Gasífera (acciones en territorio) ──
  heading(`Gasífera — Acciones en Territorio  |  Total ${f.gasifera.total}`)
  if (!f.gasifera.filas.length) {
    vacio()
  } else {
    f.gasifera.filas.forEach((g, i) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5)
      const accLns = doc.splitTextToSize(`Acción: ${g.accion}`, W) as string[]
      const etapaLns = doc.splitTextToSize(`Etapa: ${g.etapa}`, W) as string[]
      ensure(60 + accLns.length * 12 + etapaLns.length * 12 + (i ? 24 : 0))
      if (i && y > M) {
        y += 8
        doc.setDrawColor(220); doc.setLineWidth(0.6); doc.line(M, y, M + W, y)
        y += 16
      }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setInk()
      doc.text(doc.splitTextToSize(`Área: ${g.area}`, W) as string[], M, y); y += 14
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK)
      doc.text(accLns, M, y); y += accLns.length * 12
      doc.setTextColor(...GRAY)
      doc.text(etapaLns, M, y); y += etapaLns.length * 12
      doc.text(`Estado: ${g.estado}`, M, y); y += 12
      doc.text(`Monto solicitado: ${g.monto_solicitado != null ? fmtNum(g.monto_solicitado) : '—'}`, M, y); y += 4
    })
  }

  // ── ATP (compromiso Gobernador) ──
  heading(`ATP — Compromiso Gobernador  |  Total ${f.atp.total}`)
  if (!f.atp.filas.length) {
    vacio()
  } else {
    f.atp.filas.forEach((c, i) => {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5)
      const destinoLns = doc.splitTextToSize(`Destino: ${c.destino}`, W) as string[]
      const entregasTxt = c.entregas.length
        ? c.entregas.map((e) => `${e.periodo.slice(0, 7)}: ${fmtNum(e.monto)}`).join(' · ')
        : 'Sin entregas registradas'
      const entLns = doc.splitTextToSize(`Entregas: ${entregasTxt}`, W) as string[]
      ensure(76 + destinoLns.length * 12 + entLns.length * 12 + (i ? 24 : 0))
      if (i && y > M) {
        y += 8
        doc.setDrawColor(220); doc.setLineWidth(0.6); doc.line(M, y, M + W, y)
        y += 16
      }
      doc.setFont('helvetica', 'bold'); doc.setFontSize(10); setInk()
      doc.text(doc.splitTextToSize(`Ministerio Destino: ${c.ministerio_destino}`, W) as string[], M, y); y += 14
      doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...INK)
      doc.text(destinoLns, M, y); y += destinoLns.length * 12
      doc.setTextColor(...GRAY)
      doc.text(`Fecha de anuncio: ${c.fecha_anuncio}`, M, y); y += 12
      doc.text(
        `Monto: ${c.monto != null ? fmtNum(c.monto) : '—'}   |   Entregado: ${c.entregado != null ? fmtNum(c.entregado) : '—'}`,
        M, y,
      ); y += 12
      doc.text(entLns, M, y); y += entLns.length * 12 + 4
    })
  }

  // ── Datos externos (Censo 2022 + Transferencias automáticas) ──
  heading(`Datos Externos — Censo 2022 y Transferencias${f.datosExternos.transferencias_periodo !== '—' ? `  |  ${f.datosExternos.transferencias_periodo}` : ''}`)
  kv('Población (Gobierno)', f.datosExternos.poblacion_2022)
  if (f.datosExternos.poblacion_censo_2022) kv('Población (Censo 2022, difiere)', f.datosExternos.poblacion_censo_2022)
  kv('Viviendas (Censo 2022)', f.datosExternos.viviendas_2022)
  if (f.datosExternos.porConcepto.length) {
    f.datosExternos.porConcepto.forEach((c) => kv(c.concepto, c.monto))
  }
  kv('Total transferencias', f.datosExternos.transferencias_total)
  kv('Transferencias per cápita', f.datosExternos.transferencias_per_capita)
  kv('Superficie del radio municipal', f.datosExternos.superficie_km2)
  kv('Densidad en el radio municipal (hab/km²)', f.datosExternos.densidad)
  kv('Población (Censo 2010)', f.datosExternos.poblacion_2010)
  kv('Crecimiento intercensal 2010–2022', f.datosExternos.crecimiento_intercensal)

  // ── Datos institucionales de Gobierno — sólo si la respuesta los trajo (roles Admin y Autoridad) ──
  if (f.fichaGobierno) {
    heading(`${TITULO_FICHA_GOBIERNO} — acceso restringido`)
    f.fichaGobierno.forEach((r) => kv(r.campo, r.valor))
  }

  // ── Pie de página en todas las hojas ──
  const total = doc.getNumberOfPages()
  const gen = new Date().toLocaleString('es-AR')
  for (let p = 1; p <= total; p++) {
    doc.setPage(p)
    doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5); doc.setTextColor(...GRAY)
    doc.text(`Generado ${gen}`, M, PH - 36)
    doc.text(`Página ${p} de ${total}`, PW - M, PH - 36, { align: 'right' })
    doc.setDrawColor(220); doc.setLineWidth(0.5); doc.line(M, PH - 48, PW - M, PH - 48)
  }

  doc.save(`ficha_${norm(f.localidad).replace(/\s+/g, '-')}_${new Date().toISOString().slice(0, 10)}.pdf`)
}

// ── Excel ───────────────────────────────────────────────────────────────────
export function fichaMunicipioXlsx(f: FichaMunicipio): void {
  const cab: Record<string, unknown>[] = [
    { Campo: 'Localidad', Valor: f.localidad },
    { Campo: 'Departamento', Valor: f.departamento },
    { Campo: 'Tipo localidad', Valor: f.demografica.tipo_localidad },
    { Campo: 'Semáforo', Valor: f.demografica.color_semaforo },
    { Campo: 'Habitantes', Valor: f.demografica.habitantes },
    ...(f.demografica.habitantes_censo ? [{ Campo: 'Habitantes (Censo 2022, difiere)', Valor: f.demografica.habitantes_censo }] : []),
    { Campo: 'Electores', Valor: f.demografica.electores },
    { Campo: 'Intendente / Jefe Comunal', Valor: f.demografica.intendente },
    { Campo: 'Partido Político', Valor: f.demografica.partido },
    { Campo: 'Legislador Departamental', Valor: f.demografica.legislador_departamental },
    { Campo: 'Visita del gobernador', Valor: textoVisitaGobernador(f) },
    {},
    { Campo: 'Córdoba Hogar', Valor: f.cordobaHogar.length ? '' : '—' },
    ...f.cordobaHogar.flatMap((ch) => [
      { Campo: '  Expediente', Valor: ch.expediente },
      { Campo: '  Fecha de anuncio', Valor: ch.fecha_anuncio },
      { Campo: '  Monto', Valor: ch.monto },
      { Campo: '  Viviendas', Valor: ch.casas },
      { Campo: '  Ok Ministro', Valor: ch.ok_gob },
      { Campo: '  Estado General', Valor: ch.estado_general },
      { Campo: '  Avance', Valor: ch.avance },
    ]),
    {},
    { Campo: 'Cordón Cuneta', Valor: f.cordonCuneta.length ? '' : '—' },
    ...f.cordonCuneta.flatMap((cc) => [
      { Campo: '  Expediente', Valor: cc.expediente },
      { Campo: '  Monto', Valor: cc.monto },
      { Campo: '  Estado General', Valor: cc.estado_general },
      { Campo: '  Última modificación', Valor: cc.updated_at },
      { Campo: '  Volumen', Valor: cc.volumen },
      { Campo: '  Avance', Valor: cc.avance },
    ]),
    {},
    { Campo: 'Mi Lugar', Valor: f.miLugar.length ? '' : '—' },
    ...f.miLugar.flatMap((m, i) => [
      { Campo: `  Proyecto ${i + 1} — Lotes`, Valor: m.lotes },
      { Campo: '  Monto', Valor: m.monto },
      { Campo: '  Estado Técnico', Valor: m.etecnico },
      { Campo: '  Estado Jurídico', Valor: m.ejuridico },
      { Campo: '  Estado Presupuestario', Valor: m.efinanciero },
      { Campo: '  Estado General', Valor: m.estado_general },
      { Campo: '  Avance', Valor: m.avance },
      { Campo: '  Última modificación', Valor: m.updated_at },
    ]),
  ]
  const gest = f.gestiones.filas.map((g) => ({
    Categoría: g.categoria_general_id,
    Detalle: g.detalle,
    'Fecha de ingreso': g.fecha_ingreso,
    'Días transcurridos': g.dias_transcurridos ?? '',
    Estado: g.estado,
    Urgencia: g.urgencia ?? '',
    'Último movimiento': g.ultimo_mov || '',
    'Nro expediente': g.nro_expediente || 'Sin Expediente',
  }))
  const gasif = f.gasifera.filas.map((g) => ({
    Campo: g.area,
    Valor: `${g.accion} | ${g.etapa} | ${g.estado} | $${g.monto_solicitado != null ? fmtNum(g.monto_solicitado) : '—'}`,
  }))
  const atp = f.atp.filas.map((c) => ({
    Campo: c.ministerio_destino,
    Valor: `${c.destino} | anuncio ${c.fecha_anuncio} | monto $${c.monto != null ? fmtNum(c.monto) : '—'}`
      + ` | entregado $${c.entregado != null ? fmtNum(c.entregado) : '—'} | ${c.entregas.length} entrega(s)`,
  }))
  // dos hojas: ficha (clave/valor) y gestiones (tabla) — exportToXlsx sólo hace 1 hoja,
  // así que apilamos: primero la ficha, una fila en blanco, luego cada tabla.
  const filas: Record<string, unknown>[] = [
    ...cab,
    {},
    { Campo: `Gestiones — Total ${f.gestiones.total}`, Valor: '' },
    ...gest.map((g) => ({ Campo: g.Categoría, Valor: `${g.Detalle} | ${g.Estado} | ${g['Fecha de ingreso']} | exp ${g['Nro expediente']}` })),
    {},
    { Campo: `Gasífera — Total ${f.gasifera.total}`, Valor: '' },
    ...gasif,
    {},
    { Campo: `ATP — Total ${f.atp.total}`, Valor: '' },
    ...atp,
    {},
    {
      Campo: `Datos Externos — Censo 2022 y Transferencias${f.datosExternos.transferencias_periodo !== '—' ? ` (${f.datosExternos.transferencias_periodo})` : ''}`,
      Valor: '',
    },
    { Campo: '  Población (Gobierno)', Valor: f.datosExternos.poblacion_2022 },
    ...(f.datosExternos.poblacion_censo_2022
      ? [{ Campo: '  Población (Censo 2022, difiere)', Valor: f.datosExternos.poblacion_censo_2022 }]
      : []),
    { Campo: '  Viviendas (Censo 2022)', Valor: f.datosExternos.viviendas_2022 },
    ...f.datosExternos.porConcepto.map((c) => ({ Campo: `  ${c.concepto}`, Valor: c.monto })),
    { Campo: '  Total transferencias', Valor: f.datosExternos.transferencias_total },
    { Campo: '  Transferencias per cápita', Valor: f.datosExternos.transferencias_per_capita },
    { Campo: '  Superficie del radio municipal', Valor: f.datosExternos.superficie_km2 },
    { Campo: '  Densidad en el radio municipal (hab/km²)', Valor: f.datosExternos.densidad },
    { Campo: '  Población (Censo 2010)', Valor: f.datosExternos.poblacion_2010 },
    { Campo: '  Crecimiento intercensal 2010–2022', Valor: f.datosExternos.crecimiento_intercensal },
    ...(f.fichaGobierno
      ? [
          {},
          { Campo: `${TITULO_FICHA_GOBIERNO} — acceso restringido`, Valor: '' },
          ...f.fichaGobierno.map((r) => ({ Campo: `  ${r.campo}`, Valor: r.valor })),
        ]
      : []),
  ]
  exportToXlsx(filas, 'Ficha municipio', `ficha_${norm(f.localidad).replace(/\s+/g, '-')}_${new Date().toISOString().slice(0, 10)}.xlsx`)
}
