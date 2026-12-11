import { describe, expect, it } from 'vitest';
import {
  POEEngine,
  checkTraySpacing,
  poeToRealSeconds,
  realToPoeSeconds,
} from '../../src/core/poeEngine';
import { POE_FEEDBACK_MESSAGES, STEP_METADATA } from '../../src/core/orders';
import {
  CameraZone,
  DUAL_CLOCK_CONFIG,
  FeedbackMessage,
  GEOMETRY_CONSTANTS,
  PHASE_TIMINGS,
  POEGameEvent,
} from '../../src/types/poe';

// ============================================================================
// Helpers locales para avanzar flujos limpios en pruebas específicas
// ============================================================================

function completeAct1Through1C(
  engine: POEEngine,
  utensil: 'guantes' | 'pinzas' = 'guantes'
): void {
  expect(engine.removeAllJewelry().ok).toBe(true);
  expect(engine.equipAllPPE().ok).toBe(true);
  expect(engine.scrubHands(100).ok).toBe(true);

  if (utensil === 'guantes') {
    expect(engine.equipUtensil('guantes').ok).toBe(true);
    expect(engine.getSnapshot().step).toBe('1B_superficies');
    expect(engine.removeDirtyTray().ok).toBe(true);
    expect(engine.approveCleanSurfaces('ambas').ok).toBe(true);
  } else {
    expect(engine.proceedToSurfacesForTongs().ok).toBe(true);
    expect(engine.getSnapshot().step).toBe('1B_superficies');
    expect(engine.removeDirtyTray().ok).toBe(true);
    expect(engine.approveCleanSurfaces('ambas').ok).toBe(true);
    expect(engine.equipUtensil('pinzas').ok).toBe(true);
  }

  expect(engine.getSnapshot().step).toBe('1C_almacen_peps');
  expect(engine.closeVitrine().ok).toBe(true);
  expect(engine.extractFromVitrine('superior_fresco').ok).toBe(true);
  expect(engine.extractFromVitrine('superior_fresco').ok).toBe(true);
  expect(engine.extractFromVitrine('inferior_ayer').ok).toBe(true);
  expect(engine.extractFromColdStorage('LOTE_A', 2).ok).toBe(true);
  expect(engine.rotateFreezerLotToFridge('LOTE_C1').ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('1D_charola_atomizado');
}

function completeAct1Optimal(
  engine: POEEngine,
  utensil: 'guantes' | 'pinzas' = 'guantes'
): void {
  completeAct1Through1C(engine, utensil);
  const snap = engine.getSnapshot();
  const carga1 = snap.pieces.filter((p) => p.taskId === 2);
  const freshMiddle = carga1.filter((p) => p.origin === 'fresco')[1];
  const oldPiece = carga1.find((p) => p.origin === 'dia_anterior')!;

  expect(
    engine.placeOnTray(freshMiddle.id, { x: 0, z: 0.002, rotationY: 1.45 }).ok
  ).toBe(true);
  expect(engine.sprayPiece(oldPiece.id).ok).toBe(true);
  expect(engine.proceedToAct2Ovens().ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('2A_conveccion_amb');
}

function advanceToStep2B(
  engine: POEEngine,
  utensil: 'guantes' | 'pinzas' = 'guantes'
): void {
  completeAct1Optimal(engine, utensil);

  // Carga 1: Convección 170 °C, media_baja, 3:30 (210s POE / 14s real) + reposo 1 min (4s real)
  expect(
    engine.startBake({
      equipment: 'conveccion',
      params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
    }).ok
  ).toBe(true);
  engine.tick(14);
  expect(engine.getSnapshot().step).toBe('2A_reposo_amb');
  expect(engine.moveToRestRack().ok).toBe(true);
  engine.tick(4);
  expect(engine.serveCurrentStepPieces().ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('2A_conveccion_refrig');

  // Carga 2: Convección 170 °C, media_baja, 5:30 (330s POE / 22s real) + reposo 1 min (4s real)
  expect(
    engine.startBake({
      equipment: 'conveccion',
      params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
    }).ok
  ).toBe(true);
  engine.tick(22);
  expect(engine.getSnapshot().step).toBe('2A_reposo_refrig');
  expect(engine.moveToRestRack().ok).toBe(true);
  engine.tick(4);
  expect(engine.serveCurrentStepPieces().ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('2B_horno_rapido');
}

function advanceToStep2C(
  engine: POEEngine,
  utensil: 'guantes' | 'pinzas' = 'guantes'
): void {
  advanceToStep2B(engine, utensil);
  expect(
    engine.startBake({
      equipment: 'horno_rapido',
      params: {
        presetPanaderia: true,
        temperatureC: 180,
        microwavePct: 20,
        hotAirPct: 60,
        poeDurationS: 40,
      },
    }).ok
  ).toBe(true);
  engine.tick(7);
  expect(engine.verifyRapidWarmCenter().ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('2C_tostador');
}

function advanceToAct3(
  engine: POEEngine,
  utensil: 'guantes' | 'pinzas' = 'guantes'
): void {
  advanceToStep2C(engine, utensil);
  expect(
    engine.startBake({
      equipment: 'tostador',
      params: { temperatureC: 160, poeDurationS: 210 },
    }).ok
  ).toBe(true);
  engine.tick(12);
  expect(engine.watchToaster().ok).toBe(true);
  engine.tick(4.8);
  expect(engine.serveCurrentStepPieces().ok).toBe(true);
  expect(engine.getSnapshot().step).toBe('2D_interrupcion');

  if (utensil === 'guantes') {
    expect(engine.discardUsedGloves().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);
  } else {
    expect(engine.scrubHands(100).ok).toBe(true);
  }
  expect(engine.getSnapshot().step).toBe('3A_corte_frio');
}

// ============================================================================
// 1. DOBLE RELOJ
// ============================================================================

describe('1. Doble reloj (realToPoeSeconds / poeToRealSeconds)', () => {
  it('convierte correctamente los 4 equipos y la rejilla', () => {
    // Convección (escala 15: 1 min POE = 4 s reales)
    expect(realToPoeSeconds('conveccion', 10)).toBe(150); // 2:30
    expect(realToPoeSeconds('conveccion', 14)).toBe(210); // 3:30
    expect(realToPoeSeconds('conveccion', 18)).toBe(270); // 4:30
    expect(realToPoeSeconds('conveccion', 22)).toBe(330); // 5:30
    expect(poeToRealSeconds('conveccion', 150)).toBe(10);
    expect(poeToRealSeconds('conveccion', 210)).toBe(14);
    expect(poeToRealSeconds('conveccion', 270)).toBe(18);
    expect(poeToRealSeconds('conveccion', 330)).toBe(22);

    // Rejilla (escala 15: 1:00 POE = 4 s reales)
    expect(realToPoeSeconds('rejilla', 4)).toBe(60);
    expect(poeToRealSeconds('rejilla', 60)).toBe(4);

    // Horno rápido (40 s POE = 7 s reales)
    expect(realToPoeSeconds('horno_rapido', 7)).toBeCloseTo(40, 6);
    expect(poeToRealSeconds('horno_rapido', 40)).toBeCloseTo(7, 6);

    // Tostador (alerta Min 3 = 180s POE / 12s real; ciclo 210s POE -> 16.8s real)
    expect(realToPoeSeconds('tostador', 12)).toBe(180);
    expect(poeToRealSeconds('tostador', 180)).toBe(12);
    expect(poeToRealSeconds('tostador', DUAL_CLOCK_CONFIG.TOASTER_POE_S)).toBe(
      DUAL_CLOCK_CONFIG.TOASTER_REAL_S
    );

    // Microondas (escala 6: 15 s POE = 2.5 s reales)
    expect(realToPoeSeconds('microondas', 2.5)).toBe(15);
    expect(poeToRealSeconds('microondas', 15)).toBe(2.5);
  });

  it('devuelve 0 para duraciones menores o iguales a 0', () => {
    const equipments = [
      'conveccion',
      'horno_rapido',
      'tostador',
      'microondas',
      'rejilla',
    ] as const;
    for (const eq of equipments) {
      expect(realToPoeSeconds(eq, 0)).toBe(0);
      expect(realToPoeSeconds(eq, -5)).toBe(0);
      expect(poeToRealSeconds(eq, 0)).toBe(0);
      expect(poeToRealSeconds(eq, -10)).toBe(0);
    }
  });
});

// ============================================================================
// 2. GEOMETRÍA EN CHAROLA (checkTraySpacing)
// ============================================================================

describe('2. checkTraySpacing en charola 0.40 x 0.30 m', () => {
  it('valida gap >= 3 cm (válido) y rechaza gap < 3 cm (inválido)', () => {
    // 2 croissants alineados con rot=0 (largo 0.15 -> halfX = 0.075)
    const validRes = checkTraySpacing([
      { id: 'a', x: -0.095, z: 0, rotationY: 0 },
      { id: 'b', x: 0.095, z: 0, rotationY: 0 },
    ]);
    // Distancia centros = 0.19; suma halfX = 0.15 => gap = 0.04 m (4 cm >= 3 cm)
    expect(validRes.valid).toBe(true);
    expect(validRes.minGapM).toBeCloseTo(0.04, 5);
    expect(validRes.message).toBe(POE_FEEDBACK_MESSAGES.SPACING_OK);

    const exact3cm = checkTraySpacing([
      { id: 'a', x: -0.09, z: 0, rotationY: 0 },
      { id: 'b', x: 0.09, z: 0, rotationY: 0 },
    ]);
    expect(exact3cm.valid).toBe(true);
    expect(exact3cm.minGapM).toBeCloseTo(0.03, 5);

    const invalidRes = checkTraySpacing([
      { id: 'a', x: -0.085, z: 0, rotationY: 0 },
      { id: 'b', x: 0.085, z: 0, rotationY: 0 },
    ]);
    // Gap = 0.17 - 0.15 = 0.02 m (2 cm < 3 cm)
    expect(invalidRes.valid).toBe(false);
    expect(invalidRes.minGapM).toBeCloseTo(0.02, 5);
    expect(invalidRes.pairs[0].valid).toBe(false);
    expect(invalidRes.message).toContain(POE_FEEDBACK_MESSAGES.SPACING_TOO_CLOSE);
  });

  it('detecta violación de margen de borde < 1 cm y pieza fuera de charola', () => {
    // Borde derecho charola en x = +0.20; con rot=0 halfX=0.075 => x=0.12 deja 0.005 m (< 0.01 m)
    const nearEdge = checkTraySpacing([{ id: 'edge', x: 0.12, z: 0, rotationY: 0 }]);
    expect(nearEdge.valid).toBe(false);
    expect(nearEdge.minEdgeClearanceM).toBeCloseTo(0.005, 5);
    expect(nearEdge.edgeViolations).toContain('edge');
    expect(nearEdge.violations[0]).toContain('demasiado cerca del borde');

    const outside = checkTraySpacing([{ id: 'out', x: 0.15, z: 0, rotationY: 0 }]);
    expect(outside.valid).toBe(false);
    expect(outside.minEdgeClearanceM).toBeLessThan(0);
    expect(outside.edgeViolations).toContain('out');
    expect(outside.violations[0]).toContain('fuera de la charola');
  });

  it('valida 3 croissants en rotación 1.45 rad sobre charola 0.40 x 0.30 m', () => {
    const rot = 1.45;
    // Configuración inicial con pieza central demasiado cerca del primer croissant
    const initialTight = checkTraySpacing([
      { id: 'c1', x: -0.125, z: -0.004, rotationY: rot },
      { id: 'c2', x: -0.032, z: 0.002, rotationY: rot },
      { id: 'c3', x: 0.125, z: 0.008, rotationY: rot },
    ]);
    expect(initialTight.valid).toBe(false);
    expect(initialTight.minGapM).toBeLessThan(GEOMETRY_CONSTANTS.MIN_TRAY_SPACING_M);

    // Configuración separada óptima (x = -0.125, 0, +0.125)
    const optimal = checkTraySpacing([
      { id: 'c1', x: -0.125, z: -0.004, rotationY: rot },
      { id: 'c2', x: 0, z: 0.002, rotationY: rot },
      { id: 'c3', x: 0.125, z: 0.008, rotationY: rot },
    ]);
    expect(optimal.valid).toBe(true);
    expect(optimal.minGapM).toBeGreaterThanOrEqual(GEOMETRY_CONSTANTS.MIN_TRAY_SPACING_M);
    expect(optimal.minEdgeClearanceM).toBeGreaterThanOrEqual(
      GEOMETRY_CONSTANTS.DEFAULT_TRAY_EDGE_MARGIN_M
    );
    expect(optimal.edgeViolations).toHaveLength(0);
    expect(optimal.message).toBe(POE_FEEDBACK_MESSAGES.SPACING_OK);
  });

  it('muestra "2.9 cm" (sin "3.0 cm" ni "⚠") con gap de 0.0298 m y oculta IDs internos en violaciones de borde/fuera de charola', () => {
    // 2 piezas con rot=0 (halfX=0.075) separadas 0.1798 m entre centros -> gap = 0.0298 m
    const gapRes = checkTraySpacing([
      { id: 'croissant_1', x: -0.0899, z: 0, rotationY: 0 },
      { id: 'croissant_2', x: 0.0899, z: 0, rotationY: 0 },
    ]);
    expect(gapRes.valid).toBe(false);
    expect(gapRes.minGapM).toBeCloseTo(0.0298, 5);
    expect(gapRes.message).toContain('2.9 cm');
    expect(gapRes.message).not.toContain('3.0 cm');
    expect(gapRes.message).not.toContain('⚠');

    // Borde cercano y fuera de charola sin exponer croissant_ o item_
    const edgeWithCroissantId = checkTraySpacing([
      { id: 'croissant_3', x: 0.12, z: 0, rotationY: 0 },
    ]);
    expect(edgeWithCroissantId.valid).toBe(false);
    expect(edgeWithCroissantId.message).not.toContain('croissant_');
    expect(edgeWithCroissantId.message).not.toContain('item_');
    expect(edgeWithCroissantId.violations.join(' ')).not.toContain('croissant_');
    expect(edgeWithCroissantId.violations.join(' ')).not.toContain('item_');

    const outsideWithDefaultId = checkTraySpacing([{ x: 0.15, z: 0, rotationY: 0 }]);
    expect(outsideWithDefaultId.valid).toBe(false);
    expect(outsideWithDefaultId.message).not.toContain('croissant_');
    expect(outsideWithDefaultId.message).not.toContain('item_');
    expect(outsideWithDefaultId.violations.join(' ')).not.toContain('croissant_');
    expect(outsideWithDefaultId.violations.join(' ')).not.toContain('item_');
  });
});

// ============================================================================
// 3. ACTO 1: HIGIENE, SUPERFICIES, VITRINA, PEPS Y CHAROLA/ATOMIZADOR
// ============================================================================

describe('3. Acto 1 — NOM-251, Vitrina, PEPS, Charola y Atomizador', () => {
  it('HygieneLocker: 2 botones (removeAllJewelry + equipAllPPE), bloqueo al soltar lavado < 100 % y manos desnudas', () => {
    const events: POEGameEvent[] = [];
    const engine = new POEEngine({ onEvent: (e) => events.push(e) });

    // Intento de tocar alimento con manos desnudas
    const bareRes = engine.attemptBareHandTouch();
    expect(bareRes.ok).toBe(false);
    expect(bareRes.code).toBe('BARE_HANDS_BLOCKED');
    expect(engine.getSnapshot().hygiene.bareHandAttempts).toBe(1);
    expect(events.some((e) => e.type === 'bare_hand_blocked')).toBe(true);

    // 2 botones de HygieneLocker
    expect(engine.removeAllJewelry().ok).toBe(true);
    expect(engine.isJewelryAllRemoved()).toBe(true);
    expect(engine.equipAllPPE().ok).toBe(true);
    expect(engine.isPPEAllComplete()).toBe(true);

    // Soltar lavado < 50% reinicia a 0%
    expect(engine.scrubHands(30).ok).toBe(true);
    const rel1 = engine.releaseWash();
    expect(rel1.ok).toBe(false);
    expect(rel1.code).toBe('WASH_INCOMPLETE');
    expect(engine.getSnapshot().hygiene.washProgress).toBe(0);
    expect(engine.getSnapshot().hygiene.prematureWashReleases).toBe(1);

    // Soltar lavado en tramo antebrazos (>= 50% y < 100%) reinicia antebrazos a 50%
    expect(engine.scrubHands(75).ok).toBe(true);
    const rel2 = engine.releaseWash();
    expect(rel2.ok).toBe(false);
    expect(rel2.code).toBe('WASH_INCOMPLETE');
    expect(engine.getSnapshot().hygiene.washProgress).toBe(50);
    expect(engine.getSnapshot().hygiene.prematureWashReleases).toBe(2);

    // Completar lavado al 100%
    const scrubDone = engine.scrubHands(50);
    expect(scrubDone.ok).toBe(true);
    expect(scrubDone.code).toBe('WASH_COMPLETE');
    expect(engine.getSnapshot().hygiene.washCompleted).toBe(true);
    expect(engine.getSnapshot().hygiene.hygieneClean).toBe(true);
  });

  it('soporta ruta con guantes y ruta con pinzas (proceedToSurfacesForTongs + 1B_superficies)', () => {
    // Ruta 1: guantes en 1A -> 1B -> 1C
    const engineGloves = new POEEngine();
    expect(engineGloves.removeAllJewelry().ok).toBe(true);
    expect(engineGloves.equipAllPPE().ok).toBe(true);
    expect(engineGloves.scrubHands(100).ok).toBe(true);
    expect(engineGloves.equipUtensil('guantes').ok).toBe(true);
    expect(engineGloves.getSnapshot().step).toBe('1B_superficies');
    expect(engineGloves.removeDirtyTray().ok).toBe(true);
    expect(engineGloves.approveCleanSurfaces('ambas').ok).toBe(true);
    expect(engineGloves.getSnapshot().step).toBe('1C_almacen_peps');
    expect(engineGloves.getSnapshot().hygiene.utensilEquipped).toBe('guantes');
    expect(engineGloves.getSnapshot().hygiene.act1HygieneCompleted).toBe(true);

    // Ruta 2: pinzas via proceedToSurfacesForTongs -> 1B_superficies -> 1C
    const engineTongs = new POEEngine();
    // Bloquea proceedToSurfacesForTongs si higiene está incompleta
    expect(engineTongs.proceedToSurfacesForTongs().ok).toBe(false);
    expect(engineTongs.removeAllJewelry().ok).toBe(true);
    expect(engineTongs.equipAllPPE().ok).toBe(true);
    expect(engineTongs.scrubHands(100).ok).toBe(true);
    expect(engineTongs.proceedToSurfacesForTongs().ok).toBe(true);
    expect(engineTongs.getSnapshot().step).toBe('1B_superficies');
    expect(engineTongs.removeDirtyTray().ok).toBe(true);
    expect(engineTongs.approveCleanSurfaces('charola').ok).toBe(true);
    expect(engineTongs.approveCleanSurfaces('rejilla').ok).toBe(true);
    expect(engineTongs.getSnapshot().step).toBe('1B_superficies'); // aún falta equipar pinzas
    expect(engineTongs.equipUtensil('pinzas').ok).toBe(true);
    expect(engineTongs.getSnapshot().step).toBe('1C_almacen_peps');
    expect(engineTongs.getSnapshot().hygiene.utensilEquipped).toBe('pinzas');
    expect(engineTongs.getSnapshot().hygiene.act1HygieneCompleted).toBe(true);
  });

  it('Vitrina: abierta > 6 s emite vitrine_air_warning, cierra automático 4 s tras extraer y desagrupa fresco vs día anterior', () => {
    const events: POEGameEvent[] = [];
    const engine = new POEEngine({ onEvent: (e) => events.push(e) });

    expect(engine.removeAllJewelry().ok).toBe(true);
    expect(engine.equipAllPPE().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);
    expect(engine.removeDirtyTray().ok).toBe(true);
    expect(engine.approveCleanSurfaces('ambas').ok).toBe(true);
    expect(engine.getSnapshot().step).toBe('1C_almacen_peps');

    // Simular vitrina abierta > 6 s
    engine.openVitrine();
    engine.tick(6.5);
    expect(engine.getSnapshot().vitrine.airCurrentWarnings).toBe(1);
    expect(events.some((e) => e.type === 'vitrine_air_warning')).toBe(true);

    // Cerrar vitrina
    expect(engine.closeVitrine().ok).toBe(true);
    expect(engine.getSnapshot().vitrine.isOpen).toBe(false);
    expect(engine.getSnapshot().vitrine.closedInitially).toBe(true);

    // Extraer de balda superior (fresco) y verificar auto-cierre a los 4 s
    const pFresh1 = engine.extractFromVitrine('superior_fresco');
    expect(pFresh1.ok).toBe(true);
    expect(pFresh1.data?.origin).toBe('fresco');
    expect(engine.getSnapshot().vitrine.isOpen).toBe(true);
    expect(engine.getSnapshot().vitrine.autoCloseCountdownS).toBe(
      PHASE_TIMINGS.VITRINE_AUTO_CLOSE_S
    );

    engine.tick(4);
    expect(engine.getSnapshot().vitrine.isOpen).toBe(false);
    expect(engine.getSnapshot().vitrine.autoCloseCountdownS).toBeNull();

    // Extraer segunda pieza fresca y bloquear tercera
    expect(engine.extractFromVitrine('superior_fresco').ok).toBe(true);
    const pFreshExtra = engine.extractFromVitrine('superior_fresco');
    expect(pFreshExtra.ok).toBe(false);
    expect(pFreshExtra.code).toBe('FRESH_ALREADY_READY');

    // Extraer de balda inferior (día anterior) y bloquear segunda
    const pOld = engine.extractFromVitrine('inferior_ayer');
    expect(pOld.ok).toBe(true);
    expect(pOld.data?.origin).toBe('dia_anterior');
    const pOldExtra = engine.extractFromVitrine('inferior_ayer');
    expect(pOldExtra.ok).toBe(false);
    expect(pOldExtra.code).toBe('OLD_ALREADY_READY');
  });

  it('PEPS frío: bloquea LOTE_B, permite LOTE_A, bloquea LOTE_C2, rota LOTE_C1 a 0–4 °C y bloquea horneado directo desde -18 °C', () => {
    const engine = new POEEngine();
    expect(engine.removeAllJewelry().ok).toBe(true);
    expect(engine.equipAllPPE().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);
    expect(engine.removeDirtyTray().ok).toBe(true);
    expect(engine.approveCleanSurfaces('ambas').ok).toBe(true);

    // Bloqueo de horneado directo desde -18 °C
    const directFreezer = engine.extractFromColdStorage('LOTE_C1', 2);
    expect(directFreezer.ok).toBe(false);
    expect(directFreezer.code).toBe('FREEZER_DIRECT_BAKE_BLOCKED');

    // Bloqueo PEPS en refrigeración: LOTE_B antes de LOTE_A
    const wrongFridge = engine.extractFromColdStorage('LOTE_B', 2);
    expect(wrongFridge.ok).toBe(false);
    expect(wrongFridge.code).toBe('PEPS_WRONG_LOT_BLOCKED');

    // Extracción PEPS válida: LOTE_A (07:00)
    const okFridge = engine.extractFromColdStorage('LOTE_A', 2);
    expect(okFridge.ok).toBe(true);
    expect(okFridge.code).toBe('EXTRACTED_COLD_PEPS_OK');
    expect(okFridge.data).toHaveLength(2);
    expect(okFridge.data![0].origin).toBe('refrigerado');
    expect(okFridge.data![0].coldLotId).toBe('LOTE_A');
    expect(engine.getSnapshot().coldStorage.pepsExtractedCorrectly).toBe(true);

    // Bloqueo PEPS en congelación: LOTE_C2 antes de LOTE_C1
    const wrongFreezer = engine.rotateFreezerLotToFridge('LOTE_C2');
    expect(wrongFreezer.ok).toBe(false);
    expect(wrongFreezer.code).toBe('PEPS_FREEZER_WRONG_LOT');

    // Rotación válida: LOTE_C1 de -18 °C a 0–4 °C
    const okRotate = engine.rotateFreezerLotToFridge('LOTE_C1');
    expect(okRotate.ok).toBe(true);
    expect(okRotate.code).toBe('ROTATED_PEPS_OK');
    expect(okRotate.data?.zone).toBe('refrigeracion_0_4');
    expect(okRotate.data?.temperatureC).toBe(2);
    expect(engine.getSnapshot().coldStorage.pepsRotatedCorrectly).toBe(true);
    expect(engine.getSnapshot().coldStorage.pepsErrors).toBe(3);
  });

  it('Paso 1D: pieza inicial < 3 cm corregida con placeOnTray, atomizado 1–2 toques en dia_anterior, exceso >= 3 y rechazo en fresco', () => {
    const engine = new POEEngine();
    completeAct1Through1C(engine);

    const snap1D = engine.getSnapshot();
    expect(snap1D.step).toBe('1D_charola_atomizado');
    expect(snap1D.traySpacing.valid).toBe(false);

    // No permite pasar a Acto 2 mientras gap < 3 cm
    const blockedAct2 = engine.proceedToAct2Ovens();
    expect(blockedAct2.ok).toBe(false);
    expect(blockedAct2.code).toBe('SPACING_TOO_CLOSE');

    const carga1 = snap1D.pieces.filter((p) => p.taskId === 2);
    const freshPieces = carga1.filter((p) => p.origin === 'fresco');
    const oldPiece = carga1.find((p) => p.origin === 'dia_anterior')!;

    // Corregir separación con placeOnTray
    const placed = engine.placeOnTray(freshPieces[1].id, {
      x: 0,
      z: 0.002,
      rotationY: 1.45,
    });
    expect(placed.ok).toBe(true);
    expect(placed.data?.valid).toBe(true);
    expect(engine.getSnapshot().traySpacing.valid).toBe(true);

    // Rechazo al atomizar pan fresco
    const sprayFresh = engine.sprayPiece(freshPieces[0].id);
    expect(sprayFresh.ok).toBe(false);
    expect(sprayFresh.code).toBe('ATOMIZER_WRONG_ORIGIN');

    // Atomizado 1 y 2 toques en dia_anterior (válido)
    const spray1 = engine.sprayPiece(oldPiece.id);
    expect(spray1.ok).toBe(true);
    expect(spray1.code).toBe('ATOMIZER_OK');
    expect(spray1.data?.atomizerSprays).toBe(1);

    const spray2 = engine.sprayPiece(oldPiece.id);
    expect(spray2.ok).toBe(true);
    expect(spray2.code).toBe('ATOMIZER_OK');
    expect(spray2.data?.atomizerSprays).toBe(2);

    // Exceso >= 3 toques
    const spray3 = engine.sprayPiece(oldPiece.id);
    expect(spray3.ok).toBe(true);
    expect(spray3.code).toBe('ATOMIZER_EXCESS');
    expect(spray3.data?.atomizerSprays).toBe(3);

    // Avanza a Acto 2
    expect(engine.proceedToAct2Ovens().ok).toBe(true);
    expect(engine.getSnapshot().step).toBe('2A_conveccion_amb');
  });
});

// ============================================================================
// 4. ACTO 2: CONVECCIÓN, MICROONDAS TRAMPA, HORNO RÁPIDO, TOSTADOR E INTERRUPCIÓN
// ============================================================================

describe('4. Acto 2 — Hornos, Microondas Trampa, Tostador e Interrupción NOM-251', () => {
  it('Convección Carga 1 (170 °C, media_baja, 3:30) + reposo 1 min; emite aviso si sirve sin reposo', () => {
    // Subcaso A: sirve sin reposo -> warning CONVECTION_RACK_MISSING y penalización
    const engineNoRest = new POEEngine();
    completeAct1Optimal(engineNoRest);

    expect(
      engineNoRest.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engineNoRest.tick(14);
    expect(engineNoRest.getSnapshot().step).toBe('2A_reposo_amb');

    const serveNoRest = engineNoRest.serveCurrentStepPieces();
    expect(serveNoRest.ok).toBe(true);
    const task2NoRest = engineNoRest.getSnapshot().tasks.find((t) => t.id === 2)!;
    expect(task2NoRest.errors).toContain(POE_FEEDBACK_MESSAGES.CONVECTION_RACK_MISSING);
    expect(task2NoRest.penaltyPoints).toBe(20);
    expect(task2NoRest.optimal).toBe(false);

    // Subcaso B: reposo completo de 1 min (4 s reales) en rejilla -> óptimo
    const engineRest = new POEEngine();
    completeAct1Optimal(engineRest);
    expect(
      engineRest.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engineRest.tick(14);
    expect(engineRest.moveToRestRack().ok).toBe(true);
    engineRest.tick(4);
    expect(engineRest.serveCurrentStepPieces().ok).toBe(true);
    const task2Ok = engineRest.getSnapshot().tasks.find((t) => t.id === 2)!;
    expect(task2Ok.optimal).toBe(true);
    expect(task2Ok.scoreAwarded).toBe(50);
  });

  it('Convección Carga 2 refrigerado: bloquea en horno rápido, cocción incompleta con 3:30, óptimo con 5:30', () => {
    const engine = new POEEngine();
    completeAct1Optimal(engine);

    // Completar Carga 1
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engine.tick(14);
    expect(engine.moveToRestRack().ok).toBe(true);
    engine.tick(4);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);
    expect(engine.getSnapshot().step).toBe('2A_conveccion_refrig');

    // Bloqueo de pieza refrigerada en horno rápido
    const blockedRapid = engine.startBake({
      equipment: 'horno_rapido',
      params: {
        presetPanaderia: true,
        temperatureC: 180,
        microwavePct: 20,
        hotAirPct: 60,
        poeDurationS: 40,
      },
    });
    expect(blockedRapid.ok).toBe(false);
    expect(blockedRapid.code).toBe('RAPID_OVEN_COLD_BLOCKED');

    // Hornear refrigerado 3:30 (210 s < 300 s) -> cocción incompleta
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engine.tick(14);

    const snapUnder = engine.getSnapshot();
    expect(snapUnder.step).toBe('2A_conveccion_refrig');
    const refrigPieces = snapUnder.pieces.filter((p) => p.taskId === 3);
    expect(refrigPieces.every((p) => p.qualityState === 'coccion_incompleta')).toBe(true);
    expect(refrigPieces.every((p) => !p.hasCompletedThermalCycle)).toBe(true);
    expect(refrigPieces.every((p) => p.internalTempC === 48)).toBe(true);

    // Completar horneado refrigerado con otro ciclo (en una instancia limpia para verificar 5:30 óptimo)
    const engineOpt = new POEEngine();
    completeAct1Optimal(engineOpt);
    expect(
      engineOpt.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engineOpt.tick(14);
    expect(engineOpt.moveToRestRack().ok).toBe(true);
    engineOpt.tick(4);
    expect(engineOpt.serveCurrentStepPieces().ok).toBe(true);

    expect(
      engineOpt.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
      }).ok
    ).toBe(true);
    engineOpt.tick(22);
    expect(engineOpt.getSnapshot().step).toBe('2A_reposo_refrig');
    expect(engineOpt.moveToRestRack().ok).toBe(true);
    engineOpt.tick(4);
    expect(engineOpt.serveCurrentStepPieces().ok).toBe(true);
    expect(engineOpt.getSnapshot().tasks.find((t) => t.id === 3)!.optimal).toBe(true);
  });

  it('Trampa microondas: revela insignia tras 2.5 s, deja pieza soggy, descuenta 150 pts, obliga merma, repone pieza y baja a 1 estrella', () => {
    const events: POEGameEvent[] = [];
    const engine = new POEEngine({ onEvent: (e) => events.push(e) });
    advanceToStep2B(engine);

    // Antes de usar microondas: insignia oculta y 200 pts acumulados en precisionPoe (H1=100 + H2=50 + H3=50)
    expect(engine.getSnapshot().forbiddenBadgeRevealed).toBe(false);
    expect(engine.getSnapshot().score.precisionPoe).toBe(200);

    const mwStart = engine.startBake({ equipment: 'microondas' });
    expect(mwStart.ok).toBe(true);
    expect(mwStart.code).toBe('MICROWAVE_STARTED');

    // Ciclo de 2.5 s reales (15 s POE)
    engine.tick(2.5);

    const afterMw = engine.getSnapshot();
    expect(afterMw.forbiddenBadgeRevealed).toBe(true);
    expect(afterMw.microwaveViolations).toBe(1);
    expect(events.some((e) => e.type === 'microwave_trap_triggered')).toBe(true);

    const soggyPiece = afterMw.pieces.find((p) => p.taskId === 4)!;
    expect(soggyPiece.soggy).toBe(true);
    expect(soggyPiece.qualityState).toBe('gomoso');
    expect(soggyPiece.location).toBe('esperando_merma');

    // Descuenta 150 pts por trampa microondas (200 - 150 = 50 pts en precisionPoe)
    expect(afterMw.score.precisionPoe).toBe(50);

    // Obliga a registrar merma antes de poder hornear de nuevo, verificar o servir
    const blockedServe = engine.serveCurrentStepPieces();
    expect(blockedServe.ok).toBe(false);
    expect(blockedServe.code).toBe('PIECE_NOT_READY');
    expect(engine.verifyRapidWarmCenter(soggyPiece.id).ok).toBe(false);
    const blockedRebake = engine.startBake({
      equipment: 'horno_rapido',
      params: {
        presetPanaderia: true,
        temperatureC: 180,
        microwavePct: 20,
        hotAirPct: 60,
        poeDurationS: 40,
      },
    });
    expect(blockedRebake.ok).toBe(false);
    expect(blockedRebake.code).toBe('PIECE_NEEDS_WASTE');

    // Registrar merma operativa repone una nueva pieza fresca para la comanda 4
    const wasteRes = engine.logOperationalWaste(soggyPiece.id);
    expect(wasteRes.ok).toBe(true);
    expect(wasteRes.data?.reason).toBe('Microondas convencional (gomoso)');

    const afterWaste = engine.getSnapshot();
    const activePiece4 = afterWaste.pieces.find(
      (p) => p.taskId === 4 && p.location !== 'merma'
    )!;
    expect(activePiece4).toBeDefined();
    expect(activePiece4.origin).toBe('fresco');
    expect(activePiece4.soggy).toBe(false);
    expect(activePiece4.location).toBe('staging_hornos');

    // Terminar el resto de la partida perfectamente: las estrellas siguen en 1 ('Requiere Refuerzo')
    expect(
      engine.startBake({
        equipment: 'horno_rapido',
        params: {
          presetPanaderia: true,
          temperatureC: 180,
          microwavePct: 20,
          hotAirPct: 60,
          poeDurationS: 40,
        },
      }).ok
    ).toBe(true);
    engine.tick(7);
    expect(engine.verifyRapidWarmCenter(activePiece4.id).ok).toBe(true);

    expect(
      engine.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engine.tick(12);
    expect(engine.watchToaster().ok).toBe(true);
    engine.tick(4.8);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    // Interrupción NOM-251
    expect(engine.discardUsedGloves().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);

    // Acto 3
    const p6 = engine.getSnapshot().pieces.find((p) => p.taskId === 6)!;
    expect(engine.cutPiece(p6.id, 'cuchillo_sierra', 0).ok).toBe(true);
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engine.tick(10);
    expect(engine.addColdIngredient(p6.id, 'ham').ok).toBe(true);
    expect(engine.addColdIngredient(p6.id, 'cheese').ok).toBe(true);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    const p7 = engine.getSnapshot().pieces.find((p) => p.taskId === 7)!;
    expect(engine.addFilling(p7.id, 'queso_gratinar').ok).toBe(true);
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
      }).ok
    ).toBe(true);
    engine.tick(18);
    expect(engine.probePiece(p7.id).ok).toBe(true);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    expect(engine.approveDisplayQuality('pieza_a').ok).toBe(true);
    expect(engine.logOperationalWaste('pieza_b').ok).toBe(true);
    engine.tick(1);

    const finalEval = engine.getSnapshot().evaluation;
    expect(finalEval.stars).toBe(1);
    expect(finalEval.tierLabel).toBe('Requiere Refuerzo');
    expect(finalEval.passed).toBe(false);
    expect(finalEval.microwaveViolations).toBe(1);
  });

  it('Horno rápido (Prog. Panadería 180 °C, 20% MW, 60% aire, 40 s) + verifyRapidWarmCenter', () => {
    const engine = new POEEngine();
    advanceToStep2B(engine);

    const startRes = engine.startBake({
      equipment: 'horno_rapido',
      params: {
        presetPanaderia: true,
        temperatureC: 180,
        microwavePct: 20,
        hotAirPct: 60,
        poeDurationS: 40,
      },
    });
    expect(startRes.ok).toBe(true);

    // Antes de terminar el ciclo no permite verifyRapidWarmCenter
    expect(engine.verifyRapidWarmCenter().ok).toBe(false);

    engine.tick(7);
    const verifyRes = engine.verifyRapidWarmCenter();
    expect(verifyRes.ok).toBe(true);
    expect(verifyRes.code).toBe('RAPID_WARM_VERIFIED');
    expect(verifyRes.data?.rapidWarmCenterChecked).toBe(true);
    expect(engine.getSnapshot().step).toBe('2C_tostador');
    expect(engine.getSnapshot().tasks.find((t) => t.id === 4)!.optimal).toBe(true);
  });

  it('Tostador (160 °C, 3:30): alerta a los 12 s, ventana de 4.8 s (16.8 s total), vigilancia a los 16.0 s protege puntas vs ignorarla quema puntas', () => {
    // Caso 1: vigilancia correcta a los 16.0 s (4.0 s reales tras la alerta de 12 s)
    const eventsOk: POEGameEvent[] = [];
    const engineOk = new POEEngine({ onEvent: (e) => eventsOk.push(e) });
    advanceToStep2C(engineOk);

    expect(
      engineOk.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);

    // Demasiado pronto antes de Min 3 (12 s)
    engineOk.tick(5);
    expect(engineOk.watchToaster().code).toBe('TOO_EARLY_TO_WATCH');

    // Al llegar a 12 s se activa alerta min3AlertTriggered
    engineOk.tick(7);
    expect(eventsOk.some((e) => e.type === 'toaster_min3_alert')).toBe(true);
    const slotOk = engineOk.getSnapshot().ovenSlots[0];
    expect(slotOk.min3AlertTriggered).toBe(true);

    // Vigilar a los 16.0 s (4.0 s reales tras la alerta) dentro de la ventana de 4.8 s
    engineOk.tick(4);
    expect(engineOk.watchToaster().ok).toBe(true);
    engineOk.tick(0.8);

    const p5Ok = engineOk.getSnapshot().pieces.find((p) => p.taskId === 5)!;
    expect(p5Ok.toasterWatchedAtMin3).toBe(true);
    expect(p5Ok.burntTips).toBe(false);
    expect(p5Ok.qualityState).toBe('optimo');
    expect(engineOk.serveCurrentStepPieces().ok).toBe(true);
    expect(engineOk.getSnapshot().tasks.find((t) => t.id === 5)!.optimal).toBe(true);

    // Caso 2: sin vigilar sigue activo a los 16.3 s (+4.3 s desde alerta) e ignorarla > 16.8 s quema las puntas
    const eventsBurn: POEGameEvent[] = [];
    const engineBurn = new POEEngine({ onEvent: (e) => eventsBurn.push(e) });
    advanceToStep2C(engineBurn);

    expect(
      engineBurn.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);

    engineBurn.tick(12);
    expect(eventsBurn.some((e) => e.type === 'toaster_min3_alert')).toBe(true);

    // A los 16.3 s (+4.3 s desde la alerta) el slot sigue activo con alerta encendida
    engineBurn.tick(4.3);
    const slotAt16_3 = engineBurn.getSnapshot().ovenSlots[0];
    expect(slotAt16_3).toBeDefined();
    expect(slotAt16_3.completed).toBe(false);
    expect(slotAt16_3.min3AlertTriggered).toBe(true);

    // Avanzar más allá de 16.8 s sin vigilar -> puntas quemadas
    engineBurn.tick(0.6);
    expect(eventsBurn.some((e) => e.type === 'toaster_burnt_tips')).toBe(true);
    const p5Burnt = engineBurn.getSnapshot().pieces.find((p) => p.taskId === 5)!;
    expect(p5Burnt.burntTips).toBe(true);
    expect(p5Burnt.qualityState).toBe('quemado');
    expect(p5Burnt.location).toBe('esperando_merma');
    expect(engineBurn.serveCurrentStepPieces().ok).toBe(false);
  });

  it('Interrupción NOM-251: camino con pinzas (re-lavado 100 %) y camino con guantes (bloqueo lavar con guantes -> desechar -> re-lavado 100 % -> guantes nuevos)', () => {
    // Camino con pinzas
    const engineTongs = new POEEngine();
    advanceToStep2C(engineTongs, 'pinzas');
    expect(
      engineTongs.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engineTongs.tick(12);
    expect(engineTongs.watchToaster().ok).toBe(true);
    engineTongs.tick(4.8);
    expect(engineTongs.serveCurrentStepPieces().ok).toBe(true);
    expect(engineTongs.getSnapshot().step).toBe('2D_interrupcion');
    expect(engineTongs.getSnapshot().hygiene.utensilEquipped).toBe('pinzas');

    // Solo re-lavado al 100% resuelve la interrupción con pinzas
    expect(engineTongs.scrubHands(100).ok).toBe(true);
    expect(engineTongs.getSnapshot().hygiene.interruptionResolved).toBe(true);
    expect(engineTongs.getSnapshot().step).toBe('3A_corte_frio');

    // Camino con guantes
    const engineGloves = new POEEngine();
    advanceToStep2C(engineGloves, 'guantes');
    expect(
      engineGloves.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engineGloves.tick(12);
    expect(engineGloves.watchToaster().ok).toBe(true);
    engineGloves.tick(4.8);
    expect(engineGloves.serveCurrentStepPieces().ok).toBe(true);
    expect(engineGloves.getSnapshot().step).toBe('2D_interrupcion');
    expect(engineGloves.getSnapshot().hygiene.glovesDirtyAfterInterruption).toBe(true);

    // Bloquea lavar con guantes puestos
    const washWithGloves = engineGloves.scrubHands(50);
    expect(washWithGloves.ok).toBe(false);
    expect(washWithGloves.code).toBe('WASH_WITH_GLOVES_BLOCKED');

    // Bloquea equipar guantes nuevos antes de desechar usados
    const equipBeforeDiscard = engineGloves.equipUtensil('guantes');
    expect(equipBeforeDiscard.ok).toBe(false);
    expect(equipBeforeDiscard.code).toBe('MUST_DISCARD_GLOVES_FIRST');

    // Desechar guantes usados
    expect(engineGloves.discardUsedGloves().ok).toBe(true);

    // Bloquea equipar guantes antes de re-lavar
    const equipBeforeWash = engineGloves.equipUtensil('guantes');
    expect(equipBeforeWash.ok).toBe(false);
    expect(equipBeforeWash.code).toBe('INTERRUPTION_REWASH_REQUIRED');

    // Re-lavado 100% y equipar guantes nuevos
    expect(engineGloves.scrubHands(100).ok).toBe(true);
    expect(engineGloves.equipUtensil('guantes').ok).toBe(true);
    expect(engineGloves.getSnapshot().hygiene.interruptionResolved).toBe(true);
    expect(engineGloves.getSnapshot().hygiene.utensilEquipped).toBe('guantes');
    expect(engineGloves.getSnapshot().step).toBe('3A_corte_frio');
  });
});

// ============================================================================
// 5. ACTO 3: RELLENO FRÍO, RELLENO FUNDENTE, SONDA >= 65 °C Y CIERRE QC/MERMA
// ============================================================================

describe('5. Acto 3 — Relleno Frío, Relleno Fundente, Sonda >= 65 °C y Cierre QC/Merma', () => {
  it('Relleno frío: bloquea addColdIngredient antes de hornear, valida corte sierra ±20° vs >20°, hornea solo pan 2:30 y monta ham+cheese y salad', () => {
    const engine = new POEEngine();
    advanceToAct3(engine);

    const p6 = engine.getSnapshot().pieces.find((p) => p.taskId === 6)!;

    // Bloquea agregar ingredientes fríos antes de hornear
    const coldBeforeBake = engine.addColdIngredient(p6.id, 'ham');
    expect(coldBeforeBake.ok).toBe(false);
    expect(coldBeforeBake.code).toBe('COLD_FILLING_BEFORE_BAKE_BLOCKED');

    // Bloquea hornear sin corte longitudinal
    const bakeWithoutCut = engine.startBake({
      equipment: 'conveccion',
      params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
    });
    expect(bakeWithoutCut.ok).toBe(false);
    expect(bakeWithoutCut.code).toBe('COLD_FILLING_CUT_REQUIRED');

    // Rechaza cuchillo incorrecto y ángulo fuera de ±20°
    expect(engine.cutPiece(p6.id, 'otro', 0).code).toBe('WRONG_KNIFE');
    const badAngle = engine.cutPiece(p6.id, 'cuchillo_sierra', 25);
    expect(badAngle.ok).toBe(false);
    expect(badAngle.code).toBe('CUT_ANGLE_OUT_OF_TOLERANCE');

    // Corte válido dentro de ±20° (ej. -20°)
    const goodCut = engine.cutPiece(p6.id, 'cuchillo_sierra', -20);
    expect(goodCut.ok).toBe(true);
    expect(goodCut.data?.cutStyle).toBe('cortado_longitudinal');
    expect(engine.getSnapshot().step).toBe('3A_hornear_solo_pan');

    // Hornear solo pan 2:30 (150 s POE / 10 s reales) en convección
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engine.tick(10);
    expect(engine.getSnapshot().step).toBe('3A_montar_frio');

    // Montaje independiente jamón + queso
    const addHam = engine.addColdIngredient(p6.id, 'ham');
    expect(addHam.ok).toBe(true);
    expect(addHam.code).toBe('COLD_INGREDIENT_PARTIAL');
    expect(addHam.data?.coldFillingAdded).toBe(false);

    const addCheese = engine.addColdIngredient(p6.id, 'cheese');
    expect(addCheese.ok).toBe(true);
    expect(addCheese.code).toBe('COLD_FILLING_ADDED');
    expect(addCheese.data?.coldFillingAdded).toBe(true);
    expect(addCheese.data?.fillingVariant).toBe('jamon_queso');

    // Caso salad en pieza independiente tras hornear
    const engineSalad = new POEEngine();
    advanceToAct3(engineSalad);
    const p6Salad = engineSalad.getSnapshot().pieces.find((p) => p.taskId === 6)!;
    expect(engineSalad.cutPiece(p6Salad.id, 'cuchillo_sierra', 10).ok).toBe(true);
    expect(
      engineSalad.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engineSalad.tick(10);
    const addSalad = engineSalad.addColdIngredient(p6Salad.id, 'salad');
    expect(addSalad.ok).toBe(true);
    expect(addSalad.code).toBe('COLD_FILLING_ADDED');
    expect(addSalad.data?.fillingVariant).toBe('ensalada');
    expect(addSalad.data?.coldFillingAdded).toBe(true);
    expect(engineSalad.serveCurrentStepPieces().ok).toBe(true);
    expect(engineSalad.getSnapshot().step).toBe('3B_preparar_fundente');
  });

  it('Relleno fundente: pieza entera o abierta 165 °C 4:30 con sonda >= 65 °C (67.4 °C), y caso límite < 65 °C (54.8 °C) sin marcar doble recalentamiento', () => {
    // Subcaso A: pieza abierta (cortada) horneada completa 165 °C 4:30 -> 67.4 °C
    const engineOpen = new POEEngine();
    advanceToAct3(engineOpen);
    const p6A = engineOpen.getSnapshot().pieces.find((p) => p.taskId === 6)!;
    expect(engineOpen.cutPiece(p6A.id, 'cuchillo_sierra', 0).ok).toBe(true);
    expect(
      engineOpen.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engineOpen.tick(10);
    expect(engineOpen.addColdIngredient(p6A.id, 'ham').ok).toBe(true);
    expect(engineOpen.addColdIngredient(p6A.id, 'cheese').ok).toBe(true);
    expect(engineOpen.serveCurrentStepPieces().ok).toBe(true);

    const p7Open = engineOpen.getSnapshot().pieces.find((p) => p.taskId === 7)!;
    expect(engineOpen.cutPiece(p7Open.id, 'cuchillo_sierra', 5).ok).toBe(true);
    expect(engineOpen.addFilling(p7Open.id, 'queso_gratinar').ok).toBe(true);
    expect(engineOpen.getSnapshot().step).toBe('3B_hornear_fundente');
    expect(
      engineOpen.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
      }).ok
    ).toBe(true);
    engineOpen.tick(18);
    expect(engineOpen.getSnapshot().step).toBe('3B_sonda_fundente');
    const probeOpen = engineOpen.probePiece(p7Open.id);
    expect(probeOpen.ok).toBe(true);
    expect(probeOpen.data?.tempC).toBe(GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C);
    expect(probeOpen.data?.passed).toBe(true);

    // Subcaso B: pieza entera, pullPieceEarly (< 240 s POE -> 54.8 °C) -> vuelve a hornear SIN doble recalentamiento y alcanza 67.4 °C
    const engineUnder = new POEEngine();
    advanceToAct3(engineUnder);
    const p6B = engineUnder.getSnapshot().pieces.find((p) => p.taskId === 6)!;
    expect(engineUnder.cutPiece(p6B.id, 'cuchillo_sierra', 0).ok).toBe(true);
    expect(
      engineUnder.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engineUnder.tick(10);
    expect(engineUnder.addColdIngredient(p6B.id, 'ham').ok).toBe(true);
    expect(engineUnder.addColdIngredient(p6B.id, 'cheese').ok).toBe(true);
    expect(engineUnder.serveCurrentStepPieces().ok).toBe(true);

    const p7 = engineUnder.getSnapshot().pieces.find((p) => p.taskId === 7)!;
    expect(engineUnder.addFilling(p7.id, 'queso_gratinar').ok).toBe(true);
    expect(
      engineUnder.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
      }).ok
    ).toBe(true);

    // Sacar temprano a los 10 s reales (150 s POE < 240 s)
    engineUnder.tick(10);
    const pullRes = engineUnder.pullPieceEarly(p7.id);
    expect(pullRes.ok).toBe(true);
    expect(pullRes.data?.qualityState).toBe('coccion_incompleta');
    expect(pullRes.data?.hasCompletedThermalCycle).toBe(false);
    expect(engineUnder.getSnapshot().step).toBe('3B_sonda_fundente');

    // Medición con sonda marca 54.8 °C (< 65 °C) y devuelve a 3B_hornear_fundente
    const probeUnder = engineUnder.probePiece(p7.id);
    expect(probeUnder.ok).toBe(false);
    expect(probeUnder.code).toBe('PROBE_UNDER_65');
    expect(probeUnder.data?.tempC).toBe(GEOMETRY_CONSTANTS.PROBE_UNDERBAKED_TEMP_C);
    expect(probeUnder.data?.passed).toBe(false);
    expect(engineUnder.getSnapshot().step).toBe('3B_hornear_fundente');

    // Volver a hornear 2:00 (120 s POE = 8 s reales -> acumulado 270 s) NO dispara doble recalentamiento
    const resumeBake = engineUnder.startBake({
      equipment: 'conveccion',
      params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 120 },
    });
    expect(resumeBake.ok).toBe(true);
    expect(resumeBake.code).not.toBe('DOUBLE_REHEAT_BLOCKED');
    expect(engineUnder.getSnapshot().audit.doubleReheatAttempted).toBe(false);

    engineUnder.tick(8);
    expect(engineUnder.getSnapshot().step).toBe('3B_sonda_fundente');
    const probeFinal = engineUnder.probePiece(p7.id);
    expect(probeFinal.ok).toBe(true);
    expect(probeFinal.data?.tempC).toBe(GEOMETRY_CONSTANTS.PROBE_OPTIMAL_TEMP_C);
    expect(probeFinal.data?.passed).toBe(true);
    expect(engineUnder.serveCurrentStepPieces().ok).toBe(true);
    expect(engineUnder.getSnapshot().step).toBe('3C_cierre_merma');
  });

  it('Cierre QC & Merma: aprueba Pieza A (+100 pts), rechaza aprobar Pieza B, bloquea doble recalentado en Pieza B y registra merma', () => {
    const setupAt3C = (): POEEngine => {
      const eng = new POEEngine();
      advanceToAct3(eng);
      const p6 = eng.getSnapshot().pieces.find((p) => p.taskId === 6)!;
      eng.cutPiece(p6.id, 'cuchillo_sierra', 0);
      eng.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      });
      eng.tick(10);
      eng.addColdIngredient(p6.id, 'ham');
      eng.addColdIngredient(p6.id, 'cheese');
      eng.serveCurrentStepPieces();

      const p7 = eng.getSnapshot().pieces.find((p) => p.taskId === 7)!;
      eng.addFilling(p7.id, 'queso_gratinar');
      eng.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
      });
      eng.tick(18);
      eng.probePiece(p7.id);
      eng.serveCurrentStepPieces();
      expect(eng.getSnapshot().step).toBe('3C_cierre_merma');
      return eng;
    };

    // Caso 1: flujo limpio Pieza A + Pieza B -> +200 pts en calidadMerma
    const engineClean = setupAt3C();
    expect(engineClean.inspectAuditPiece('pieza_a').ok).toBe(true);
    const approveA = engineClean.approveDisplayQuality('pieza_a');
    expect(approveA.ok).toBe(true);
    expect(engineClean.getSnapshot().score.calidadMerma).toBe(100);

    // Rechazo al intentar aprobar Pieza B (18 min > 15 min)
    const approveB = engineClean.approveDisplayQuality('pieza_b');
    expect(approveB.ok).toBe(false);
    expect(approveB.code).toBe('CANNOT_APPROVE_EXPIRED_PIECE');

    // Depositar en cubo y registrar merma operativa (+100 pts)
    expect(engineClean.placeAuditBInBin().ok).toBe(true);
    const wasteB = engineClean.logOperationalWaste('pieza_b');
    expect(wasteB.ok).toBe(true);
    expect(wasteB.data?.reason).toBe('Vida útil > 15 min');
    expect(engineClean.getSnapshot().score.calidadMerma).toBe(200);

    // Caso 2: intento de doble recalentado en Pieza B -> DOUBLE_REHEAT_BLOCKED, doubleReheatAttempted=true, 50 pts en Pieza B
    const events: POEGameEvent[] = [];
    const engineReheat = setupAt3C();
    engineReheat.on('double_reheat_blocked', (e) => events.push(e));

    const piezaB = engineReheat.getSnapshot().pieces.find((p) => p.auditId === 'pieza_b')!;
    const reheatRes = engineReheat.startBake(
      {
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 180 },
      },
      [piezaB.id]
    );
    expect(reheatRes.ok).toBe(false);
    expect(reheatRes.code).toBe('DOUBLE_REHEAT_BLOCKED');
    expect(engineReheat.getSnapshot().audit.doubleReheatAttempted).toBe(true);
    expect(events).toHaveLength(1);

    expect(engineReheat.approveDisplayQuality('pieza_a').ok).toBe(true);
    expect(engineReheat.logOperationalWaste('pieza_b').ok).toBe(true);
    // 100 (Pieza A) + 50 (Pieza B con intento previo de doble recalentado) = 150
    expect(engineReheat.getSnapshot().score.calidadMerma).toBe(150);
  });
});

// ============================================================================
// 6. RECORRIDO COMPLETO ÓPTIMO DE LOS 3 ACTOS (1000 / 1000 PTS, 3 ESTRELLAS)
// ============================================================================

describe('6. Recorrido completo óptimo de los 3 Actos', () => {
  it('recorre las 8 cameraZones calibradas, logra 1000/1000 (200+500+200+100) y 3 estrellas (Maestro de La Barra Dorada)', () => {
    const visitedZones: CameraZone[] = [];
    const events: POEGameEvent[] = [];

    const engine = new POEEngine({
      onEvent: (event) => {
        events.push(event);
        if (event.type === 'step_changed' && event.payload?.cameraZone) {
          const z = event.payload.cameraZone as CameraZone;
          if (!visitedZones.includes(z)) visitedZones.push(z);
        }
      },
    });

    // Zona inicial 1: higiene
    visitedZones.push(engine.getSnapshot().cameraZone);
    expect(engine.getSnapshot().cameraZone).toBe('higiene');

    // Acto 1: Higiene -> Superficies (preparacion) -> Almacén PEPS (almacen_peps) -> Charola/Atomizador (preparacion)
    expect(engine.removeAllJewelry().ok).toBe(true);
    expect(engine.equipAllPPE().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);
    expect(engine.getSnapshot().cameraZone).toBe('preparacion');

    expect(engine.removeDirtyTray().ok).toBe(true);
    expect(engine.approveCleanSurfaces('ambas').ok).toBe(true);
    expect(engine.getSnapshot().cameraZone).toBe('almacen_peps');

    expect(engine.closeVitrine().ok).toBe(true);
    expect(engine.extractFromVitrine('superior_fresco').ok).toBe(true);
    expect(engine.extractFromVitrine('superior_fresco').ok).toBe(true);
    expect(engine.extractFromVitrine('inferior_ayer').ok).toBe(true);
    expect(engine.extractFromColdStorage('LOTE_A', 2).ok).toBe(true);
    expect(engine.rotateFreezerLotToFridge('LOTE_C1').ok).toBe(true);
    expect(engine.getSnapshot().cameraZone).toBe('preparacion');

    const carga1 = engine.getSnapshot().pieces.filter((p) => p.taskId === 2);
    const freshMiddle = carga1.filter((p) => p.origin === 'fresco')[1];
    const oldPiece = carga1.find((p) => p.origin === 'dia_anterior')!;
    expect(
      engine.placeOnTray(freshMiddle.id, { x: 0, z: 0.002, rotationY: 1.45 }).ok
    ).toBe(true);
    expect(engine.sprayPiece(oldPiece.id).ok).toBe(true);
    expect(engine.proceedToAct2Ovens().ok).toBe(true);

    // Acto 2: Hornos + Reposo
    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engine.tick(14);
    expect(engine.getSnapshot().cameraZone).toBe('reposo');
    expect(engine.moveToRestRack().ok).toBe(true);
    engine.tick(4);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 },
      }).ok
    ).toBe(true);
    engine.tick(22);
    expect(engine.getSnapshot().cameraZone).toBe('reposo');
    expect(engine.moveToRestRack().ok).toBe(true);
    engine.tick(4);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'horno_rapido',
        params: {
          presetPanaderia: true,
          temperatureC: 180,
          microwavePct: 20,
          hotAirPct: 60,
          poeDurationS: 40,
        },
      }).ok
    ).toBe(true);
    engine.tick(7);
    expect(engine.verifyRapidWarmCenter().ok).toBe(true);

    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'tostador',
        params: { temperatureC: 160, poeDurationS: 210 },
      }).ok
    ).toBe(true);
    engine.tick(12);
    expect(engine.watchToaster().ok).toBe(true);
    engine.tick(4.8);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    // Interrupción NOM-251 (higiene)
    expect(engine.getSnapshot().cameraZone).toBe('higiene');
    expect(engine.discardUsedGloves().ok).toBe(true);
    expect(engine.scrubHands(100).ok).toBe(true);
    expect(engine.equipUtensil('guantes').ok).toBe(true);

    // Acto 3: Relleno frío -> Relleno fundente -> Sonda -> Cierre QC & Merma
    expect(engine.getSnapshot().cameraZone).toBe('encimera_rellenos');
    const p6 = engine.getSnapshot().pieces.find((p) => p.taskId === 6)!;
    expect(engine.cutPiece(p6.id, 'cuchillo_sierra', 0).ok).toBe(true);
    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 },
      }).ok
    ).toBe(true);
    engine.tick(10);
    expect(engine.getSnapshot().cameraZone).toBe('encimera_rellenos');
    expect(engine.addColdIngredient(p6.id, 'ham').ok).toBe(true);
    expect(engine.addColdIngredient(p6.id, 'cheese').ok).toBe(true);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    expect(engine.getSnapshot().cameraZone).toBe('encimera_rellenos');
    const p7 = engine.getSnapshot().pieces.find((p) => p.taskId === 7)!;
    expect(engine.addFilling(p7.id, 'queso_gratinar').ok).toBe(true);
    expect(engine.getSnapshot().cameraZone).toBe('hornos');
    expect(
      engine.startBake({
        equipment: 'conveccion',
        params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 },
      }).ok
    ).toBe(true);
    engine.tick(18);
    expect(engine.getSnapshot().cameraZone).toBe('sonda_calidad');
    expect(engine.probePiece(p7.id).ok).toBe(true);
    expect(engine.serveCurrentStepPieces().ok).toBe(true);

    expect(engine.getSnapshot().cameraZone).toBe('cierre_merma');
    expect(engine.inspectAuditPiece('pieza_a').ok).toBe(true);
    expect(engine.approveDisplayQuality('pieza_a').ok).toBe(true);
    expect(engine.inspectAuditPiece('pieza_b').ok).toBe(true);
    expect(engine.placeAuditBInBin().ok).toBe(true);
    expect(engine.logOperationalWaste('pieza_b').ok).toBe(true);

    // Espera 1.0 s para transición automática a resumen
    engine.tick(1);

    const finalSnap = engine.getSnapshot();
    expect(finalSnap.step).toBe('resumen');
    expect(finalSnap.act).toBe('resumen');
    expect(finalSnap.cameraZone).toBe(STEP_METADATA.resumen.cameraZone);
    expect(finalSnap.elapsedS).toBeLessThanOrEqual(PHASE_TIMINGS.MAX_VALID_DURATION_S);
    expect(finalSnap.overtimeActive).toBe(false);

    // Verificar las 8 zonas de cámara calibradas
    const expectedZones: CameraZone[] = [
      'higiene',
      'preparacion',
      'almacen_peps',
      'hornos',
      'reposo',
      'encimera_rellenos',
      'sonda_calidad',
      'cierre_merma',
    ];
    for (const z of expectedZones) {
      expect(visitedZones).toContain(z);
    }
    expect(visitedZones).toHaveLength(8);

    // Puntuación exacta 1000 / 1000 (200 + 500 + 200 + 100)
    expect(finalSnap.score).toEqual({
      nom251: 200,
      precisionPoe: 500,
      calidadMerma: 200,
      ritmo: 100,
      total: 1000,
    });

    // 3 estrellas y certificación perfecta
    expect(finalSnap.evaluation.stars).toBe(3);
    expect(finalSnap.evaluation.tierLabel).toBe('Maestro de La Barra Dorada');
    expect(finalSnap.evaluation.passed).toBe(true);
    expect(finalSnap.evaluation.optimalMilestonesCount).toBe(7);
    expect(finalSnap.evaluation.totalMilestonesCount).toBe(7);
    expect(finalSnap.evaluation.microwaveViolations).toBe(0);
    expect(finalSnap.evaluation.criticalFailures).toHaveLength(0);
    expect(finalSnap.evaluation.failedRules).toHaveLength(0);
    expect(events.some((e) => e.type === 'game_finished')).toBe(true);
  });
});

// ============================================================================
// 7. PRÓRROGA (overtimeActive)
// ============================================================================

describe('7. Prórroga (overtimeActive)', () => {
  it('activa overtimeActive al superar 360 s, emite 1 feedback OVERTIME_ACTIVE y no lo duplica en ticks posteriores', () => {
    const feedbacks: FeedbackMessage[] = [];
    const engine = new POEEngine({ onFeedback: (fb) => feedbacks.push(fb) });

    // Hasta exactamente 360 s no debe activarse prórroga
    engine.tick(PHASE_TIMINGS.MAX_VALID_DURATION_S);
    expect(engine.getSnapshot().elapsedS).toBe(PHASE_TIMINGS.MAX_VALID_DURATION_S);
    expect(engine.getSnapshot().overtimeActive).toBe(false);
    expect(feedbacks.filter((f) => f.code === 'OVERTIME_ACTIVE')).toHaveLength(0);

    // Al superar 360 s activa overtimeActive y emite exactamente 1 feedback OVERTIME_ACTIVE
    engine.tick(1);
    expect(engine.getSnapshot().elapsedS).toBeGreaterThan(PHASE_TIMINGS.MAX_VALID_DURATION_S);
    expect(engine.getSnapshot().overtimeActive).toBe(true);
    const overtimeFeedbacks = feedbacks.filter((f) => f.code === 'OVERTIME_ACTIVE');
    expect(overtimeFeedbacks).toHaveLength(1);
    expect(overtimeFeedbacks[0].message).toBe(
      'Tiempo cumplido: termina el servicio (Ritmo 50/100)'
    );

    // Ticks posteriores no duplican el feedback
    engine.tick(5);
    engine.tick(30);
    expect(engine.getSnapshot().overtimeActive).toBe(true);
    expect(feedbacks.filter((f) => f.code === 'OVERTIME_ACTIVE')).toHaveLength(1);
  });
});
