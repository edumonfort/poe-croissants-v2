import type { ActId, CameraZone, GuidedStepId, TaskProgress } from '../types/poe';

export interface StepMeta {
  step: GuidedStepId;
  act: ActId;
  cameraZone: CameraZone;
  title: string;
  hint: string;
  customerBubble: string | null;
}

export const STEP_METADATA: Record<GuidedStepId, StepMeta> = {
  '1A_higiene': {
    step: '1A_higiene',
    act: 'acto1',
    cameraZone: 'higiene',
    title: 'Acto 1 · Higiene NOM-251',
    hint: 'Toca el casillero (joyas y EPP), mantén el lavabo hasta antebrazos (100 %) y equipa guantes o pasa a pinzas.',
    customerBubble: null,
  },
  '1B_superficies': {
    step: '1B_superficies',
    act: 'acto1',
    cameraZone: 'preparacion',
    title: 'Acto 1 · Superficies Limpias',
    hint: 'Retira la charola sucia, confirma charola limpia y rejilla, y toma pinzas si no llevas guantes.',
    customerBubble: null,
  },
  '1C_almacen_peps': {
    step: '1C_almacen_peps',
    act: 'acto1',
    cameraZone: 'almacen_peps',
    title: 'Acto 1 · Vitrina Seca y PEPS',
    hint: 'Cierra la vitrina, toma 2 frescos + 1 día anterior, extrae Lote A (07:00) de 2 °C y rota Lote C-1 de -18 °C.',
    customerBubble: '¡Buenos días! Un turno clásico y uno de ayer.',
  },
  '1D_charola_atomizado': {
    step: '1D_charola_atomizado',
    act: 'acto1',
    cameraZone: 'preparacion',
    title: 'Acto 1 · Charola >= 3 cm y Atomizador',
    hint: 'Separa las piezas >= 3 cm (verde ✓) y atomiza ligeramente (1–2 toques) solo el croissant del día anterior.',
    customerBubble: null,
  },
  '2A_conveccion_amb': {
    step: '2A_conveccion_amb',
    act: 'acto2',
    cameraZone: 'hornos',
    title: 'Acto 2 · Convección (Ambiente + Ayer)',
    hint: 'Arrastra o toca Convección: 165–175 °C, vent. Media-Baja y 3:30 min.',
    customerBubble: 'Para mesa 1: croissants dorados y crujientes.',
  },
  '2A_reposo_amb': {
    step: '2A_reposo_amb',
    act: 'acto2',
    cameraZone: 'reposo',
    title: 'Acto 2 · Reposo en Rejilla (1 min)',
    hint: 'Pasa las piezas a la rejilla metálica 1 min para estabilizar vapor y recuperar crocancia.',
    customerBubble: null,
  },
  '2A_conveccion_refrig': {
    step: '2A_conveccion_refrig',
    act: 'acto2',
    cameraZone: 'hornos',
    title: 'Acto 2 · Convección (Refrigerado PEPS)',
    hint: 'Hornea el Lote A (0–4 °C) en Convección: 165–175 °C, Media-Baja y 5:30 min.',
    customerBubble: '¡Dos más recién salidos del lote frío!',
  },
  '2A_reposo_refrig': {
    step: '2A_reposo_refrig',
    act: 'acto2',
    cameraZone: 'reposo',
    title: 'Acto 2 · Reposo Lote Frío (1 min)',
    hint: 'Reposa 1 min en rejilla metálica antes de servir la segunda carga.',
    customerBubble: null,
  },
  '2B_horno_rapido': {
    step: '2B_horno_rapido',
    act: 'acto2',
    cameraZone: 'hornos',
    title: 'Acto 2 · Pedido Urgente (Horno Rápido)',
    hint: 'Usa Horno Rápido (Prog. Panadería: 180 °C, 20% MW, 60% aire, 40 s) y verifica centro tibio.',
    customerBubble: '¡Llevo prisa! ¿Un croissant clásico rápido?',
  },
  '2C_tostador': {
    step: '2C_tostador',
    act: 'acto2',
    cameraZone: 'hornos',
    title: 'Acto 2 · Bajo Demanda (Tostador)',
    hint: 'Tostador a 160 °C por 3:30 min. ¡Atento al Minuto 3 para vigilar las puntas!',
    customerBubble: 'Uno bajo demanda, bien dorado sin quemar puntas.',
  },
  '2D_interrupcion': {
    step: '2D_interrupcion',
    act: 'acto2',
    cameraZone: 'higiene',
    title: 'Interrupción NOM-251 · Re-lavado',
    hint: 'Atendiste cobro/paquete: desecha guantes si llevas y repite lavado clínico hasta antebrazos (100 %).',
    customerBubble: '📦 Cobro en barra / entrega recibida.',
  },
  '3A_corte_frio': {
    step: '3A_corte_frio',
    act: 'acto3',
    cameraZone: 'encimera_rellenos',
    title: 'Acto 3 · Relleno Frío (Corte Longitudinal)',
    hint: 'Desliza horizontalmente (swipe) sobre el croissant para cortarlo con cuchillo de sierra. ¡No hornees relleno frío!',
    customerBubble: 'Un croissant frío de jamón y queso, por favor.',
  },
  '3A_hornear_solo_pan': {
    step: '3A_hornear_solo_pan',
    act: 'acto3',
    cameraZone: 'hornos',
    title: 'Acto 3 · Hornear Solo el Pan (2–3 min)',
    hint: 'Hornea solo el pan abierto en Convección (165–175 °C, Media-Baja, 2:30 min).',
    customerBubble: null,
  },
  '3A_montar_frio': {
    step: '3A_montar_frio',
    act: 'acto3',
    cameraZone: 'encimera_rellenos',
    title: 'Acto 3 · Montar Relleno Frío y Emplatar',
    hint: 'Toca o arrastra Jamón + Queso (o Ensalada) sobre el pan tibio y llévalo al plato.',
    customerBubble: null,
  },
  '3B_preparar_fundente': {
    step: '3B_preparar_fundente',
    act: 'acto3',
    cameraZone: 'encimera_rellenos',
    title: 'Acto 3 · Relleno Fundente',
    hint: 'Añade el queso para gratinar (pieza entera o cortada con swipe) antes de hornear.',
    customerBubble: '¡Y uno relleno de queso fundente bien caliente!',
  },
  '3B_hornear_fundente': {
    step: '3B_hornear_fundente',
    act: 'acto3',
    cameraZone: 'hornos',
    title: 'Acto 3 · Hornear Fundente (165 °C · 4–5 min)',
    hint: 'Configura Convección a 165 °C, Media-Baja y 4:30 min para asegurar >= 65 °C internos.',
    customerBubble: null,
  },
  '3B_sonda_fundente': {
    step: '3B_sonda_fundente',
    act: 'acto3',
    cameraZone: 'sonda_calidad',
    title: 'Acto 3 · Control Térmico (>= 65 °C)',
    hint: 'Toca o arrastra la sonda digital sobre el croissant para confirmar >= 65 °C y emplatar.',
    customerBubble: null,
  },
  '3C_cierre_merma': {
    step: '3C_cierre_merma',
    act: 'acto3',
    cameraZone: 'cierre_merma',
    title: 'Acto 3 · Calidad y Merma (> 15 min)',
    hint: 'Inspecciona y aprueba Pieza A (4 min). Rechaza recalentar Pieza B (18 min) y llévala al cubo de merma.',
    customerBubble: '¿Le das otro golpe de calor? Caliéntamelo otra vez.',
  },
  resumen: {
    step: 'resumen',
    act: 'resumen',
    cameraZone: 'cierre_merma',
    title: 'Turno Completado',
    hint: 'Revisa tu certificación POE y desglose de puntuación.',
    customerBubble: null,
  },
};

export interface MilestoneDefinition {
  id: number;
  code: string;
  act: ActId;
  title: string;
  maxPoints: number;
}

/**
 * 7 hitos/comandas pedagógicos que suman exactamente los 500 pts de Precisión POE:
 * - Hito 1 (Acto 1): PEPS + Vitrina + Charola >= 3 cm + Atomizador (100 pts)
 * - Hitos 2–5 (Acto 2): Convección Amb/Ayer (50) + Convección Refrig (50) + Horno Rápido (50) + Tostador Min 3 (50) = 200 pts
 * - Hitos 6–7 (Acto 3): Relleno Frío (100) + Relleno Fundente >= 65 °C (100) = 200 pts
 */
export const MILESTONE_DEFINITIONS: readonly MilestoneDefinition[] = [
  { id: 1, code: 'H1-PEPS', act: 'acto1', title: 'PEPS, Vitrina y Charola >= 3 cm', maxPoints: 100 },
  { id: 2, code: '2A-AMB', act: 'acto2', title: 'Convección Ambiente + Ayer + Rejilla', maxPoints: 50 },
  { id: 3, code: '2A-REF', act: 'acto2', title: 'Convección Refrigerado PEPS + Rejilla', maxPoints: 50 },
  { id: 4, code: '2B-RAP', act: 'acto2', title: 'Horno Rápido Urgente (40 s)', maxPoints: 50 },
  { id: 5, code: '2C-TOS', act: 'acto2', title: 'Tostador 160 °C + Vigilar Min 3', maxPoints: 50 },
  { id: 6, code: '3A-FRI', act: 'acto3', title: 'Relleno Frío (Sierra + Solo Pan 2:30)', maxPoints: 100 },
  { id: 7, code: '3B-FUN', act: 'acto3', title: 'Relleno Fundente (165 °C · Sonda >= 65 °C)', maxPoints: 100 },
] as const;

export function createInitialTasks(): TaskProgress[] {
  return MILESTONE_DEFINITIONS.map((m) => ({
    id: m.id,
    code: m.code,
    act: m.act,
    title: m.title,
    completed: false,
    optimal: false,
    errors: [],
    penaltyPoints: 0,
    maxPoints: m.maxPoints,
    scoreAwarded: 0,
  }));
}

export const POE_FEEDBACK_MESSAGES = {
  WASH_INCOMPLETE:
    'NOM-251: el lavado clínico debe cubrir hasta los antebrazos',
  WASH_WITH_GLOVES_BLOCKED:
    'NOM-251: Prohibido lavar con guantes puestos. Desecha los guantes usados primero.',
  BARE_HANDS:
    'NOM-251: Prohibido tocar el pan con manos desnudas',
  INTERRUPTION_TRIGGERED:
    'NOM-251: tras cualquier interrupción debes repetir el lavado clínico hasta los antebrazos antes de tocar pan o utensilios.',
  VITRINE_AIR_WARNING:
    'Cierra la vitrina seca para proteger el pan de corrientes de aire y evitar que se reseque',
  PEPS_FRIDGE_BLOCKED:
    'PEPS: extrae primero el lote de entrada más antigua (Lote A 07:00)',
  PEPS_FREEZER_BLOCKED:
    'PEPS (-18 °C): rota primero el lote más antiguo (Lote C-1 Día 1) hacia refrigeración 0–4 °C',
  SPACING_TOO_CLOSE: 'Gap < 3 cm',
  SPACING_OK: '3 cm ✓',
  ATOMIZER_EXCESS:
    'Exceso de agua: un atomizado ligero basta',
  ATOMIZER_WRONG_TARGET:
    'Solo se atomiza ligeramente el pan del día anterior antes de hornear',
  ATOMIZER_MISSING:
    'El pan del día anterior sin atomizar salió seco; aplica 1–2 toques ligeros antes de hornear.',
  CONVECTION_RACK_MISSING:
    'Falta reposo de 1 min en rejilla para estabilizar vapor interno y recuperar crocancia',
  RAPID_OVEN_COLD_BLOCKED:
    'El horno rápido requiere pieza a temperatura ambiente (35–45 s)',
  RAPID_OVEN_TIP:
    'Horno rápido: Prog. Panadería o 180 °C, 20% MW, 60% aire, 35–45 s.',
  TOASTER_MIN3_BADGE: 'Min 3 — Vigilar puntas del tostador',
  TOASTER_TIP:
    'Tostador/freidora de aire: 160 °C por 3–4 min y vigilar al Minuto 3.',
  MICROWAVE_FORBIDDEN:
    'PROHIBICIÓN ESTRICTA: El microondas convencional destruye el hojaldre dejándolo gomoso y correoso en segundos.',
  COLD_FILLING_IN_OVEN:
    'Los rellenos fríos nunca se hornean; agrega los ingredientes fríos inmediatamente antes de emplatar',
  COLD_FILLING_CUT_REQUIRED:
    'Corta primero longitudinalmente con cuchillo de sierra (swipe horizontal ±20°).',
  MELTING_PROBE_UNDER_65:
    'Núcleo a 54.8 °C (< 65 °C). Devuelve al horno hasta alcanzar mínimo 65 °C internos.',
  DOUBLE_REHEAT_BLOCKED:
    'Pierde calidad óptima después de 15 min. Prohibido recalentar una misma pieza dos veces; regístrala como merma operativa.',
  OVERTIME_ACTIVE:
    'Tiempo cumplido: termina el servicio (Ritmo 50/100)',
} as const;
