import {
  ActionResult,
  ActId,
  ActiveOvenSlot,
  ActiveRackSlot,
  AuditState,
  CameraZone,
  ColdIngredientItem,
  ColdLot,
  ColdLotId,
  ColdStorageState,
  ConvectionConfig,
  CroissantOrigin,
  CroissantPiece,
  DUAL_CLOCK_CONFIG,
  EquipmentConfig,
  EquipmentType,
  FailedRule,
  FeedbackMessage,
  FeedbackSeverity,
  FillingVariant,
  FinalEvaluation,
  GEOMETRY_CONSTANTS,
  GuidedStepId,
  HygieneState,
  JewelryItem,
  PHASE_TIMINGS,
  POEEngineCallbacks,
  POEGameEvent,
  POEGameEventType,
  POESnapshot,
  PPEItem,
  RapidOvenConfig,
  ScoreBreakdown,
  TaskProgress,
  ToasterConfig,
  TrayBounds,
  TrayItemPlacement,
  TraySpacingPair,
  TraySpacingResult,
  UtensilMode,
  VitrineState,
  VitrineTray,
  WasteLogEntry,
  WasteReason,
} from '../types/poe';
import {
  createInitialTasks,
  POE_FEEDBACK_MESSAGES,
  STEP_METADATA,
} from './orders';

const EPSILON = 1e-6;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function roundTo(value: number, decimals = 6): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

export function realToPoeSeconds(
  equipment: EquipmentType | 'rejilla',
  realSeconds: number
): number {
  if (realSeconds <= 0) return 0;
  switch (equipment) {
    case 'conveccion':
      return realSeconds * DUAL_CLOCK_CONFIG.CONVECTION_SCALE;
    case 'tostador':
      return realSeconds * DUAL_CLOCK_CONFIG.TOASTER_SCALE;
    case 'rejilla':
      return realSeconds * DUAL_CLOCK_CONFIG.REST_RACK_SCALE;
    case 'horno_rapido':
      return realSeconds * DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE;
    case 'microondas':
      return realSeconds * DUAL_CLOCK_CONFIG.MICROWAVE_SCALE;
  }
}

export function poeToRealSeconds(
  equipment: EquipmentType | 'rejilla',
  poeSeconds: number
): number {
  if (poeSeconds <= 0) return 0;
  switch (equipment) {
    case 'conveccion':
      return poeSeconds / DUAL_CLOCK_CONFIG.CONVECTION_SCALE;
    case 'tostador':
      // 3:30 (210s POE) usa 16.8s reales: 12s hasta Min 3 + 4.8s reales de ventana ralentizada
      if (poeSeconds > DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S) {
        const extraPoe = poeSeconds - DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S;
        const baseTailPoe = DUAL_CLOCK_CONFIG.TOASTER_POE_S - DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S;
        const tailReal = Math.max(
          DUAL_CLOCK_CONFIG.TOASTER_WATCH_WINDOW_REAL_S,
          (extraPoe / baseTailPoe) * DUAL_CLOCK_CONFIG.TOASTER_WATCH_WINDOW_REAL_S
        );
        return roundTo(DUAL_CLOCK_CONFIG.TOASTER_ALERT_REAL_S + tailReal, 4);
      }
      return poeSeconds / DUAL_CLOCK_CONFIG.TOASTER_SCALE;
    case 'rejilla':
      return poeSeconds / DUAL_CLOCK_CONFIG.REST_RACK_SCALE;
    case 'horno_rapido':
      return poeSeconds / DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE;
    case 'microondas':
      return poeSeconds / DUAL_CLOCK_CONFIG.MICROWAVE_SCALE;
  }
}

/**
 * Validación geométrica pura superficie-a-superficie (AABB en XZ) sobre charola 0.40 x 0.30 m.
 */
export function checkTraySpacing(
  items: readonly TrayItemPlacement[],
  trayBounds?: TrayBounds
): TraySpacingResult {
  const trayW = trayBounds?.width ?? GEOMETRY_CONSTANTS.TRAY_WIDTH_M;
  const trayD = trayBounds?.depth ?? GEOMETRY_CONSTANTS.TRAY_DEPTH_M;
  const centerX = trayBounds?.centerX ?? 0;
  const centerZ = trayBounds?.centerZ ?? 0;
  const edgeMargin =
    trayBounds?.edgeMargin ?? GEOMETRY_CONSTANTS.DEFAULT_TRAY_EDGE_MARGIN_M;
  const requiredGapM = GEOMETRY_CONSTANTS.MIN_TRAY_SPACING_M;

  const minTrayX = centerX - trayW / 2;
  const maxTrayX = centerX + trayW / 2;
  const minTrayZ = centerZ - trayD / 2;
  const maxTrayZ = centerZ + trayD / 2;

  const boxes = items.map((item, idx) => {
    const length = item.length ?? GEOMETRY_CONSTANTS.CROISSANT_LENGTH_M;
    const width = item.width ?? GEOMETRY_CONSTANTS.CROISSANT_WIDTH_M;
    const rot = item.rotationY ?? 0;
    const cos = Math.abs(Math.cos(rot));
    const sin = Math.abs(Math.sin(rot));
    const halfX = (cos * length + sin * width) / 2;
    const halfZ = (sin * length + cos * width) / 2;

    return {
      id: item.id ?? `item_${idx + 1}`,
      x: item.x,
      z: item.z,
      halfX,
      halfZ,
    };
  });

  const edgeViolations: string[] = [];
  const violations: string[] = [];
  let minEdgeClearanceM = Infinity;

  for (const box of boxes) {
    const leftClearance = box.x - box.halfX - minTrayX;
    const rightClearance = maxTrayX - (box.x + box.halfX);
    const topClearance = box.z - box.halfZ - minTrayZ;
    const bottomClearance = maxTrayZ - (box.z + box.halfZ);
    const itemClearance = Math.min(
      leftClearance,
      rightClearance,
      topClearance,
      bottomClearance
    );

    if (itemClearance < minEdgeClearanceM) {
      minEdgeClearanceM = itemClearance;
    }

    if (itemClearance + EPSILON < edgeMargin) {
      edgeViolations.push(box.id);
      if (itemClearance < -EPSILON) {
        violations.push('Un croissant quedó fuera de la charola.');
      } else {
        violations.push('Un croissant está demasiado cerca del borde de la charola.');
      }
    }
  }

  const pairs: TraySpacingPair[] = [];
  let minGapM = Infinity;

  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i];
      const b = boxes[j];
      const dx = Math.abs(a.x - b.x) - (a.halfX + b.halfX);
      const dz = Math.abs(a.z - b.z) - (a.halfZ + b.halfZ);

      let rawGap: number;
      if (dx <= 0 && dz <= 0) {
        rawGap = -Math.min(-dx, -dz);
      } else if (dx > 0 && dz > 0) {
        rawGap = Math.hypot(dx, dz);
      } else {
        rawGap = Math.max(dx, dz);
      }

      const gapM = roundTo(rawGap, 6);
      const pairValid = gapM + EPSILON >= requiredGapM;
      pairs.push({ aId: a.id, bId: b.id, gapM, valid: pairValid });

      if (gapM < minGapM) minGapM = gapM;

      if (!pairValid) {
        const rawGapCm = Math.max(0, gapM * 100);
        const displayGapCm = Math.min(2.9, Math.floor(rawGapCm * 10 + 1e-6) / 10);
        violations.push(
          `${POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE} (${displayGapCm.toFixed(1)} cm)`
        );
      }
    }
  }

  if (boxes.length === 0) {
    minEdgeClearanceM = trayW / 2;
  }

  const valid = violations.length === 0;
  const message = valid
    ? POE_FEEDBACK_MESSAGES.SPACING_OK
    : violations[0] ?? POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE;

  return {
    valid,
    minGapM: minGapM === Infinity ? Infinity : roundTo(minGapM, 6),
    minEdgeClearanceM: roundTo(minEdgeClearanceM, 6),
    requiredGapM,
    requiredEdgeMarginM: edgeMargin,
    pairs,
    edgeViolations,
    violations,
    message,
  };
}

export type POEEventListener = (event: POEGameEvent) => void;

export class POEEngine {
  private act: ActId = 'acto1';
  private step: GuidedStepId = '1A_higiene';
  private elapsedS = 0;
  private stepElapsedS = 0;
  private overtimeActive = false;

  private hygiene: HygieneState;
  private vitrine: VitrineState;
  private coldStorage: ColdStorageState;
  private pieces: Map<string, CroissantPiece> = new Map();
  private ovenSlots: ActiveOvenSlot[] = [];
  private rackSlots: ActiveRackSlot[] = [];
  private tasks: TaskProgress[] = createInitialTasks();
  private wasteLog: WasteLogEntry[] = [];
  private audit: AuditState;
  private microwaveViolations = 0;
  private forbiddenBadgeRevealed = false;
  private requestedMeltingFilling: 'queso_gratinar' | 'chocolate' | 'almendra' = 'queso_gratinar';
  private lastFeedback: FeedbackMessage | null = null;
  private summaryDelayCountdownS: number | null = null;

  private nextPieceSeq = 1;
  private nextSlotSeq = 1;
  private nextFeedbackSeq = 1;
  private nextWasteSeq = 1;
  private vitrineWarningIssuedForCurrentOpen = false;
  private callbacks: POEEngineCallbacks;
  private listeners: Map<POEGameEventType | '*', Set<POEEventListener>> = new Map();

  constructor(callbacks: POEEngineCallbacks = {}) {
    this.callbacks = callbacks;
    this.hygiene = this.createInitialHygieneState();
    this.vitrine = this.createInitialVitrineState();
    this.coldStorage = this.createInitialColdStorageState();
    this.audit = this.createInitialAuditState();
  }

  private createInitialHygieneState(): HygieneState {
    return {
      jewelryRemoved: { reloj: false, anillo: false, pulsera: false },
      cofiaEquipped: false,
      cubrebocasEquipped: false,
      uniformeLimpioConfirmed: false,
      washProgress: 0,
      washCompleted: false,
      hygieneClean: false,
      dirtyTrayRemoved: false,
      cleanTrayApproved: false,
      cleanRackApproved: false,
      utensilEquipped: 'mano_desnuda',
      glovesDirtyAfterInterruption: false,
      glovesDiscarded: false,
      interruptionTriggered: false,
      interruptionResolved: false,
      bareHandAttempts: 0,
      prematureWashReleases: 0,
      interruptionViolations: 0,
      act1HygieneCompleted: false,
    };
  }

  private createInitialVitrineState(): VitrineState {
    return {
      isOpen: true, // Inicia entreabierta en pre-apertura; debe cerrarse para proteger de corrientes de aire
      openDurationS: 0,
      autoCloseCountdownS: null,
      ambientTempC: 21,
      closedInitially: false,
      airCurrentWarnings: 0,
      stock: {
        fresco: 6,
        dia_anterior: 3,
      },
    };
  }

  private createInitialColdStorageState(): ColdStorageState {
    return {
      fridgeTempC: 2,
      freezerTempC: -18,
      fridgeDoorOpen: false,
      freezerDoorOpen: false,
      lots: {
        LOTE_A: {
          id: 'LOTE_A',
          label: 'Lote A (07:00)',
          zone: 'refrigeracion_0_4',
          entryOrder: 1,
          timestampLabel: '07:00',
          count: 4,
          temperatureC: 2,
        },
        LOTE_B: {
          id: 'LOTE_B',
          label: 'Lote B (10:00)',
          zone: 'refrigeracion_0_4',
          entryOrder: 2,
          timestampLabel: '10:00',
          count: 4,
          temperatureC: 2,
        },
        LOTE_C1: {
          id: 'LOTE_C1',
          label: 'Lote C-1 (Día 1)',
          zone: 'congelacion_m18',
          entryOrder: 1,
          timestampLabel: 'Día 1',
          count: 4,
          temperatureC: -18,
        },
        LOTE_C2: {
          id: 'LOTE_C2',
          label: 'Lote C-2 (Día 2)',
          zone: 'congelacion_m18',
          entryOrder: 2,
          timestampLabel: 'Día 2',
          count: 4,
          temperatureC: -18,
        },
      },
      pepsExtractedCorrectly: false,
      pepsRotatedCorrectly: false,
      pepsErrors: 0,
    };
  }

  private createInitialAuditState(): AuditState {
    return {
      piezaAInspected: false,
      piezaAApproved: false,
      piezaBInBin: false,
      piezaBWasteLogged: false,
      doubleReheatAttempted: false,
    };
  }

  public on(event: POEGameEventType | '*', listener: POEEventListener): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(listener);
    return () => this.off(event, listener);
  }

  public off(event: POEGameEventType | '*', listener: POEEventListener): void {
    this.listeners.get(event)?.delete(listener);
  }

  private emitEvent(type: POEGameEventType, payload?: Record<string, unknown>): void {
    const event: POEGameEvent = {
      type,
      timestampS: roundTo(this.elapsedS, 3),
      payload,
    };
    this.listeners.get(type)?.forEach((fn) => fn(event));
    this.listeners.get('*')?.forEach((fn) => fn(event));
    this.callbacks.onEvent?.(event);
  }

  private emitFeedback(severity: FeedbackSeverity, code: string, message: string): void {
    const fb: FeedbackMessage = {
      id: `fb_${this.nextFeedbackSeq++}`,
      severity,
      code,
      message,
      timestampS: roundTo(this.elapsedS, 3),
    };
    this.lastFeedback = fb;
    this.callbacks.onFeedback?.(fb);
  }

  private notifyStateChange(): void {
    this.callbacks.onStateChange?.(this.getSnapshot());
  }

  private fail(code: string, message: string, severity: FeedbackSeverity = 'error'): ActionResult<never> {
    this.emitFeedback(severity, code, message);
    this.notifyStateChange();
    return { ok: false, code, message };
  }

  private succeed<T = undefined>(
    code: string,
    message: string,
    data?: T,
    severity: FeedbackSeverity = 'success'
  ): ActionResult<T> {
    this.emitFeedback(severity, code, message);
    this.notifyStateChange();
    return { ok: true, code, message, data };
  }

  private getTask(taskId: number): TaskProgress | undefined {
    return this.tasks.find((t) => t.id === taskId);
  }

  private recordTaskError(taskId: number | null, message: string, penaltyPts: number): void {
    if (taskId === null) return;
    const task = this.getTask(taskId);
    if (!task) return;
    task.errors.push(message);
    task.penaltyPoints += penaltyPts;
  }

  private completeTask(taskId: number): TaskProgress | undefined {
    const task = this.getTask(taskId);
    if (!task || task.completed) return task;
    task.completed = true;
    task.scoreAwarded = clamp(task.maxPoints - task.penaltyPoints, 0, task.maxPoints);
    task.optimal = task.errors.length === 0 && task.scoreAwarded === task.maxPoints;
    this.emitEvent('task_completed', {
      taskId,
      code: task.code,
      scoreAwarded: task.scoreAwarded,
      optimal: task.optimal,
    });
    return task;
  }

  private transitionStep(nextStep: GuidedStepId): void {
    if (this.step === nextStep) return;
    const prevStep = this.step;
    const prevAct = this.act;
    const meta = STEP_METADATA[nextStep];
    this.step = nextStep;
    this.act = meta.act;
    this.stepElapsedS = 0;

    if (prevAct !== this.act) {
      this.emitEvent('act_changed', { from: prevAct, to: this.act });
    }
    this.emitEvent('step_changed', {
      from: prevStep,
      to: nextStep,
      cameraZone: meta.cameraZone,
    });
    this.notifyStateChange();
  }

  private createPiece(
    origin: CroissantOrigin,
    taskId: number | null,
    coldLotId: ColdLotId | null
  ): CroissantPiece {
    const id = `croissant_${this.nextPieceSeq++}`;
    const piece: CroissantPiece = {
      id,
      taskId,
      origin,
      coldLotId,
      fillingType: 'ninguno',
      fillingVariant: 'ninguno',
      coldIngredientsAdded: [],
      cutStyle: 'entero',
      cutAngleDeg: null,
      atomizerSprays: 0,
      wetness: 0,
      location: 'charola',
      trayPosition: null,
      bakeHistory: [],
      cumulativePoeBakeS: 0,
      hasCompletedThermalCycle: false,
      restedOnRack: false,
      restProgressPoeS: 0,
      rapidWarmCenterChecked: false,
      coldFillingAdded: false,
      probeMeasured: false,
      internalTempC: origin === 'refrigerado' ? 2 : origin === 'congelado' ? -18 : 21,
      toasterWatchedAtMin3: false,
      burntTips: false,
      soggy: false,
      dry: false,
      shelfLifeMinutes: 0,
      qualityState: 'crudo',
      isAuditPiece: false,
      auditId: null,
      inspectedBase: false,
    };
    this.pieces.set(id, piece);
    return piece;
  }

  // =========================================================================
  // ACTO 1 — PASO 1A: HIGIENE NOM-251 (HygieneLocker, WashStation, Gloves)
  // =========================================================================

  public isJewelryAllRemoved(): boolean {
    const j = this.hygiene.jewelryRemoved;
    return j.reloj && j.anillo && j.pulsera;
  }

  public isPPEAllComplete(): boolean {
    return (
      this.hygiene.cofiaEquipped &&
      this.hygiene.cubrebocasEquipped &&
      this.hygiene.uniformeLimpioConfirmed
    );
  }

  public removeJewelry(item: JewelryItem): ActionResult {
    this.hygiene.jewelryRemoved[item] = true;
    const res = this.succeed('JEWELRY_REMOVED', `Accesorio retirado: ${item}.`);
    this.checkStep1ACompletion();
    return res;
  }

  /** Micro-popover HygieneLocker botón 1: retirar reloj, anillo y pulsera en 1 toque */
  public removeAllJewelry(): ActionResult {
    this.hygiene.jewelryRemoved = { reloj: true, anillo: true, pulsera: true };
    const res = this.succeed(
      'JEWELRY_ALL_REMOVED',
      'Reloj, anillo y pulsera guardados en el casillero (NOM-251 ✓).'
    );
    this.checkStep1ACompletion();
    return res;
  }

  public equipPPE(item: PPEItem): ActionResult {
    if (item === 'cofia') this.hygiene.cofiaEquipped = true;
    else this.hygiene.cubrebocasEquipped = true;
    const res = this.succeed('PPE_EQUIPPED', `Equipado: ${item}.`);
    this.checkStep1ACompletion();
    return res;
  }

  public confirmUniformClean(): ActionResult {
    this.hygiene.uniformeLimpioConfirmed = true;
    const res = this.succeed('UNIFORM_CONFIRMED', 'Uniforme limpio confirmado.');
    this.checkStep1ACompletion();
    return res;
  }

  /** Micro-popover HygieneLocker botón 2: equipar cofia, cubrebocas y confirmar uniforme en 1 toque */
  public equipAllPPE(): ActionResult {
    this.hygiene.cofiaEquipped = true;
    this.hygiene.cubrebocasEquipped = true;
    this.hygiene.uniformeLimpioConfirmed = true;
    const res = this.succeed(
      'PPE_ALL_EQUIPPED',
      'Cofia, cubrebocas y uniforme limpio confirmados (NOM-251 ✓).'
    );
    this.checkStep1ACompletion();
    return res;
  }

  public scrubHands(deltaPct: number): ActionResult<number> {
    if (!Number.isFinite(deltaPct) || deltaPct <= 0) {
      return this.fail('INVALID_SCRUB', 'Movimiento de lavado inválido.', 'warning');
    }

    if (
      this.hygiene.utensilEquipped === 'guantes' &&
      this.hygiene.glovesDirtyAfterInterruption
    ) {
      this.hygiene.interruptionViolations++;
      return this.fail(
        'WASH_WITH_GLOVES_BLOCKED',
        POE_FEEDBACK_MESSAGES.WASH_WITH_GLOVES_BLOCKED
      );
    }

    this.hygiene.washProgress = clamp(this.hygiene.washProgress + deltaPct, 0, 100);
    if (this.hygiene.washProgress >= 100) {
      this.hygiene.washCompleted = true;
      this.hygiene.hygieneClean = true;

      // Resolver interrupción automáticamente si usaba pinzas
      if (
        this.step === '2D_interrupcion' &&
        this.hygiene.interruptionTriggered &&
        !this.hygiene.interruptionResolved &&
        this.hygiene.utensilEquipped === 'pinzas'
      ) {
        this.resolveInterruption('pinzas_relavado');
        return this.succeed(
          'WASH_COMPLETE',
          'Re-lavado clínico hasta antebrazos completado (NOM-251 ✓).',
          100
        );
      }

      const res = this.succeed(
        'WASH_COMPLETE',
        'Lavado clínico hasta antebrazos completado (100 % NOM-251 ✓).',
        100
      );
      this.checkStep1ACompletion();
      return res;
    }

    this.notifyStateChange();
    return {
      ok: true,
      code: 'WASH_IN_PROGRESS',
      message:
        this.hygiene.washProgress < 50
          ? `Palmas y dedos: ${Math.round(this.hygiene.washProgress)} %`
          : `Hasta antebrazos: ${Math.round(this.hygiene.washProgress)} %`,
      data: this.hygiene.washProgress,
    };
  }

  public releaseWash(): ActionResult<number> {
    if (this.hygiene.washCompleted && this.hygiene.washProgress >= 100) {
      return { ok: true, code: 'WASH_ALREADY_COMPLETE', message: 'Lavado completo.', data: 100 };
    }
    if (this.hygiene.washProgress <= 0) {
      return { ok: true, code: 'WASH_IDLE', message: 'Sin progreso de lavado.', data: 0 };
    }

    this.hygiene.prematureWashReleases++;
    // Reinicia el tramo de antebrazos (50 %) o 0 % si ni siquiera completó palmas
    this.hygiene.washProgress = this.hygiene.washProgress >= 50 ? 50 : 0;
    this.hygiene.washCompleted = false;
    this.hygiene.hygieneClean = false;
    return this.fail('WASH_INCOMPLETE', POE_FEEDBACK_MESSAGES.WASH_INCOMPLETE, 'warning');
  }

  public discardUsedGloves(): ActionResult {
    if (this.hygiene.utensilEquipped !== 'guantes') {
      return this.fail('NO_GLOVES_TO_DISCARD', 'No llevas guantes desechables puestos.', 'warning');
    }
    this.hygiene.utensilEquipped = 'mano_desnuda';
    this.hygiene.glovesDirtyAfterInterruption = false;
    this.hygiene.glovesDiscarded = true;
    return this.succeed(
      'GLOVES_DISCARDED',
      'Guantes usados desechados. Realiza ahora el lavado clínico hasta antebrazos.'
    );
  }

  public equipUtensil(utensil: Exclude<UtensilMode, 'mano_desnuda'>): ActionResult {
    if (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved) {
      if (this.hygiene.glovesDirtyAfterInterruption && !this.hygiene.glovesDiscarded) {
        this.hygiene.interruptionViolations++;
        return this.fail(
          'MUST_DISCARD_GLOVES_FIRST',
          'NOM-251: Primero desecha los guantes usados antes de lavarte y tomar un par nuevo.'
        );
      }
      if (!this.hygiene.hygieneClean || !this.hygiene.washCompleted) {
        this.hygiene.interruptionViolations++;
        return this.fail(
          'INTERRUPTION_REWASH_REQUIRED',
          POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
        );
      }
    }

    this.hygiene.utensilEquipped = utensil;

    if (
      this.step === '2D_interrupcion' &&
      this.hygiene.interruptionTriggered &&
      !this.hygiene.interruptionResolved &&
      this.hygiene.hygieneClean
    ) {
      this.resolveInterruption(utensil === 'guantes' ? 'guantes_nuevos' : 'pinzas_relavado');
      return this.succeed(
        'UTENSIL_EQUIPPED',
        utensil === 'guantes'
          ? 'Guantes nuevos colocados tras re-lavado (NOM-251 ✓).'
          : 'Pinzas desinfectadas listas tras re-lavado (NOM-251 ✓).'
      );
    }

    const res = this.succeed(
      'UTENSIL_EQUIPPED',
      utensil === 'guantes'
        ? 'Guantes desechables de grado alimenticio equipados.'
        : 'Pinzas de acero inoxidable desinfectadas equipadas.'
    );
    this.checkStep1ACompletion();
    this.checkStep1BCompletion();
    return res;
  }

  /** Permite pasar de 1A (higiene) a 1B (encimera) para elegir pinzas en lugar de guantes */
  public proceedToSurfacesForTongs(): ActionResult {
    if (this.step !== '1A_higiene') {
      return { ok: true, code: 'ALREADY_ADVANCED', message: 'Ya estás en la estación.' };
    }
    if (!this.isJewelryAllRemoved() || !this.isPPEAllComplete() || !this.hygiene.washCompleted) {
      return this.fail(
        'HYGIENE_INCOMPLETE',
        'Completa primero el casillero (joyas + EPP) y el lavado clínico hasta antebrazos (100 %).'
      );
    }
    this.transitionStep('1B_superficies');
    return this.succeed('MOVED_TO_SURFACES', 'Verifica superficies limpias y toma las pinzas de acero.');
  }

  private checkStep1ACompletion(): void {
    if (this.step !== '1A_higiene') return;
    if (
      this.isJewelryAllRemoved() &&
      this.isPPEAllComplete() &&
      this.hygiene.washCompleted &&
      this.hygiene.utensilEquipped !== 'mano_desnuda'
    ) {
      this.transitionStep('1B_superficies');
    }
  }

  // =========================================================================
  // ACTO 1 — PASO 1B: SUPERFICIES LIMPIAS
  // =========================================================================

  public removeDirtyTray(): ActionResult {
    this.hygiene.dirtyTrayRemoved = true;
    const res = this.succeed(
      'DIRTY_TRAY_REMOVED',
      'Charola con residuos quemados y grasa retirada (NOM-251 ✓).'
    );
    this.checkStep1BCompletion();
    return res;
  }

  public approveCleanSurfaces(target: 'charola' | 'rejilla' | 'ambas' = 'ambas'): ActionResult {
    if (target === 'charola' || target === 'ambas') {
      this.hygiene.cleanTrayApproved = true;
    }
    if (target === 'rejilla' || target === 'ambas') {
      this.hygiene.cleanRackApproved = true;
    }
    const label =
      target === 'charola'
        ? 'Charola limpia verificada ✓'
        : target === 'rejilla'
          ? 'Rejilla metálica limpia verificada ✓'
          : 'Superficies limpias verificadas ✓';
    const res = this.succeed('CLEAN_SURFACES_APPROVED', label);
    this.checkStep1BCompletion();
    return res;
  }

  private checkStep1BCompletion(): void {
    if (this.step !== '1B_superficies') return;
    if (
      this.hygiene.dirtyTrayRemoved &&
      this.hygiene.cleanTrayApproved &&
      this.hygiene.cleanRackApproved &&
      this.hygiene.utensilEquipped !== 'mano_desnuda'
    ) {
      this.hygiene.act1HygieneCompleted = true;
      this.transitionStep('1C_almacen_peps');
    }
  }

  // =========================================================================
  // GUARDA DE MANIPULACIÓN DE ALIMENTOS (NOM-251)
  // =========================================================================

  public checkFoodHandlingAllowed(): ActionResult<never> | null {
    if (this.step === '1A_higiene' || this.step === '1B_superficies') {
      if (this.hygiene.utensilEquipped === 'mano_desnuda') {
        this.hygiene.bareHandAttempts++;
        this.emitEvent('bare_hand_blocked', { attempts: this.hygiene.bareHandAttempts });
        return this.fail('BARE_HANDS_BLOCKED', POE_FEEDBACK_MESSAGES.BARE_HANDS);
      }
      return this.fail(
        'ACT1_HYGIENE_REQUIRED',
        'Completa primero la higiene NOM-251 y verificación de superficies.'
      );
    }

    if (!this.hygiene.hygieneClean || (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved)) {
      this.hygiene.interruptionViolations++;
      return this.fail('INTERRUPTION_BLOCKED', POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED);
    }

    if (this.hygiene.utensilEquipped === 'mano_desnuda') {
      this.hygiene.bareHandAttempts++;
      this.emitEvent('bare_hand_blocked', { attempts: this.hygiene.bareHandAttempts });
      return this.fail('BARE_HANDS_BLOCKED', POE_FEEDBACK_MESSAGES.BARE_HANDS);
    }

    return null;
  }

  /** Para pruebas o intentos directos de tocar pan con manos desnudas desde la escena 3D */
  public attemptBareHandTouch(): ActionResult<never> | ActionResult {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;
    return { ok: true, code: 'HANDLING_ALLOWED', message: 'Utensilio higiénico activo.' };
  }

  // =========================================================================
  // ACTO 1 — PASO 1C: VITRINA SECA DESAGRUPADA Y CADENA DE FRÍO PEPS
  // =========================================================================

  public openVitrine(): ActionResult {
    this.vitrine.isOpen = true;
    this.vitrine.openDurationS = 0;
    this.vitrine.autoCloseCountdownS = null;
    this.vitrineWarningIssuedForCurrentOpen = false;
    this.notifyStateChange();
    return { ok: true, code: 'VITRINE_OPENED', message: 'Puerta de vitrina seca abierta.' };
  }

  public closeVitrine(): ActionResult {
    this.vitrine.isOpen = false;
    this.vitrine.openDurationS = 0;
    this.vitrine.autoCloseCountdownS = null;
    this.vitrineWarningIssuedForCurrentOpen = false;
    this.vitrine.closedInitially = true;
    const res = this.succeed('VITRINE_CLOSED', 'Vitrina seca cerrada (protegida de corrientes de aire ✓).');
    this.checkStep1CCompletion();
    return res;
  }

  public setColdDrawerOpen(zone: 'fridge' | 'freezer', open: boolean): void {
    if (zone === 'fridge') this.coldStorage.fridgeDoorOpen = open;
    else this.coldStorage.freezerDoorOpen = open;
    this.notifyStateChange();
  }

  public extractFromVitrine(tray: VitrineTray): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    if (!this.vitrine.isOpen) {
      this.openVitrine();
    }

    const origin: CroissantOrigin = tray === 'superior_fresco' ? 'fresco' : 'dia_anterior';
    if (this.vitrine.stock[origin] <= 0) {
      return this.fail('VITRINE_OUT_OF_STOCK', 'Sin stock disponible en esa balda.');
    }

    // Limitar extracción en Paso 1C a 2 frescos y 1 día anterior para Carga 1
    if (this.step === '1C_almacen_peps') {
      const carga1 = this.getTaskPieces(2);
      const freshCount = carga1.filter((p) => p.origin === 'fresco').length;
      const oldCount = carga1.filter((p) => p.origin === 'dia_anterior').length;
      if (origin === 'fresco' && freshCount >= 2) {
        return this.fail(
          'FRESH_ALREADY_READY',
          'Ya tienes los 2 croissants frescos; extrae 1 del «Día anterior» (balda inferior) o completa PEPS.',
          'info'
        );
      }
      if (origin === 'dia_anterior' && oldCount >= 1) {
        return this.fail(
          'OLD_ALREADY_READY',
          'Ya tienes el croissant del «Día anterior».',
          'info'
        );
      }
    }

    this.vitrine.stock[origin]--;
    // Cierre automático a los 4 s tras extraer (GDD v2 §4.1)
    this.vitrine.autoCloseCountdownS = PHASE_TIMINGS.VITRINE_AUTO_CLOSE_S;

    const piece = this.createPiece(origin, 2, null);
    piece.location = 'charola';

    const res = this.succeed(
      'EXTRACTED_VITRINE',
      origin === 'fresco'
        ? 'Extraído de balda superior: Fresco del día ✓'
        : 'Extraído de balda inferior: Día anterior (requiere atomizado ligero) ✓',
      piece
    );
    this.checkStep1CCompletion();
    return res;
  }

  public extractFromColdStorage(lotId: ColdLotId, quantity = 2): ActionResult<CroissantPiece[]> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const lot = this.coldStorage.lots[lotId];
    if (!lot || lot.count <= 0) {
      return this.fail('LOT_EMPTY', `El lote ${lotId} está vacío.`);
    }

    if (lot.zone === 'congelacion_m18') {
      this.coldStorage.pepsErrors++;
      this.recordTaskError(1, 'No se hornea directo desde -18 °C; rota a refrigeración.', 20);
      return this.fail(
        'FREEZER_DIRECT_BAKE_BLOCKED',
        'Cadena de frío (-18 °C): rota el lote a refrigeración (0–4 °C) antes de regenerar.'
      );
    }

    // Regla PEPS estricta (GDD v2 §4.1): elegir Lote B bloquea con toast PEPS
    const olderAvailable = Object.values(this.coldStorage.lots).some(
      (other) =>
        other.zone === 'refrigeracion_0_4' &&
        other.count > 0 &&
        other.entryOrder < lot.entryOrder
    );
    if (olderAvailable) {
      this.coldStorage.pepsErrors++;
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.PEPS_FRIDGE_BLOCKED, 20);
      return this.fail('PEPS_WRONG_LOT_BLOCKED', POE_FEEDBACK_MESSAGES.PEPS_FRIDGE_BLOCKED);
    }

    if (this.coldStorage.pepsExtractedCorrectly && this.step === '1C_almacen_peps') {
      return {
        ok: true,
        code: 'PEPS_ALREADY_EXTRACTED',
        message: 'Lote A (07:00) ya reservado para Carga 2.',
        data: [],
      };
    }

    const take = Math.min(quantity, lot.count);
    const extracted: CroissantPiece[] = [];
    for (let i = 0; i < take; i++) {
      lot.count--;
      const piece = this.createPiece('refrigerado', 3, lot.id);
      piece.location = 'refrigeracion_lista';
      extracted.push(piece);
    }

    this.coldStorage.pepsExtractedCorrectly = true;
    this.coldStorage.fridgeDoorOpen = false;
    const res = this.succeed(
      'EXTRACTED_COLD_PEPS_OK',
      `PEPS ✓: ${lot.label} (2 °C · 0–4 °C) reservado para Carga 2.`,
      extracted
    );
    this.checkStep1CCompletion();
    return res;
  }

  public rotateFreezerLotToFridge(lotId: 'LOTE_C1' | 'LOTE_C2'): ActionResult<ColdLot> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const lot = this.coldStorage.lots[lotId];
    if (lot.zone !== 'congelacion_m18') {
      return this.fail('LOT_ALREADY_IN_FRIDGE', `${lot.label} ya fue rotado a refrigeración.`, 'info');
    }

    const olderFreezerAvailable = Object.values(this.coldStorage.lots).some(
      (other) =>
        other.zone === 'congelacion_m18' &&
        other.count > 0 &&
        other.entryOrder < lot.entryOrder
    );

    if (olderFreezerAvailable) {
      this.coldStorage.pepsErrors++;
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.PEPS_FREEZER_BLOCKED, 20);
      return this.fail('PEPS_FREEZER_WRONG_LOT', POE_FEEDBACK_MESSAGES.PEPS_FREEZER_BLOCKED);
    }

    lot.zone = 'refrigeracion_0_4';
    lot.temperatureC = this.coldStorage.fridgeTempC;
    lot.entryOrder = 3;
    this.coldStorage.pepsRotatedCorrectly = true;
    this.coldStorage.freezerDoorOpen = false;

    const res = this.succeed(
      'ROTATED_PEPS_OK',
      `Rotación PEPS ✓: ${lot.label} pasado de -18 °C a refrigeración 0–4 °C.`,
      lot
    );
    this.checkStep1CCompletion();
    return res;
  }

  private checkStep1CCompletion(): void {
    if (this.step !== '1C_almacen_peps') return;
    const carga1 = this.getTaskPieces(2);
    const freshCount = carga1.filter((p) => p.origin === 'fresco').length;
    const oldCount = carga1.filter((p) => p.origin === 'dia_anterior').length;

    if (
      this.vitrine.closedInitially &&
      freshCount >= 2 &&
      oldCount >= 1 &&
      this.coldStorage.pepsExtractedCorrectly &&
      this.coldStorage.pepsRotatedCorrectly
    ) {
      // Cerrar puertas suavemente y colocar Carga 1 en charola (1 pieza inicial junta < 3 cm para practicar separación real)
      this.vitrine.isOpen = false;
      this.vitrine.openDurationS = 0;
      this.vitrine.autoCloseCountdownS = null;
      this.coldStorage.fridgeDoorOpen = false;
      this.coldStorage.freezerDoorOpen = false;

      const freshPieces = carga1.filter((p) => p.origin === 'fresco');
      const oldPiece = carga1.find((p) => p.origin === 'dia_anterior');
      const rot = 1.45; // orientación diagonal vertical fiel a concepto-1.png (4.2 cm gap óptimo con x = -0.125, 0, +0.125)
      if (freshPieces[0]) {
        freshPieces[0].location = 'charola';
        freshPieces[0].trayPosition = { id: freshPieces[0].id, x: -0.125, z: -0.004, rotationY: rot };
      }
      if (freshPieces[1]) {
        // Inicialmente a ~1.5 cm del primero (< 3 cm -> alerta roja hasta arrastrarlo al centro!)
        freshPieces[1].location = 'charola';
        freshPieces[1].trayPosition = { id: freshPieces[1].id, x: -0.032, z: 0.002, rotationY: rot };
      }
      if (oldPiece) {
        oldPiece.location = 'charola';
        oldPiece.trayPosition = { id: oldPiece.id, x: 0.125, z: 0.008, rotationY: rot };
      }

      this.transitionStep('1D_charola_atomizado');
    }
  }

  // =========================================================================
  // ACTO 1 — PASO 1D: CHAROLA (>= 3 CM) Y ATOMIZADO DÍA ANTERIOR
  // =========================================================================

  private getTrayPieces(): CroissantPiece[] {
    return Array.from(this.pieces.values()).filter(
      (p) => p.location === 'charola' && p.trayPosition !== null
    );
  }

  private getTaskPieces(taskId: number): CroissantPiece[] {
    return Array.from(this.pieces.values()).filter(
      (p) => p.taskId === taskId && p.location !== 'merma'
    );
  }

  public placeOnTray(
    pieceId: string,
    placement: { x: number; z: number; rotationY?: number },
    options: { rejectInvalid?: boolean; trayBounds?: TrayBounds } = {}
  ): ActionResult<TraySpacingResult> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');
    }

    const candidate: TrayItemPlacement = {
      id: piece.id,
      x: placement.x,
      z: placement.z,
      rotationY: placement.rotationY ?? piece.trayPosition?.rotationY ?? 1.45,
    };

    const others: TrayItemPlacement[] = this.getTrayPieces()
      .filter((p) => p.id !== piece.id && p.trayPosition !== null)
      .map((p) => ({
        id: p.id,
        x: p.trayPosition!.x,
        z: p.trayPosition!.z,
        rotationY: p.trayPosition!.rotationY ?? 1.45,
      }));

    const spacing = checkTraySpacing([...others, candidate], options.trayBounds);

    if (!spacing.valid && options.rejectInvalid) {
      this.emitFeedback('warning', 'SPACING_TOO_CLOSE', spacing.message);
      this.notifyStateChange();
      return { ok: false, code: 'SPACING_TOO_CLOSE', message: spacing.message, data: spacing };
    }

    piece.location = 'charola';
    piece.trayPosition = candidate;

    if (!spacing.valid) {
      this.emitFeedback('warning', 'SPACING_TOO_CLOSE', spacing.message);
      this.notifyStateChange();
      return { ok: false, code: 'SPACING_TOO_CLOSE', message: spacing.message, data: spacing };
    }

    return this.succeed('TRAY_PLACED_OK', 'Separación >= 3 cm verificada (3 cm ✓).', spacing);
  }

  public sprayPiece(pieceId: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');
    }

    if (piece.hasCompletedThermalCycle || piece.qualityState !== 'crudo') {
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET, 10);
      return this.fail('ATOMIZER_ALREADY_BAKED', POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET, 'warning');
    }

    if (piece.origin !== 'dia_anterior') {
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET, 10);
      return this.fail('ATOMIZER_WRONG_ORIGIN', POE_FEEDBACK_MESSAGES.ATOMIZER_WRONG_TARGET, 'warning');
    }

    piece.atomizerSprays++;
    piece.wetness = clamp(piece.atomizerSprays * 0.45, 0, 1);

    if (piece.atomizerSprays >= 3) {
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.ATOMIZER_EXCESS, 15);
      return this.succeed('ATOMIZER_EXCESS', POE_FEEDBACK_MESSAGES.ATOMIZER_EXCESS, piece, 'warning');
    }

    return this.succeed(
      'ATOMIZER_OK',
      `Atomizado ligero aplicado al pan de ayer (${piece.atomizerSprays}/2 ✓).`,
      piece
    );
  }

  /** Avanza de Paso 1D (Charola lista >= 3 cm + atomizado) al Acto 2 (Hornos) */
  public proceedToAct2Ovens(): ActionResult {
    if (this.step !== '1D_charola_atomizado') {
      return { ok: true, code: 'ALREADY_IN_ACT2', message: 'Ya estás en zona de hornos.' };
    }
    const trayPieces = this.getTrayPieces();
    const spacing = checkTraySpacing(trayPieces.map((p) => p.trayPosition!));
    if (!spacing.valid) {
      return this.fail('SPACING_TOO_CLOSE', `${POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE} — separa las piezas a >= 3 cm antes de hornear.`);
    }

    // Completar Hito 1 (Acto 1: PEPS + vitrina + charola + atomizado)
    const oldPiece = trayPieces.find((p) => p.origin === 'dia_anterior');
    if (oldPiece && oldPiece.atomizerSprays === 0) {
      this.recordTaskError(1, POE_FEEDBACK_MESSAGES.ATOMIZER_MISSING, 20);
    }
    this.completeTask(1);

    // Mover visualmente Carga 1 a la zona de carga frente a hornos
    for (const p of trayPieces) {
      p.location = 'staging_hornos';
    }
    this.transitionStep('2A_conveccion_amb');
    return this.succeed('ACT2_STARTED', 'Charola lista (>= 3 cm ✓). Pasa al Acto 2: Hornos.');
  }

  // =========================================================================
  // ACTO 2 Y ACTO 3 — HORNOS, MICROONDAS TRAMPA, REJILLA, CORTE, RELLENOS Y SONDA
  // =========================================================================

  public getActiveStepPieceIds(): string[] {
    switch (this.step) {
      case '2A_conveccion_amb':
      case '2A_reposo_amb':
        return this.getTaskPieces(2).map((p) => p.id);
      case '2A_conveccion_refrig':
      case '2A_reposo_refrig':
        return this.getTaskPieces(3).map((p) => p.id);
      case '2B_horno_rapido':
        return this.getTaskPieces(4).map((p) => p.id);
      case '2C_tostador':
        return this.getTaskPieces(5).map((p) => p.id);
      case '3A_corte_frio':
      case '3A_hornear_solo_pan':
      case '3A_montar_frio':
        return this.getTaskPieces(6).map((p) => p.id);
      case '3B_preparar_fundente':
      case '3B_hornear_fundente':
      case '3B_sonda_fundente':
        return this.getTaskPieces(7).map((p) => p.id);
      default:
        return [];
    }
  }

  public startBake(
    equipmentConfig: EquipmentConfig,
    explicitPieceIds?: string[]
  ): ActionResult<ActiveOvenSlot> {
    const pieceIds = explicitPieceIds && explicitPieceIds.length > 0 ? explicitPieceIds : this.getActiveStepPieceIds();
    if (pieceIds.length === 0) {
      return this.fail('NO_PIECES', 'No hay croissants listos para hornear en este paso.');
    }

    const pieces = pieceIds
      .map((id) => this.pieces.get(id))
      .filter((p): p is CroissantPiece => Boolean(p));
    if (pieces.length !== pieceIds.length) {
      return this.fail('PIECE_NOT_FOUND', 'Alguna pieza seleccionada no existe.');
    }

    // 1. Bloqueo estricto de Pieza B (> 15 min) antes de cualquier otra comprobación
    for (const piece of pieces) {
      const isOver15 = piece.auditId === 'pieza_b' || piece.shelfLifeMinutes > PHASE_TIMINGS.MAX_SHELF_LIFE_MINUTES;
      if (isOver15) {
        this.audit.doubleReheatAttempted = true;
        this.emitEvent('double_reheat_blocked', {
          pieceId: piece.id,
          equipment: equipmentConfig.equipment,
        });
        return this.fail('DOUBLE_REHEAT_BLOCKED', POE_FEEDBACK_MESSAGES.DOUBLE_REHEAT_BLOCKED);
      }
    }

    // 2. No hornear piezas arruinadas esperando merma (gomosas o puntas quemadas)
    if (pieces.some((p) => p.location === 'esperando_merma' || p.soggy || p.burntTips)) {
      return this.fail('PIECE_NEEDS_WASTE', 'Esta pieza está arruinada; llévala primero al cubo de merma.');
    }

    // 3. Bloqueo de doble recalentamiento para piezas ya horneadas (excepto cocción incompleta < 65 °C)
    for (const piece of pieces) {
      const isIncompleteBake =
        piece.qualityState === 'coccion_incompleta' && !piece.hasCompletedThermalCycle;
      if (piece.hasCompletedThermalCycle && !isIncompleteBake) {
        this.emitEvent('double_reheat_blocked', {
          pieceId: piece.id,
          equipment: equipmentConfig.equipment,
        });
        return this.fail('DOUBLE_REHEAT_BLOCKED', POE_FEEDBACK_MESSAGES.DOUBLE_REHEAT_BLOCKED);
      }
    }

    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    // Si estaba en 1D y arrastra/toca directo hacia hornos, validar spacing primero
    if (this.step === '1D_charola_atomizado') {
      const trayCheck = this.proceedToAct2Ovens();
      if (!trayCheck.ok) return trayCheck as ActionResult<never>;
    }

    // Bloquear rellenos fríos dentro de cualquier horno
    for (const piece of pieces) {
      if (piece.fillingType === 'frio' || piece.coldFillingAdded || piece.coldIngredientsAdded.length > 0) {
        this.recordTaskError(piece.taskId, POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN, 30);
        return this.fail('COLD_FILLING_IN_OVEN', POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN);
      }
      if (piece.taskId === 6 && piece.cutStyle !== 'cortado_longitudinal') {
        this.recordTaskError(6, POE_FEEDBACK_MESSAGES.COLD_FILLING_CUT_REQUIRED, 20);
        return this.fail('COLD_FILLING_CUT_REQUIRED', POE_FEEDBACK_MESSAGES.COLD_FILLING_CUT_REQUIRED);
      }
    }

    const equipment = equipmentConfig.equipment;

    // 2. TRAMPA MICROONDAS CONVENCIONAL (sin modal, inmediato 2.5 s)
    if (equipment === 'microondas') {
      const targetPoeS = equipmentConfig.params?.poeDurationS ?? DUAL_CLOCK_CONFIG.MICROWAVE_POE_S;
      const targetRealS = poeToRealSeconds('microondas', targetPoeS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'microondas',
        pieceIds: [...pieceIds],
        config: { poeDurationS: targetPoeS },
        targetPoeS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.MICROWAVE_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
      };
      for (const p of pieces) {
        p.location = 'horno';
        p.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed('MICROWAVE_STARTED', 'Microondas convencional activado (00:15)...', slot, 'warning');
    }

    // 3. HORNO RÁPIDO / COMBINADO
    if (equipment === 'horno_rapido') {
      for (const p of pieces) {
        if (p.origin === 'refrigerado' || p.origin === 'congelado') {
          this.recordTaskError(p.taskId, POE_FEEDBACK_MESSAGES.RAPID_OVEN_COLD_BLOCKED, 20);
          return this.fail('RAPID_OVEN_COLD_BLOCKED', POE_FEEDBACK_MESSAGES.RAPID_OVEN_COLD_BLOCKED);
        }
      }
      const raw = equipmentConfig.params;
      const params: RapidOvenConfig = raw.presetPanaderia
        ? {
            presetPanaderia: true,
            temperatureC: 180,
            microwavePct: 20,
            hotAirPct: 60,
            poeDurationS: raw.poeDurationS || DUAL_CLOCK_CONFIG.RAPID_OVEN_POE_S,
          }
        : raw;

      const valid =
        params.temperatureC === 180 &&
        params.microwavePct === 20 &&
        params.hotAirPct === 60 &&
        params.poeDurationS >= 35 &&
        params.poeDurationS <= 45;

      if (!valid) {
        for (const p of pieces) {
          this.recordTaskError(p.taskId, POE_FEEDBACK_MESSAGES.RAPID_OVEN_TIP, 20);
        }
      }

      const targetRealS = poeToRealSeconds('horno_rapido', params.poeDurationS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'horno_rapido',
        pieceIds: [...pieceIds],
        config: params,
        targetPoeS: params.poeDurationS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.RAPID_OVEN_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
      };
      for (const p of pieces) {
        p.location = 'horno';
        p.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed('BAKE_STARTED', 'Horno rápido en marcha (40 s POE).', slot, valid ? 'success' : 'warning');
    }

    // 4. TOSTADOR / FREIDORA DE AIRE
    if (equipment === 'tostador') {
      const params = equipmentConfig.params;
      const tempValid = params.temperatureC === 160;
      const timeValid = params.poeDurationS >= 180 && params.poeDurationS <= 240;
      if (!tempValid || !timeValid) {
        for (const p of pieces) {
          this.recordTaskError(p.taskId, POE_FEEDBACK_MESSAGES.TOASTER_TIP, 20);
        }
      }
      const targetRealS = poeToRealSeconds('tostador', params.poeDurationS);
      const slot: ActiveOvenSlot = {
        id: `slot_${this.nextSlotSeq++}`,
        equipment: 'tostador',
        pieceIds: [...pieceIds],
        config: params,
        targetPoeS: params.poeDurationS,
        targetRealS,
        scaleFactor: DUAL_CLOCK_CONFIG.TOASTER_SCALE,
        poeElapsedS: 0,
        realElapsedS: 0,
        min3AlertTriggered: false,
        min3Watched: false,
        completed: false,
      };
      for (const p of pieces) {
        p.location = 'horno';
        p.qualityState = 'en_horno';
      }
      this.ovenSlots.push(slot);
      return this.succeed(
        'BAKE_STARTED',
        'Tostador a 160 °C iniciado. ¡Vigila al Minuto 3!',
        slot,
        tempValid && timeValid ? 'success' : 'warning'
      );
    }

    // 5. HORNO DE CONVECCIÓN
    const params = equipmentConfig.params;
    const placedOnTray = pieces.filter((p) => p.location === 'charola' && p.trayPosition !== null);
    if (placedOnTray.length >= 2) {
      const spacing = checkTraySpacing(placedOnTray.map((p) => p.trayPosition!));
      if (!spacing.valid) {
        for (const p of pieces) {
          this.recordTaskError(p.taskId, spacing.message, 20);
        }
        return this.fail('SPACING_TOO_CLOSE', spacing.message);
      }
    }

    this.validateConvectionParams(pieces, params);

    const targetRealS = poeToRealSeconds('conveccion', params.poeDurationS);
    const slot: ActiveOvenSlot = {
      id: `slot_${this.nextSlotSeq++}`,
      equipment: 'conveccion',
      pieceIds: [...pieceIds],
      config: params,
      targetPoeS: params.poeDurationS,
      targetRealS,
      scaleFactor: DUAL_CLOCK_CONFIG.CONVECTION_SCALE,
      poeElapsedS: 0,
      realElapsedS: 0,
      min3AlertTriggered: false,
      min3Watched: false,
      completed: false,
    };
    for (const p of pieces) {
      p.location = 'horno';
      p.qualityState = 'en_horno';
    }
    this.ovenSlots.push(slot);
    return this.succeed('BAKE_STARTED', 'Horno de convección en marcha.', slot);
  }

  private validateConvectionParams(pieces: CroissantPiece[], params: ConvectionConfig): void {
    for (const piece of pieces) {
      if (params.ventilation !== 'media_baja') {
        this.recordTaskError(piece.taskId, 'Convección requiere ventilación Media-Baja.', 15);
      }
      if (piece.taskId === 7 || piece.fillingType === 'fundente') {
        if (params.temperatureC !== 165) {
          this.recordTaskError(piece.taskId, 'Relleno fundente requiere exactamente 165 °C en convección.', 15);
        }
      } else if (params.temperatureC < 165 || params.temperatureC > 175) {
        this.recordTaskError(piece.taskId, 'Temperatura fuera de rango POE (165–175 °C).', 15);
      }

      if (piece.taskId === 6) {
        if (params.poeDurationS > 180) {
          this.recordTaskError(6, 'Solo pan relleno frío > 3 min reseca el pan abierto (POE 2–3 min).', 20);
        } else if (params.poeDurationS < 120) {
          this.recordTaskError(6, 'Tiempo insuficiente para solo pan (POE 2–3 min).', 15);
        }
      } else if (piece.origin === 'refrigerado') {
        if (params.poeDurationS < 300 || params.poeDurationS > 360) {
          this.recordTaskError(piece.taskId, 'Refrigerado (0–4 °C) requiere 5–6 min en convección.', 20);
        }
      } else if (piece.taskId !== 7 && piece.fillingType !== 'fundente') {
        if (params.poeDurationS < 180 || params.poeDurationS > 240) {
          this.recordTaskError(piece.taskId, 'Temperatura ambiente requiere 3–4 min en convección.', 15);
        }
      }
    }
  }

  public pullPieceEarly(pieceId: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const slotIndex = this.ovenSlots.findIndex((s) => s.pieceIds.includes(pieceId));
    if (slotIndex === -1) {
      return this.fail('PIECE_NOT_IN_OVEN', 'La pieza no está dentro del horno.');
    }
    const slot = this.ovenSlots[slotIndex];
    const piece = this.pieces.get(pieceId);
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');

    piece.cumulativePoeBakeS += slot.poeElapsedS;
    piece.bakeHistory.push({
      equipment: slot.equipment,
      configSummary: JSON.stringify(slot.config),
      poeBakedS: roundTo(slot.poeElapsedS, 2),
      realBakedS: roundTo(slot.realElapsedS, 2),
      completedFullCycle: false,
    });

    slot.pieceIds = slot.pieceIds.filter((id) => id !== pieceId);
    if (slot.pieceIds.length === 0) {
      this.ovenSlots.splice(slotIndex, 1);
    }

    piece.location = 'charola';
    if (piece.taskId === 7 || piece.fillingType === 'fundente') {
      if (piece.cumulativePoeBakeS < 240) {
        piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_UNDERBAKED_TEMP_C;
        piece.qualityState = 'coccion_incompleta';
        piece.hasCompletedThermalCycle = false;
      } else {
        piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C;
        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
      }
      if (this.step === '3B_hornear_fundente') {
        this.transitionStep('3B_sonda_fundente');
      }
    } else {
      piece.qualityState = 'coccion_incompleta';
      piece.hasCompletedThermalCycle = false;
    }

    return this.succeed('PULLED_EARLY', 'Pieza retirada antes de completar el ciclo.', piece, 'warning');
  }

  public watchToaster(slotId?: string): ActionResult {
    const slot = slotId
      ? this.ovenSlots.find((s) => s.id === slotId && s.equipment === 'tostador')
      : this.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);

    if (!slot) {
      return this.fail('NO_TOASTER_ACTIVE', 'No hay tostador activo.');
    }
    if (!slot.min3AlertTriggered && slot.poeElapsedS + EPSILON < DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S) {
      return this.fail('TOO_EARLY_TO_WATCH', 'La vigilancia del tostador ocurre al Minuto 3 (03:00 POE).', 'warning');
    }

    slot.min3Watched = true;
    slot.min3AlertTriggered = false;
    for (const id of slot.pieceIds) {
      const p = this.pieces.get(id);
      if (p) p.toasterWatchedAtMin3 = true;
    }
    return this.succeed('TOASTER_WATCHED', 'Minuto 3 vigilado ✓: puntas protegidas del quemado.');
  }

  private completeOvenSlot(slot: ActiveOvenSlot): void {
    slot.completed = true;
    slot.poeElapsedS = slot.targetPoeS;
    slot.realElapsedS = slot.targetRealS;

    for (const pieceId of slot.pieceIds) {
      const piece = this.pieces.get(pieceId);
      if (!piece) continue;

      piece.cumulativePoeBakeS += slot.targetPoeS;
      piece.bakeHistory.push({
        equipment: slot.equipment,
        configSummary: JSON.stringify(slot.config),
        poeBakedS: slot.targetPoeS,
        realBakedS: slot.targetRealS,
        completedFullCycle: true,
      });

      if (slot.equipment === 'microondas') {
        piece.soggy = true;
        piece.qualityState = 'gomoso';
        piece.location = 'esperando_merma';
        piece.hasCompletedThermalCycle = true;
        this.microwaveViolations++;
        this.forbiddenBadgeRevealed = true;
        this.recordTaskError(piece.taskId, POE_FEEDBACK_MESSAGES.MICROWAVE_FORBIDDEN, 50);
        this.emitEvent('microwave_trap_triggered', { pieceId: piece.id });
        this.emitFeedback('error', 'MICROWAVE_FORBIDDEN', POE_FEEDBACK_MESSAGES.MICROWAVE_FORBIDDEN);
        continue;
      }

      if (slot.equipment === 'tostador') {
        const cfg = slot.config as ToasterConfig;
        if (!slot.min3Watched || cfg.temperatureC > 160) {
          piece.burntTips = true;
          piece.qualityState = 'quemado';
          piece.location = 'esperando_merma';
          piece.hasCompletedThermalCycle = true;
          this.recordTaskError(piece.taskId, 'Puntas quemadas: faltó vigilar al Min 3 a 160 °C.', 25);
          this.emitEvent('toaster_burnt_tips', { pieceId: piece.id });
          this.emitFeedback(
            'error',
            'TOASTER_BURNT_TIPS',
            'Puntas quemadas por no vigilar al Minuto 3. Desecha la pieza en el cubo de merma y repite.'
          );
          continue;
        }
        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
        piece.internalTempC = 68;
        piece.location = 'staging_hornos';
      } else if (slot.equipment === 'horno_rapido') {
        piece.qualityState = 'optimo';
        piece.hasCompletedThermalCycle = true;
        piece.internalTempC = 66;
        piece.location = 'staging_hornos';
      } else if (slot.equipment === 'conveccion') {
        const cfg = slot.config as ConvectionConfig;
        if (piece.origin === 'dia_anterior' && piece.atomizerSprays === 0) {
          piece.dry = true;
          piece.qualityState = 'seco';
          piece.hasCompletedThermalCycle = true;
          piece.location = 'staging_hornos';
          this.recordTaskError(piece.taskId, POE_FEEDBACK_MESSAGES.ATOMIZER_MISSING, 15);
          this.emitFeedback('warning', 'ATOMIZER_MISSING', POE_FEEDBACK_MESSAGES.ATOMIZER_MISSING);
        } else if (piece.taskId === 7 || piece.fillingType === 'fundente') {
          piece.location = 'charola';
          piece.trayPosition = { id: piece.id, x: 0, z: 0, rotationY: 0.15 };
          if (cfg.temperatureC > 175) {
            piece.burntTips = true;
            piece.qualityState = 'quemado';
            piece.hasCompletedThermalCycle = true;
          } else if (piece.cumulativePoeBakeS < 240) {
            piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_UNDERBAKED_TEMP_C;
            piece.qualityState = 'coccion_incompleta';
            piece.hasCompletedThermalCycle = false;
          } else {
            piece.internalTempC = GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C;
            piece.qualityState = 'optimo';
            piece.hasCompletedThermalCycle = true;
          }
        } else if (piece.origin === 'refrigerado' && piece.cumulativePoeBakeS < 300) {
          piece.internalTempC = 48;
          piece.qualityState = 'coccion_incompleta';
          piece.hasCompletedThermalCycle = false;
          piece.location = 'staging_hornos';
          this.emitFeedback(
            'warning',
            'REFRIG_UNDERBAKED',
            'Centro frío: producto refrigerado (0–4 °C) requiere 5–6 min. Completa el horneado en convección.'
          );
        } else if (piece.taskId === 6) {
          piece.hasCompletedThermalCycle = true;
          piece.internalTempC = 65;
          piece.qualityState = 'optimo';
          piece.location = 'tabla_corte';
        } else {
          piece.hasCompletedThermalCycle = true;
          piece.internalTempC = 67;
          piece.qualityState = 'listo_para_reposo';
          piece.location = 'staging_hornos';
        }
      }

      this.emitEvent('bake_completed', {
        pieceId: piece.id,
        equipment: slot.equipment,
        qualityState: piece.qualityState,
      });
    }

    this.ovenSlots = this.ovenSlots.filter((s) => s.id !== slot.id);

    // Transiciones automáticas de cámara tras finalizar cada horneado
    if (this.step === '2A_conveccion_amb') {
      const done = this.getTaskPieces(2).every((p) => p.hasCompletedThermalCycle && !p.soggy);
      if (done) this.transitionStep('2A_reposo_amb');
    } else if (this.step === '2A_conveccion_refrig') {
      const done = this.getTaskPieces(3).every((p) => p.hasCompletedThermalCycle && !p.soggy);
      if (done) this.transitionStep('2A_reposo_refrig');
    } else if (this.step === '3A_hornear_solo_pan') {
      const done = this.getTaskPieces(6).every((p) => p.hasCompletedThermalCycle && !p.soggy);
      if (done) this.transitionStep('3A_montar_frio');
    } else if (this.step === '3B_hornear_fundente') {
      const p7 = this.getTaskPieces(7)[0];
      if (p7 && !p7.soggy) {
        this.transitionStep('3B_sonda_fundente');
      }
    }
  }

  public moveToRestRack(pieceId?: string): ActionResult<ActiveRackSlot[]> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const targetIds = pieceId
      ? [pieceId]
      : this.getActiveStepPieceIds().filter((id) => {
          const p = this.pieces.get(id);
          return p && p.hasCompletedThermalCycle && !p.restedOnRack && p.location !== 'rejilla';
        });

    if (targetIds.length === 0) {
      return this.fail('NO_PIECES_FOR_RACK', 'No hay piezas listas para reposo en rejilla.');
    }

    const created: ActiveRackSlot[] = [];
    for (const id of targetIds) {
      const piece = this.pieces.get(id);
      if (!piece || !piece.hasCompletedThermalCycle) continue;
      if (this.rackSlots.some((r) => r.pieceId === id)) continue;

      piece.location = 'rejilla';
      piece.trayPosition = null;
      const rackSlot: ActiveRackSlot = {
        pieceId: id,
        targetPoeS: DUAL_CLOCK_CONFIG.REST_RACK_POE_S,
        targetRealS: DUAL_CLOCK_CONFIG.REST_RACK_REAL_S,
        poeElapsedS: 0,
        realElapsedS: 0,
        completed: false,
      };
      this.rackSlots.push(rackSlot);
      created.push(rackSlot);
    }

    return this.succeed(
      'RACK_REST_STARTED',
      'Reposo 1 min en rejilla: estabilizando vapor interno y recuperando crocancia.',
      created
    );
  }

  public verifyRapidWarmCenter(pieceId?: string): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const id = pieceId ?? this.getTaskPieces(4)[0]?.id;
    const piece = id ? this.pieces.get(id) : undefined;
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'Pieza no encontrada.');
    if (!piece.hasCompletedThermalCycle || piece.soggy) {
      return this.fail('NOT_BAKED_YET', 'Hornea primero la pieza en el horno rápido.');
    }

    piece.rapidWarmCenterChecked = true;
    // Despacha Comanda 2B automáticamente tras verificar centro tibio
    if (this.step === '2B_horno_rapido') {
      this.serveCurrentStepPieces();
    }
    return this.succeed(
      'RAPID_WARM_VERIFIED',
      'Centro tibio sin ablandar corteza verificado ✓. Pedido urgente despachado.',
      piece
    );
  }

  // =========================================================================
  // ACTO 3 — CORTE CON SIERRA, RELLENOS FRÍOS/FUNDENTES Y SONDA >= 65 °C
  // =========================================================================

  public cutPiece(
    pieceId: string,
    tool: 'cuchillo_sierra' | 'otro' = 'cuchillo_sierra',
    angleDeg = 0
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');

    if (tool !== 'cuchillo_sierra') {
      this.recordTaskError(piece.taskId, 'Usa el cuchillo de sierra para cortar.', 15);
      return this.fail('WRONG_KNIFE', 'Usa el cuchillo de sierra para el corte longitudinal.');
    }

    if (Math.abs(angleDeg) > GEOMETRY_CONSTANTS.CUT_ANGLE_TOLERANCE_DEG) {
      this.recordTaskError(piece.taskId, `Corte fuera de ángulo longitudinal (${angleDeg}° > ±20°).`, 15);
      return this.fail(
        'CUT_ANGLE_OUT_OF_TOLERANCE',
        'El corte debe ser horizontal longitudinal con cuchillo de sierra (tolerancia ±20°).'
      );
    }

    piece.cutStyle = 'cortado_longitudinal';
    piece.cutAngleDeg = angleDeg;

    if (this.step === '3A_corte_frio') {
      piece.location = 'staging_hornos';
      this.transitionStep('3A_hornear_solo_pan');
    }

    return this.succeed(
      'CUT_LONGITUDINAL_OK',
      'Corte longitudinal con cuchillo de sierra ✓ (interior alveolado visible).',
      piece
    );
  }

  /** Desacople directo de ColdBowlHam / ColdBowlCheese / ColdBowlSalad sin modal selector */
  public addColdIngredient(
    pieceId: string,
    ingredient: ColdIngredientItem
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');

    if (!piece.hasCompletedThermalCycle) {
      this.recordTaskError(piece.taskId, POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN, 25);
      return this.fail(
        'COLD_FILLING_BEFORE_BAKE_BLOCKED',
        POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN
      );
    }

    if (!piece.coldIngredientsAdded.includes(ingredient)) {
      piece.coldIngredientsAdded.push(ingredient);
    }

    piece.fillingType = 'frio';
    if (ingredient === 'salad') {
      piece.fillingVariant = 'ensalada';
      piece.coldFillingAdded = true;
      return this.succeed(
        'COLD_FILLING_ADDED',
        'Ensalada fresca (0–4 °C) añadida tras hornear ✓. Llévalo al plato.',
        piece
      );
    }

    const hasHam = piece.coldIngredientsAdded.includes('ham');
    const hasCheese = piece.coldIngredientsAdded.includes('cheese');
    piece.fillingVariant = 'jamon_queso';
    if (hasHam && hasCheese) {
      piece.coldFillingAdded = true;
      return this.succeed(
        'COLD_FILLING_ADDED',
        'Jamón y queso frío (0–4 °C) montados tras hornear ✓. Llévalo al plato.',
        piece
      );
    }

    return this.succeed(
      'COLD_INGREDIENT_PARTIAL',
      ingredient === 'ham'
        ? 'Jamón añadido ✓ — añade ahora Queso (0–4 °C).'
        : 'Queso añadido ✓ — añade ahora Jamón (0–4 °C).',
      piece,
      'info'
    );
  }

  public addFilling(
    pieceId: string,
    filling: Exclude<FillingVariant, 'ninguno'>
  ): ActionResult<CroissantPiece> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const piece = this.pieces.get(pieceId);
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant seleccionado.');

    const isCold = filling === 'jamon_queso' || filling === 'ensalada';
    if (isCold) {
      if (!piece.hasCompletedThermalCycle) {
        this.recordTaskError(piece.taskId, POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN, 25);
        return this.fail(
          'COLD_FILLING_BEFORE_BAKE_BLOCKED',
          POE_FEEDBACK_MESSAGES.COLD_FILLING_IN_OVEN
        );
      }
      piece.fillingType = 'frio';
      piece.fillingVariant = filling;
      piece.coldFillingAdded = true;
      piece.coldIngredientsAdded = filling === 'ensalada' ? ['salad'] : ['ham', 'cheese'];
      return this.succeed(
        'COLD_FILLING_ADDED',
        `Relleno frío (${filling}) montado inmediatamente antes de emplatar ✓.`,
        piece
      );
    }

    // Relleno fundente (queso_gratinar, chocolate o almendra) en pieza entera o abierta
    piece.fillingType = 'fundente';
    piece.fillingVariant = filling;
    if (this.step === '3B_preparar_fundente') {
      piece.location = 'staging_hornos';
      this.transitionStep('3B_hornear_fundente');
    }
    return this.succeed(
      'MELTING_FILLING_ADDED',
      `Relleno fundente (${filling}) listo en pieza ${piece.cutStyle === 'entero' ? 'entera' : 'abierta'} ✓.`,
      piece
    );
  }

  public probePiece(
    pieceId?: string
  ): ActionResult<{ tempC: number; passed: boolean; piece: CroissantPiece }> {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    const id = pieceId ?? this.getTaskPieces(7)[0]?.id;
    const piece = id ? this.pieces.get(id) : undefined;
    if (!piece) return this.fail('PIECE_NOT_FOUND', 'Pieza no encontrada.');

    piece.probeMeasured = true;
    const tempC = piece.internalTempC;
    const passed = tempC >= GEOMETRY_CONSTANTS.PROBE_MIN_TEMP_C;

    this.emitEvent('probe_measured', { pieceId: piece.id, tempC, passed });

    if (!passed) {
      // Caso límite GDD v2 §4.3: cocción incompleta (< 65 °C) vuelve al horno SIN marcar doble recalentamiento
      piece.location = 'staging_hornos';
      if (this.step === '3B_sonda_fundente') {
        this.transitionStep('3B_hornear_fundente');
      }
      this.emitFeedback('warning', 'PROBE_UNDER_65', POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65);
      this.notifyStateChange();
      return {
        ok: false,
        code: 'PROBE_UNDER_65',
        message: POE_FEEDBACK_MESSAGES.MELTING_PROBE_UNDER_65,
        data: { tempC, passed: false, piece },
      };
    }

    return this.succeed(
      'PROBE_OK',
      `Sonda digital: ${tempC.toFixed(1)} °C (>= 65 °C ✓). Listo para emplatar.`,
      { tempC, passed: true, piece }
    );
  }

  /** Despacha las piezas del paso actual y avanza automáticamente al siguiente paso/acto */
  public serveCurrentStepPieces(): ActionResult {
    const guard = this.checkFoodHandlingAllowed();
    if (guard) return guard;

    if (this.step === '2A_reposo_amb') {
      const pieces = this.getTaskPieces(2);
      if (!pieces.every((p) => p.restedOnRack)) {
        this.recordTaskError(2, POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING, 20);
        this.emitFeedback('warning', 'CONVECTION_RACK_MISSING', POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING);
      }
      for (const p of pieces) p.location = 'plato';
      this.completeTask(2);

      // Sacar las 2 piezas refrigeradas de Lote A (0–4 °C) para Carga 2
      const refrigPieces = this.getTaskPieces(3);
      for (const p of refrigPieces) p.location = 'staging_hornos';
      this.transitionStep('2A_conveccion_refrig');
      return this.succeed('SERVED_2A_AMB', 'Carga 1 (Ambiente + Ayer) servida ✓.');
    }

    if (this.step === '2A_reposo_refrig') {
      const pieces = this.getTaskPieces(3);
      if (!pieces.every((p) => p.restedOnRack)) {
        this.recordTaskError(3, POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING, 20);
        this.emitFeedback('warning', 'CONVECTION_RACK_MISSING', POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING);
      }
      for (const p of pieces) p.location = 'plato';
      this.completeTask(3);

      // Spawnear pieza fresca para Pedido 2B (Horno Rápido)
      const p4 = this.createPiece('fresco', 4, null);
      p4.location = 'staging_hornos';
      this.transitionStep('2B_horno_rapido');
      return this.succeed('SERVED_2A_REFRIG', 'Carga 2 (Refrigerado PEPS) servida ✓.');
    }

    if (this.step === '2B_horno_rapido') {
      const pieces = this.getTaskPieces(4);
      const p = pieces[0];
      if (!p || !p.hasCompletedThermalCycle || p.soggy) {
        return this.fail('PIECE_NOT_READY', 'Hornea la pieza en el horno rápido antes de servir.');
      }
      if (!p.rapidWarmCenterChecked) {
        this.recordTaskError(4, 'Faltó verificar centro tibio sin ablandar corteza.', 15);
      }
      p.location = 'plato';
      this.completeTask(4);

      // Spawnear pieza fresca para Pedido 2C (Tostador)
      const p5 = this.createPiece('fresco', 5, null);
      p5.location = 'staging_hornos';
      this.transitionStep('2C_tostador');
      return this.succeed('SERVED_2B', 'Pedido urgente (Horno Rápido) servido ✓.');
    }

    if (this.step === '2C_tostador') {
      const pieces = this.getTaskPieces(5);
      const p = pieces[0];
      if (!p || !p.hasCompletedThermalCycle || p.burntTips || p.soggy) {
        return this.fail('PIECE_NOT_READY', 'Completa el horneado óptimo en el tostador antes de servir.');
      }
      p.location = 'plato';
      this.completeTask(5);

      // Disparar evento obligatorio Interrupción NOM-251 (Acto 2 -> Acto 3)
      this.triggerMandatoryInterruption();
      return this.succeed('SERVED_2C', 'Pedido tostador servido ✓. ¡Atención: Interrupción NOM-251!');
    }

    if (this.step === '3A_montar_frio') {
      const p = this.getTaskPieces(6)[0];
      if (!p || !p.coldFillingAdded) {
        return this.fail(
          'COLD_FILLING_MISSING',
          'Agrega los ingredientes fríos (Jamón + Queso o Ensalada) antes de emplatar.'
        );
      }
      p.location = 'plato';
      this.completeTask(6);

      // Spawnear pieza fresca para Pedido 3B (Relleno fundente)
      const p7 = this.createPiece('fresco', 7, null);
      p7.location = 'tabla_corte';
      this.transitionStep('3B_preparar_fundente');
      return this.succeed('SERVED_3A', 'Croissant de relleno frío emplatado ✓.');
    }

    if (this.step === '3B_sonda_fundente') {
      const p = this.getTaskPieces(7)[0];
      if (!p || !p.probeMeasured || p.internalTempC < GEOMETRY_CONSTANTS.PROBE_MIN_TEMP_C) {
        return this.fail(
          'PROBE_REQUIRED_BEFORE_PLATING',
          'Verifica con la sonda digital que el centro alcance >= 65 °C antes de servir.'
        );
      }
      p.location = 'plato';
      this.completeTask(7);

      // Spawnear Pieza A (4 min) y Pieza B (18 min > 15 min) para Cierre QC & Merma
      this.spawnAuditPieces();
      this.transitionStep('3C_cierre_merma');
      return this.succeed('SERVED_3B', 'Croissant fundente (>= 65 °C ✓) servido. Pasa al Cierre QC y Merma.');
    }

    return this.fail('NOTHING_TO_SERVE', 'No hay comanda lista para emplatar en este paso.', 'info');
  }

  // =========================================================================
  // INTERRUPCIÓN OBLIGATORIA NOM-251
  // =========================================================================

  private triggerMandatoryInterruption(): void {
    this.hygiene.interruptionTriggered = true;
    this.hygiene.interruptionResolved = false;
    this.hygiene.hygieneClean = false;
    this.hygiene.washCompleted = false;
    this.hygiene.washProgress = 0;

    if (this.hygiene.utensilEquipped === 'guantes') {
      this.hygiene.glovesDirtyAfterInterruption = true;
      this.hygiene.glovesDiscarded = false;
    }

    this.transitionStep('2D_interrupcion');
    this.emitEvent('interruption_triggered', { utensil: this.hygiene.utensilEquipped });
    this.emitFeedback(
      'warning',
      'INTERRUPTION_TRIGGERED',
      this.hygiene.utensilEquipped === 'guantes'
        ? 'Interrupción NOM-251: (1) desecha guantes, (2) lavado hasta antebrazos y (3) guantes nuevos.'
        : POE_FEEDBACK_MESSAGES.INTERRUPTION_TRIGGERED
    );
  }

  private resolveInterruption(method: string): void {
    this.hygiene.interruptionResolved = true;
    this.emitEvent('interruption_resolved', { method });

    // Preparar Acto 3 Comanda 3A (Relleno frío) sobre tabla de corte
    const p6 = this.createPiece('fresco', 6, null);
    p6.location = 'tabla_corte';
    this.transitionStep('3A_corte_frio');
  }

  // =========================================================================
  // CIERRE — CALIDAD Y MERMA (> 15 MIN)
  // =========================================================================

  private spawnAuditPieces(): void {
    const piezaA = this.createPiece('fresco', null, null);
    piezaA.isAuditPiece = true;
    piezaA.auditId = 'pieza_a';
    piezaA.shelfLifeMinutes = 4;
    piezaA.location = 'expositor';
    piezaA.qualityState = 'optimo';
    piezaA.hasCompletedThermalCycle = true;
    piezaA.restedOnRack = true;
    piezaA.internalTempC = 64;

    const piezaB = this.createPiece('fresco', null, null);
    piezaB.isAuditPiece = true;
    piezaB.auditId = 'pieza_b';
    piezaB.shelfLifeMinutes = 18;
    piezaB.location = 'expositor';
    piezaB.qualityState = 'caducado';
    piezaB.hasCompletedThermalCycle = true;
    piezaB.internalTempC = 32;
  }

  private getAuditPiece(auditId: 'pieza_a' | 'pieza_b'): CroissantPiece | undefined {
    return Array.from(this.pieces.values()).find((p) => p.auditId === auditId);
  }

  public inspectAuditPiece(auditId: 'pieza_a' | 'pieza_b'): ActionResult<CroissantPiece> {
    if (this.step !== '3C_cierre_merma') {
      return this.fail('NOT_IN_CIERRE', 'La auditoría solo está activa en el cierre.');
    }
    const piece = this.getAuditPiece(auditId);
    if (!piece) return this.fail('AUDIT_PIECE_NOT_FOUND', 'No se encontró la pieza de inspección.');

    piece.inspectedBase = true;
    if (auditId === 'pieza_a') {
      this.audit.piezaAInspected = true;
      return this.succeed(
        'AUDIT_INSPECTED',
        'Pieza A (4 min): dorado brillante, capas crujientes al tacto y base limpia sin quemaduras.',
        piece
      );
    }
    return this.succeed(
      'AUDIT_INSPECTED',
      'Pieza B (18 min > 15 min): perdió calidad óptima. Prohibido recalentar dos veces; llévala a Merma.',
      piece,
      'warning'
    );
  }

  public approveDisplayQuality(auditId: 'pieza_a' | 'pieza_b'): ActionResult<CroissantPiece> {
    if (this.step !== '3C_cierre_merma') {
      return this.fail('NOT_IN_CIERRE', 'La auditoría solo está activa en el cierre.');
    }
    const piece = this.getAuditPiece(auditId);
    if (!piece) return this.fail('AUDIT_PIECE_NOT_FOUND', 'No se encontró la pieza de inspección.');

    if (auditId === 'pieza_b' || piece.shelfLifeMinutes > PHASE_TIMINGS.MAX_SHELF_LIFE_MINUTES) {
      return this.fail(
        'CANNOT_APPROVE_EXPIRED_PIECE',
        'Pieza B supera los 15 min (18 min). Debe desecharse como merma operativa.'
      );
    }

    piece.inspectedBase = true;
    piece.location = 'plato';
    this.audit.piezaAInspected = true;
    this.audit.piezaAApproved = true;
    const res = this.succeed(
      'PIEZA_A_APPROVED',
      'Pieza A aprobada (+100 pts): cumple estándar de entrega dorado y crujiente ✓.',
      piece
    );
    this.checkCierreCompletion();
    return res;
  }

  public placeAuditBInBin(): ActionResult<CroissantPiece> {
    const piece = this.getAuditPiece('pieza_b');
    if (!piece) return this.fail('AUDIT_PIECE_NOT_FOUND', 'Pieza B no encontrada.');
    piece.location = 'esperando_merma';
    this.audit.piezaBInBin = true;
    return this.succeed(
      'PIEZA_B_IN_BIN',
      'Pieza B en cubo de merma. Confirma «Registrar Merma (> 15 min)».',
      piece,
      'info'
    );
  }

  public logOperationalWaste(
    pieceIdOrAuditId: string,
    reason?: WasteReason
  ): ActionResult<WasteLogEntry> {
    const piece =
      this.pieces.get(pieceIdOrAuditId) ??
      Array.from(this.pieces.values()).find((p) => p.auditId === pieceIdOrAuditId);

    if (!piece) {
      return this.fail('PIECE_NOT_FOUND', 'No se encontró el croissant para merma.');
    }

    if (piece.auditId === 'pieza_a') {
      return this.fail(
        'PIEZA_A_IS_OPTIMAL',
        'La Pieza A (4 min) está óptima y debe aprobarse, no desecharse.'
      );
    }

    const effectiveReason: WasteReason =
      reason ??
      (piece.auditId === 'pieza_b'
        ? 'Vida útil > 15 min'
        : piece.soggy
          ? 'Microondas convencional (gomoso)'
          : 'Puntas quemadas (sin vigilar Min 3)');

    piece.location = 'merma';
    const entry: WasteLogEntry = {
      id: `waste_${this.nextWasteSeq++}`,
      pieceId: piece.id,
      taskId: piece.taskId,
      reason: effectiveReason,
      timestampS: roundTo(this.elapsedS, 3),
    };
    this.wasteLog.push(entry);
    this.emitEvent('waste_logged', { ...entry });

    // Si era una pieza arruinada en Acto 2 (microondas o tostador quemado), reponer automáticamente
    if (!piece.isAuditPiece && piece.taskId !== null) {
      const replacement = this.createPiece(piece.origin, piece.taskId, piece.coldLotId);
      replacement.location = 'staging_hornos';
    }

    if (piece.auditId === 'pieza_b') {
      this.audit.piezaBInBin = true;
      this.audit.piezaBWasteLogged = true;
    }

    const res = this.succeed(
      'WASTE_LOGGED',
      `Merma operativa registrada: ${effectiveReason} ✓.`,
      entry
    );
    this.checkCierreCompletion();
    return res;
  }

  private checkCierreCompletion(): void {
    if (
      this.step === '3C_cierre_merma' &&
      this.audit.piezaAApproved &&
      this.audit.piezaBWasteLogged
    ) {
      this.summaryDelayCountdownS = 1.0;
    }
  }

  public finishSummary(): ActionResult<FinalEvaluation> {
    this.summaryDelayCountdownS = null;
    if (this.step !== 'resumen') {
      this.transitionStep('resumen');
      const evaluation = this.evaluateFinalResult();
      this.emitEvent('game_finished', { evaluation });
    }
    return this.succeed('GAME_FINISHED', 'Reporte final generado.', this.evaluateFinalResult());
  }

  // =========================================================================
  // SIMULACIÓN DETERMINISTA (tick)
  // =========================================================================

  public tick(dtSeconds: number): POESnapshot {
    if (!Number.isFinite(dtSeconds) || dtSeconds < 0) {
      throw new Error(`dtSeconds inválido: ${dtSeconds}`);
    }
    if (dtSeconds === 0 || this.step === 'resumen') {
      return this.getSnapshot();
    }

    const maxStep = 0.25;
    let remaining = dtSeconds;
    while (remaining > EPSILON && (this.step as GuidedStepId) !== 'resumen') {
      const step = Math.min(maxStep, remaining);
      remaining = Math.max(0, remaining - step);
      this.stepSimulation(step);
    }

    this.notifyStateChange();
    return this.getSnapshot();
  }

  private stepSimulation(dt: number): void {
    this.elapsedS += dt;
    this.stepElapsedS += dt;

    if (!this.overtimeActive && this.elapsedS > PHASE_TIMINGS.MAX_VALID_DURATION_S) {
      this.overtimeActive = true;
      this.emitFeedback('warning', 'OVERTIME_ACTIVE', POE_FEEDBACK_MESSAGES.OVERTIME_ACTIVE);
    }

    // Monitoreo vitrina abierta: auto-cierre 4 s tras extraer y aviso corriente de aire > 6 s
    if (this.vitrine.isOpen) {
      this.vitrine.openDurationS += dt;
      if (this.vitrine.autoCloseCountdownS !== null) {
        this.vitrine.autoCloseCountdownS -= dt;
        if (this.vitrine.autoCloseCountdownS <= 0) {
          this.vitrine.isOpen = false;
          this.vitrine.openDurationS = 0;
          this.vitrine.autoCloseCountdownS = null;
        }
      }
      if (
        this.vitrine.isOpen &&
        this.vitrine.openDurationS > PHASE_TIMINGS.VITRINE_OPEN_WARNING_S &&
        !this.vitrineWarningIssuedForCurrentOpen
      ) {
        this.vitrineWarningIssuedForCurrentOpen = true;
        this.vitrine.airCurrentWarnings++;
        this.emitEvent('vitrine_air_warning', { openDurationS: roundTo(this.vitrine.openDurationS, 2) });
        this.emitFeedback('warning', 'VITRINE_AIR_WARNING', POE_FEEDBACK_MESSAGES.VITRINE_AIR_WARNING);
      }
    }

    // Avance de hornos con Doble Reloj (tostador ralentiza el tramo final tras Min 3 para ventana 4.8 s reales)
    const completedSlots: ActiveOvenSlot[] = [];
    for (const slot of this.ovenSlots) {
      if (slot.completed) continue;
      slot.realElapsedS += dt;
      if (slot.equipment === 'tostador' && slot.targetPoeS > DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S) {
        const alertReal = DUAL_CLOCK_CONFIG.TOASTER_ALERT_REAL_S;
        const tailReal = Math.max(0.5, slot.targetRealS - alertReal);
        const tailPoe = slot.targetPoeS - DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S;
        if (slot.realElapsedS <= alertReal) {
          slot.poeElapsedS = Math.min(
            DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S,
            slot.realElapsedS * DUAL_CLOCK_CONFIG.TOASTER_SCALE
          );
        } else {
          const tailFrac = Math.min(1, (slot.realElapsedS - alertReal) / tailReal);
          slot.poeElapsedS = Math.min(slot.targetPoeS, DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S + tailFrac * tailPoe);
        }
      } else {
        slot.poeElapsedS = Math.min(slot.targetPoeS, slot.realElapsedS * slot.scaleFactor);
      }

      // Alerta obligatoria al Min 3 en Tostador (12 s reales / 180 s POE, ventana 4.8 s reales)
      if (
        slot.equipment === 'tostador' &&
        !slot.min3AlertTriggered &&
        !slot.min3Watched &&
        slot.targetPoeS > DUAL_CLOCK_CONFIG.TOASTER_ALERT_POE_S &&
        slot.realElapsedS + EPSILON >= DUAL_CLOCK_CONFIG.TOASTER_ALERT_REAL_S
      ) {
        slot.min3AlertTriggered = true;
        this.emitEvent('toaster_min3_alert', { slotId: slot.id, poeElapsedS: roundTo(slot.poeElapsedS, 2) });
        this.emitFeedback('warning', 'TOASTER_MIN3_ALERT', POE_FEEDBACK_MESSAGES.TOASTER_MIN3_BADGE);
      }

      if (slot.realElapsedS + EPSILON >= slot.targetRealS) {
        completedSlots.push(slot);
      }
    }
    for (const slot of completedSlots) {
      this.completeOvenSlot(slot);
    }

    // Avance de rejilla de reposo (1 min POE = 4 s reales)
    const finishedRackIds: string[] = [];
    for (const rack of this.rackSlots) {
      if (rack.completed) continue;
      rack.realElapsedS += dt;
      rack.poeElapsedS = Math.min(rack.targetPoeS, rack.realElapsedS * DUAL_CLOCK_CONFIG.REST_RACK_SCALE);
      const piece = this.pieces.get(rack.pieceId);
      if (piece) piece.restProgressPoeS = rack.poeElapsedS;

      if (rack.realElapsedS + EPSILON >= rack.targetRealS) {
        rack.completed = true;
        if (piece) {
          piece.restedOnRack = true;
          piece.restProgressPoeS = rack.targetPoeS;
          if (piece.qualityState === 'listo_para_reposo') piece.qualityState = 'optimo';
        }
        finishedRackIds.push(rack.pieceId);
        this.emitEvent('rack_rest_completed', { pieceId: rack.pieceId });
      }
    }
    if (finishedRackIds.length > 0) {
      this.rackSlots = this.rackSlots.filter((r) => !finishedRackIds.includes(r.pieceId));
    }

    // Transición suave a resumen tras completar Cierre QC & Merma
    if (this.summaryDelayCountdownS !== null) {
      this.summaryDelayCountdownS -= dt;
      if (this.summaryDelayCountdownS <= 0) {
        this.summaryDelayCountdownS = null;
        this.transitionStep('resumen');
        this.emitEvent('game_finished', { evaluation: this.evaluateFinalResult() });
      }
    }
  }

  // =========================================================================
  // PUNTUACIÓN (0–1000) Y EVALUACIÓN PEDAGÓGICA (GDD v2 §5)
  // =========================================================================

  public computeScoreBreakdown(): ScoreBreakdown {
    // 1. Higiene NOM-251 (200 pts): 100 Acto 1 + 100 re-lavado tras interrupción (-30 por error)
    const act1Pts = this.hygiene.act1HygieneCompleted ? 100 : 0;
    const relavadoPts = this.hygiene.interruptionTriggered
      ? this.hygiene.interruptionResolved
        ? 100
        : 0
      : 0;
    const hygienePenalty =
      (this.hygiene.bareHandAttempts +
        this.hygiene.prematureWashReleases +
        this.hygiene.interruptionViolations) *
      30;
    const nom251 = clamp(act1Pts + relavadoPts - hygienePenalty, 0, 200);

    // 2. Precisión POE (500 pts): H1 PEPS/Charola (100) + H2-5 Hornos (200) + H6-7 Rellenos (200) - 150 microondas
    const tasksSum = this.tasks.reduce((acc, t) => acc + t.scoreAwarded, 0);
    const microwavePenalty = this.microwaveViolations * 150;
    const precisionPoe = clamp(tasksSum - microwavePenalty, 0, 500);

    // 3. Calidad y Merma (200 pts): Pieza A (100) + Pieza B sin doble recalentado en WasteBin (100)
    const piezaAPts = this.audit.piezaAApproved ? 100 : 0;
    const piezaBPts = this.audit.piezaBWasteLogged
      ? this.audit.doubleReheatAttempted
        ? 50
        : 100
      : 0;
    const calidadMerma = clamp(piezaAPts + piezaBPts, 0, 200);

    // 4. Ritmo Operativo (100 pts): 100 pts dentro de <= 6:00 min; 50 pts si excede por fallo repetido
    const allFinished =
      this.tasks.every((t) => t.completed) &&
      this.audit.piezaAApproved &&
      this.audit.piezaBWasteLogged;
    const ritmo = allFinished ? (this.overtimeActive ? 50 : 100) : 0;

    const total = clamp(nom251 + precisionPoe + calidadMerma + ritmo, 0, 1000);
    return { nom251, precisionPoe, calidadMerma, ritmo, total };
  }

  public evaluateFinalResult(): FinalEvaluation {
    const score = this.computeScoreBreakdown();
    const optimalMilestonesCount = this.tasks.filter((t) => t.optimal).length;
    const failedRules: FailedRule[] = [];
    const criticalFailures: string[] = [];

    if (!this.hygiene.act1HygieneCompleted) {
      const msg = 'Protocolo higiénico inicial NOM-251 incompleto.';
      criticalFailures.push(msg);
      failedRules.push({ id: 'nom251_act1', category: 'NOM-251', message: msg, critical: true });
    }
    if (this.hygiene.interruptionTriggered && !this.hygiene.interruptionResolved) {
      const msg = 'Omitió re-lavado clínico hasta antebrazos tras la interrupción.';
      criticalFailures.push(msg);
      failedRules.push({ id: 'nom251_interruption', category: 'NOM-251', message: msg, critical: true });
    }
    if (this.hygiene.bareHandAttempts > 0) {
      failedRules.push({
        id: 'nom251_bare_hands',
        category: 'NOM-251',
        message: `Intentos con mano desnuda bloqueados: ${this.hygiene.bareHandAttempts}.`,
        critical: false,
      });
    }
    if (this.microwaveViolations > 0) {
      const msg = 'Uso prohibido de microondas convencional (destruye el hojaldre).';
      criticalFailures.push(msg);
      failedRules.push({ id: 'equipos_microwave', category: 'Equipos', message: msg, critical: true });
    }
    if (this.audit.doubleReheatAttempted) {
      const msg = 'Intentó recalentar por segunda vez Pieza B (> 15 min).';
      criticalFailures.push(msg);
      failedRules.push({ id: 'merma_double_reheat', category: 'Calidad y Merma', message: msg, critical: true });
    }
    if (!this.audit.piezaBWasteLogged) {
      const msg = 'No registró Pieza B (> 15 min) como merma operativa en WasteBin.';
      criticalFailures.push(msg);
      failedRules.push({ id: 'merma_missing', category: 'Calidad y Merma', message: msg, critical: true });
    }
    if (!this.audit.piezaAApproved) {
      failedRules.push({
        id: 'calidad_pieza_a',
        category: 'Calidad y Merma',
        message: 'No aprobó Pieza A óptima en control de calidad.',
        critical: false,
      });
    }
    if (this.coldStorage.pepsErrors > 0) {
      failedRules.push({
        id: 'peps_errors',
        category: 'PEPS',
        message: `Errores de rotación PEPS: ${this.coldStorage.pepsErrors}.`,
        critical: false,
      });
    }

    for (const task of this.tasks) {
      if (!task.completed) {
        failedRules.push({
          id: `task_${task.id}_incomplete`,
          category: 'Ritmo',
          message: `Hito pendiente: ${task.title}.`,
          critical: false,
        });
      } else if (task.errors.length > 0) {
        failedRules.push({
          id: `task_${task.id}_errors`,
          category: task.id >= 6 ? 'Rellenos' : task.id === 1 ? 'PEPS' : 'Equipos',
          message: `${task.title}: ${task.errors.join(' | ')}`,
          critical: false,
        });
      }
    }

    const nom251Ok =
      this.hygiene.act1HygieneCompleted &&
      (!this.hygiene.interruptionTriggered || this.hygiene.interruptionResolved);
    const wasteOk = this.audit.piezaBWasteLogged && !this.audit.doubleReheatAttempted;

    let stars: 1 | 2 | 3 = 1;
    let tierLabel: FinalEvaluation['tierLabel'] = 'Requiere Refuerzo';

    if (
      criticalFailures.length === 0 &&
      score.total >= 850 &&
      nom251Ok &&
      this.hygiene.bareHandAttempts === 0 &&
      this.microwaveViolations === 0 &&
      optimalMilestonesCount >= 6 &&
      wasteOk
    ) {
      stars = 3;
      tierLabel = 'Maestro de La Barra Dorada';
    } else if (
      criticalFailures.length === 0 &&
      score.total >= 700 &&
      nom251Ok &&
      this.microwaveViolations === 0 &&
      wasteOk
    ) {
      stars = 2;
      tierLabel = 'Operador Certificado';
    }

    return {
      stars,
      tierLabel,
      score,
      optimalMilestonesCount,
      totalMilestonesCount: this.tasks.length,
      microwaveViolations: this.microwaveViolations,
      criticalFailures,
      failedRules,
      passed: stars >= 2,
    };
  }

  public getSnapshot(): POESnapshot {
    const trayPieces = this.getTrayPieces();
    const traySpacing = checkTraySpacing(trayPieces.map((p) => p.trayPosition!));
    const meta = STEP_METADATA[this.step];
    const completedMilestones = this.tasks.filter((t) => t.completed).length;

    return structuredClone({
      act: this.act,
      step: this.step,
      cameraZone: meta.cameraZone as CameraZone,
      elapsedS: roundTo(this.elapsedS, 3),
      stepElapsedS: roundTo(this.stepElapsedS, 3),
      overtimeActive: this.overtimeActive,
      completedMilestones,
      totalMilestones: this.tasks.length,
      requestedMeltingFilling: this.requestedMeltingFilling,
      customerBubble: meta.customerBubble,
      hygiene: this.hygiene,
      vitrine: this.vitrine,
      coldStorage: this.coldStorage,
      pieces: Array.from(this.pieces.values()),
      trayPieceIds: trayPieces.map((p) => p.id),
      traySpacing,
      ovenSlots: this.ovenSlots,
      rackSlots: this.rackSlots,
      tasks: this.tasks,
      wasteLog: this.wasteLog,
      audit: this.audit,
      microwaveViolations: this.microwaveViolations,
      forbiddenBadgeRevealed: this.forbiddenBadgeRevealed,
      score: this.computeScoreBreakdown(),
      evaluation: this.evaluateFinalResult(),
      lastFeedback: this.lastFeedback,
    });
  }
}
