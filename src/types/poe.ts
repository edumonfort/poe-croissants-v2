export type ActId = 'acto1' | 'acto2' | 'acto3' | 'resumen';

export type CameraZone =
  | 'showcase'
  | 'higiene'
  | 'preparacion'
  | 'almacen_peps'
  | 'hornos'
  | 'reposo'
  | 'encimera_rellenos'
  | 'sonda_calidad'
  | 'cierre_merma';

export type GuidedStepId =
  | '1A_higiene'
  | '1B_superficies'
  | '1C_almacen_peps'
  | '1D_charola_atomizado'
  | '2A_conveccion_amb'
  | '2A_reposo_amb'
  | '2A_conveccion_refrig'
  | '2A_reposo_refrig'
  | '2B_horno_rapido'
  | '2C_tostador'
  | '2D_interrupcion'
  | '3A_corte_frio'
  | '3A_hornear_solo_pan'
  | '3A_montar_frio'
  | '3B_preparar_fundente'
  | '3B_hornear_fundente'
  | '3B_sonda_fundente'
  | '3C_cierre_merma'
  | 'resumen';

export type JewelryItem = 'reloj' | 'anillo' | 'pulsera';
export type PPEItem = 'cofia' | 'cubrebocas';
export type UtensilMode = 'mano_desnuda' | 'pinzas' | 'guantes';

export type CroissantOrigin = 'fresco' | 'dia_anterior' | 'refrigerado' | 'congelado';
export type VitrineTray = 'superior_fresco' | 'inferior_ayer';
export type ColdLotId = 'LOTE_A' | 'LOTE_B' | 'LOTE_C1' | 'LOTE_C2';
export type ColdZone = 'refrigeracion_0_4' | 'congelacion_m18';

export type EquipmentType = 'conveccion' | 'horno_rapido' | 'tostador' | 'microondas';
export type VentilationLevel = 'baja' | 'media_baja' | 'alta';
export type FillingType = 'ninguno' | 'frio' | 'fundente';

export type FillingVariant =
  | 'ninguno'
  | 'jamon_queso'
  | 'ensalada'
  | 'queso_gratinar'
  | 'chocolate'
  | 'almendra';

export type ColdIngredientItem = 'ham' | 'cheese' | 'salad';

export type CutStyle = 'entero' | 'cortado_longitudinal';

export type PieceLocation =
  | 'vitrina'
  | 'refrigeracion_lista'
  | 'tabla_corte'
  | 'charola'
  | 'staging_hornos'
  | 'horno'
  | 'rejilla'
  | 'plato'
  | 'expositor'
  | 'esperando_merma'
  | 'merma';

export type PieceQualityState =
  | 'crudo'
  | 'en_horno'
  | 'coccion_incompleta'
  | 'listo_para_reposo'
  | 'optimo'
  | 'seco'
  | 'quemado'
  | 'gomoso'
  | 'caducado';

export type WasteReason =
  | 'Vida útil > 15 min'
  | 'Microondas convencional (gomoso)'
  | 'Puntas quemadas (sin vigilar Min 3)'
  | 'Sobrehorneado / quemado';

export type FeedbackSeverity = 'info' | 'success' | 'warning' | 'error';

export const PHASE_TIMINGS = {
  TOTAL_TARGET_DURATION_S: 300, // 5:00 nominal
  MIN_VALID_DURATION_S: 240, // 4:00 min
  MAX_VALID_DURATION_S: 360, // 6:00 max
  VITRINE_AUTO_CLOSE_S: 4,
  VITRINE_OPEN_WARNING_S: 6,
  MAX_SHELF_LIFE_MINUTES: 15,
  WASH_HOLD_DURATION_S: 2.0,
  PROBE_MEASURE_DURATION_S: 1.2,
} as const;

export const DUAL_CLOCK_CONFIG = {
  CONVECTION_SCALE: 15, // 1 min POE = 4 s reales
  CONVECTION_COLD_FILLING_BREAD_POE_S: 150, // 02:30 -> 10 s
  CONVECTION_COLD_FILLING_BREAD_REAL_S: 10,
  CONVECTION_AMBIENT_POE_S: 210, // 03:30 -> 14 s
  CONVECTION_AMBIENT_REAL_S: 14,
  CONVECTION_MELTING_FILLING_POE_S: 270, // 04:30 -> 18 s
  CONVECTION_MELTING_FILLING_REAL_S: 18,
  CONVECTION_REFRIGERATED_POE_S: 330, // 05:30 -> 22 s
  CONVECTION_REFRIGERATED_REAL_S: 22,
  REST_RACK_SCALE: 15,
  REST_RACK_POE_S: 60, // 01:00 -> 4 s
  REST_RACK_REAL_S: 4,
  TOASTER_SCALE: 15,
  TOASTER_POE_S: 210, // 03:30 -> 12 s hasta Min 3 + 4.8 s ventana alerta ralentizada = 16.8 s reales
  TOASTER_REAL_S: 16.8,
  TOASTER_ALERT_POE_S: 180, // 03:00 -> 12 s reales
  TOASTER_ALERT_REAL_S: 12,
  TOASTER_WATCH_WINDOW_REAL_S: 4.8,
  RAPID_OVEN_POE_S: 40, // 00:40 -> 7 s reales
  RAPID_OVEN_REAL_S: 7,
  RAPID_OVEN_SCALE: 40 / 7,
  MICROWAVE_POE_S: 15, // 00:15 -> 2.5 s reales
  MICROWAVE_REAL_S: 2.5,
  MICROWAVE_SCALE: 6,
} as const;

export const GEOMETRY_CONSTANTS = {
  CROISSANT_LENGTH_M: 0.15,
  CROISSANT_WIDTH_M: 0.07,
  CROISSANT_HEIGHT_M: 0.055,
  TRAY_WIDTH_M: 0.40,
  TRAY_DEPTH_M: 0.30,
  MIN_TRAY_SPACING_M: 0.03,
  DEFAULT_TRAY_EDGE_MARGIN_M: 0.01,
  CUT_ANGLE_TOLERANCE_DEG: 20,
  PROBE_MIN_TEMP_C: 65,
  PROBE_OPTIMAL_TEMP_C: 67.4,
  PROBE_UNDERBAKED_TEMP_C: 54.8,
} as const;

export interface HygieneState {
  jewelryRemoved: Record<JewelryItem, boolean>;
  cofiaEquipped: boolean;
  cubrebocasEquipped: boolean;
  uniformeLimpioConfirmed: boolean;
  washProgress: number; // 0..100 (0-50 palmas/dedos, 50-100 antebrazos)
  washCompleted: boolean;
  hygieneClean: boolean;
  dirtyTrayRemoved: boolean;
  cleanTrayApproved: boolean;
  cleanRackApproved: boolean;
  utensilEquipped: UtensilMode;
  glovesDirtyAfterInterruption: boolean;
  glovesDiscarded: boolean;
  interruptionTriggered: boolean;
  interruptionResolved: boolean;
  bareHandAttempts: number;
  prematureWashReleases: number;
  interruptionViolations: number;
  act1HygieneCompleted: boolean;
}

export interface VitrineState {
  isOpen: boolean;
  openDurationS: number;
  autoCloseCountdownS: number | null;
  ambientTempC: number;
  closedInitially: boolean;
  airCurrentWarnings: number;
  stock: {
    fresco: number;
    dia_anterior: number;
  };
}

export interface ColdLot {
  id: ColdLotId;
  label: string;
  zone: ColdZone;
  entryOrder: number;
  timestampLabel: string;
  count: number;
  temperatureC: number;
}

export interface ColdStorageState {
  fridgeTempC: number;
  freezerTempC: number;
  fridgeDoorOpen: boolean;
  freezerDoorOpen: boolean;
  lots: Record<ColdLotId, ColdLot>;
  pepsExtractedCorrectly: boolean;
  pepsRotatedCorrectly: boolean;
  pepsErrors: number;
}

export interface TrayItemPlacement {
  id?: string;
  x: number;
  z: number;
  rotationY?: number;
  length?: number;
  width?: number;
}

export interface TrayBounds {
  width?: number;
  depth?: number;
  centerX?: number;
  centerZ?: number;
  edgeMargin?: number;
}

export interface TraySpacingPair {
  aId: string;
  bId: string;
  gapM: number;
  valid: boolean;
}

export interface TraySpacingResult {
  valid: boolean;
  minGapM: number;
  minEdgeClearanceM: number;
  requiredGapM: number;
  requiredEdgeMarginM: number;
  pairs: TraySpacingPair[];
  edgeViolations: string[];
  violations: string[];
  message: string;
}

export interface ConvectionConfig {
  temperatureC: number;
  ventilation: VentilationLevel;
  poeDurationS: number;
}

export interface RapidOvenConfig {
  presetPanaderia: boolean;
  temperatureC: number;
  microwavePct: number;
  hotAirPct: number;
  poeDurationS: number;
}

export interface ToasterConfig {
  temperatureC: number;
  poeDurationS: number;
}

export interface MicrowaveConfig {
  poeDurationS?: number;
}

export type EquipmentConfig =
  | { equipment: 'conveccion'; params: ConvectionConfig }
  | { equipment: 'horno_rapido'; params: RapidOvenConfig }
  | { equipment: 'tostador'; params: ToasterConfig }
  | { equipment: 'microondas'; params?: MicrowaveConfig };

export interface BakeRecord {
  equipment: EquipmentType;
  configSummary: string;
  poeBakedS: number;
  realBakedS: number;
  completedFullCycle: boolean;
}

export interface CroissantPiece {
  id: string;
  taskId: number | null;
  origin: CroissantOrigin;
  coldLotId: ColdLotId | null;
  fillingType: FillingType;
  fillingVariant: FillingVariant;
  coldIngredientsAdded: ColdIngredientItem[];
  cutStyle: CutStyle;
  cutAngleDeg: number | null;
  atomizerSprays: number;
  wetness: number;
  location: PieceLocation;
  trayPosition: TrayItemPlacement | null;
  bakeHistory: BakeRecord[];
  cumulativePoeBakeS: number;
  hasCompletedThermalCycle: boolean;
  restedOnRack: boolean;
  restProgressPoeS: number;
  rapidWarmCenterChecked: boolean;
  coldFillingAdded: boolean;
  probeMeasured: boolean;
  internalTempC: number;
  toasterWatchedAtMin3: boolean;
  burntTips: boolean;
  soggy: boolean;
  dry: boolean;
  shelfLifeMinutes: number;
  qualityState: PieceQualityState;
  isAuditPiece: boolean;
  auditId: 'pieza_a' | 'pieza_b' | null;
  inspectedBase: boolean;
}

export interface ActiveOvenSlot {
  id: string;
  equipment: EquipmentType;
  pieceIds: string[];
  config: ConvectionConfig | RapidOvenConfig | ToasterConfig | MicrowaveConfig;
  targetPoeS: number;
  targetRealS: number;
  scaleFactor: number;
  poeElapsedS: number;
  realElapsedS: number;
  min3AlertTriggered: boolean;
  min3Watched: boolean;
  completed: boolean;
}

export interface ActiveRackSlot {
  pieceId: string;
  targetPoeS: number;
  targetRealS: number;
  poeElapsedS: number;
  realElapsedS: number;
  completed: boolean;
}

export interface TaskProgress {
  id: number;
  code: string;
  act: ActId;
  title: string;
  completed: boolean;
  optimal: boolean;
  errors: string[];
  penaltyPoints: number;
  maxPoints: number;
  scoreAwarded: number;
}

export interface WasteLogEntry {
  id: string;
  pieceId: string;
  taskId: number | null;
  reason: WasteReason;
  timestampS: number;
}

export interface AuditState {
  piezaAInspected: boolean;
  piezaAApproved: boolean;
  piezaBInBin: boolean;
  piezaBWasteLogged: boolean;
  doubleReheatAttempted: boolean;
}

export interface ScoreBreakdown {
  nom251: number; // 0..200
  precisionPoe: number; // 0..500 (100 PEPS/charola + 200 hornos + 200 rellenos)
  calidadMerma: number; // 0..200
  ritmo: number; // 0..100
  total: number; // 0..1000
}

export interface FailedRule {
  id: string;
  category: 'NOM-251' | 'PEPS' | 'Equipos' | 'Rellenos' | 'Calidad y Merma' | 'Ritmo';
  message: string;
  critical: boolean;
}

export interface FinalEvaluation {
  stars: 1 | 2 | 3;
  tierLabel:
    | 'Maestro de La Barra Dorada'
    | 'Operador Certificado'
    | 'Requiere Refuerzo';
  score: ScoreBreakdown;
  optimalMilestonesCount: number;
  totalMilestonesCount: number;
  microwaveViolations: number;
  criticalFailures: string[];
  failedRules: FailedRule[];
  passed: boolean;
}

export interface FeedbackMessage {
  id: string;
  severity: FeedbackSeverity;
  code: string;
  message: string;
  timestampS: number;
}

export type POEGameEventType =
  | 'step_changed'
  | 'act_changed'
  | 'task_completed'
  | 'interruption_triggered'
  | 'interruption_resolved'
  | 'bare_hand_blocked'
  | 'vitrine_air_warning'
  | 'toaster_min3_alert'
  | 'toaster_burnt_tips'
  | 'microwave_trap_triggered'
  | 'double_reheat_blocked'
  | 'bake_completed'
  | 'rack_rest_completed'
  | 'probe_measured'
  | 'waste_logged'
  | 'game_finished';

export interface POEGameEvent {
  type: POEGameEventType;
  timestampS: number;
  payload?: Record<string, unknown>;
}

export interface ActionResult<T = unknown> {
  ok: boolean;
  code: string;
  message: string;
  data?: T;
}

export interface POESnapshot {
  act: ActId;
  step: GuidedStepId;
  cameraZone: CameraZone;
  elapsedS: number;
  stepElapsedS: number;
  overtimeActive: boolean;
  completedMilestones: number;
  totalMilestones: number;
  requestedMeltingFilling: 'queso_gratinar' | 'chocolate' | 'almendra';
  customerBubble: string | null;
  hygiene: HygieneState;
  vitrine: VitrineState;
  coldStorage: ColdStorageState;
  pieces: CroissantPiece[];
  trayPieceIds: string[];
  traySpacing: TraySpacingResult;
  ovenSlots: ActiveOvenSlot[];
  rackSlots: ActiveRackSlot[];
  tasks: TaskProgress[];
  wasteLog: WasteLogEntry[];
  audit: AuditState;
  microwaveViolations: number;
  forbiddenBadgeRevealed: boolean;
  score: ScoreBreakdown;
  evaluation: FinalEvaluation;
  lastFeedback: FeedbackMessage | null;
}

export interface POEEngineCallbacks {
  onStateChange?: (snapshot: POESnapshot) => void;
  onFeedback?: (feedback: FeedbackMessage) => void;
  onEvent?: (event: POEGameEvent) => void;
}
