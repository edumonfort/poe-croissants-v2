import './ui/styles.css';
import { POEEngine } from './core/poeEngine';
import { audioEngine } from './core/audio';
import { AssetLoader } from './scene/AssetLoader';
import { SceneManager, type RenderMetrics } from './scene/SceneManager';
import { KitchenEnvironment } from './scene/KitchenEnvironment';
import { InteractiveSystem } from './scene/InteractiveSystem';
import { HudController, type MicroPopoverKind } from './ui/HudController';
import type {
  CameraZone,
  ColdIngredientItem,
  ColdLotId,
  EquipmentConfig,
  FeedbackMessage,
  POEGameEvent,
  POESnapshot,
  VitrineTray,
} from './types/poe';

declare global {
  interface Window {
    __GAME_METRICS__?: RenderMetrics;
    __POE_ENGINE__?: POEEngine;
    __POE_DEBUG__?: {
      getSnapshot: () => POESnapshot;
      openPopover: (p: MicroPopoverKind) => void;
      setCameraZone: (z: CameraZone) => void;
      snapCamera: () => void;
      setShowcase: (v: boolean) => void;
      skipTitle: () => void;
      isForbiddenBadgeVisible: () => boolean;
      getHitBoxIds: () => string[];
      getVitrineShelfIds: () => string[];
      getDraggingPieceId: () => string | null;
      getPieceWorldPos: (id: string) => [number, number, number] | null;
      getPieceScreenPos: (id: string) => { x: number; y: number } | null;
      raycastAt: (x: number, y: number) => string | null;
      tickSim: (seconds: number) => POESnapshot;
    };
  }
}

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  const sceneManager = new SceneManager(canvas);
  const loader = new AssetLoader();
  const kitchen = new KitchenEnvironment(sceneManager.scene, loader);

  let gameStarted = false;
  let washHolding = false;
  let washBubbleCooldown = 0;
  let toasterAlertBeepCooldown = 0;
  let probePendingTimer: number | null = null;
  let hud!: HudController;

  const createEngine = (): POEEngine =>
    new POEEngine({
      onFeedback: (fb: FeedbackMessage) => {
        hud?.pushFeedback(fb);
        if (fb.severity === 'error') {
          audioEngine.playError(true);
          audioEngine.vibrate([35, 30, 35]);
        } else if (fb.severity === 'warning') {
          audioEngine.playAlertPulse(false);
        } else if (fb.severity === 'success') {
          audioEngine.playSuccess();
        }
      },
      onEvent: (ev: POEGameEvent) => {
        switch (ev.type) {
          case 'step_changed': {
            const zone = ev.payload?.cameraZone as CameraZone | undefined;
            if (zone && gameStarted) {
              sceneManager.setZone(zone);
            }
            break;
          }
          case 'bake_completed':
          case 'rack_rest_completed':
            audioEngine.playOvenDing();
            audioEngine.vibrate(15);
            kitchen.triggerSparkleAt('rack');
            break;
          case 'toaster_min3_alert':
          case 'interruption_triggered':
            audioEngine.playAlertPulse(true);
            audioEngine.vibrate([40, 30, 40]);
            break;
          case 'microwave_trap_triggered':
            audioEngine.playMicrowaveSoggy();
            audioEngine.vibrate([80, 40, 80]);
            break;
          case 'task_completed':
            audioEngine.playCrunch(0);
            audioEngine.playSuccess();
            kitchen.triggerCustomerReaction();
            kitchen.triggerSparkleAt('plate');
            break;
          case 'probe_measured': {
            const passed = Boolean(ev.payload?.passed);
            audioEngine.playProbeBeep(passed);
            if (passed) audioEngine.vibrate(15);
            break;
          }
          case 'bare_hand_blocked':
            audioEngine.playError(true);
            audioEngine.vibrate(35);
            break;
          default:
            break;
        }
      },
    });

  let engine = createEngine();
  window.__POE_ENGINE__ = engine;

  await kitchen.init(sceneManager.renderer);

  const runAnimatedProbe = (): void => {
    const snap = engine.getSnapshot();
    const p7 = snap.pieces.find((p) => p.taskId === 7 && p.location !== 'merma');
    if (!p7 || probePendingTimer !== null) return;
    const pos = kitchen.getPieceWorldPos(p7.id) ?? kitchen.trayCenter;
    const passed = p7.internalTempC >= 65;
    kitchen.triggerProbeAnimation(pos, p7.internalTempC, passed);
    audioEngine.playTap('metal');
    // Completar lectura real en motor tras la inserción de 1.2 s (o inmediato si el usuario pulsa en test con tickSim)
    probePendingTimer = window.setTimeout(() => {
      probePendingTimer = null;
      engine.probePiece(p7.id);
    }, 1150);
  };

  hud = new HudController(hudRoot, sceneManager, kitchen, {
    onStartFromTitle: () => {
      audioEngine.unlock();
      audioEngine.playTap('wood');
      audioEngine.startAmbience();
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      hud.setShowTitle(false);
      sceneManager.setZone(engine.getSnapshot().cameraZone);
    },
    onRestartGame: () => {
      audioEngine.playTap('wood');
      if (probePendingTimer !== null) {
        clearTimeout(probePendingTimer);
        probePendingTimer = null;
      }
      washHolding = false;
      kitchen.resetDynamicVisuals();
      engine = createEngine();
      window.__POE_ENGINE__ = engine;
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      const freshSnap = engine.getSnapshot();
      kitchen.syncFromSnapshot(freshSnap);
      hud.setShowTitle(false);
      sceneManager.setZone(freshSnap.cameraZone);
      hud.render(freshSnap);
    },
    onToggleMute: () => audioEngine.toggleMute(),
    onRemoveAllJewelry: () => {
      audioEngine.playTap('metal');
      engine.removeAllJewelry();
    },
    onEquipAllPPE: () => {
      audioEngine.playTap('wood');
      engine.equipAllPPE();
    },
    onWashHoldStart: () => {
      audioEngine.unlock();
      const snap = engine.getSnapshot();
      if (snap.hygiene.utensilEquipped === 'guantes' && snap.hygiene.glovesDirtyAfterInterruption) {
        engine.scrubHands(10); // dispara bloqueo NOM-251
        return;
      }
      washHolding = true;
      audioEngine.playWaterWash();
      kitchen.particles.emitSoapBubbles(kitchen.anchors.get('wash') ?? kitchen.trayCenter);
    },
    onWashHoldEnd: () => {
      if (!washHolding) return;
      washHolding = false;
      const snap = engine.getSnapshot();
      if (!snap.hygiene.washCompleted && snap.hygiene.washProgress > 0 && snap.hygiene.washProgress < 100) {
        engine.releaseWash();
      }
    },
    onEquipUtensil: (u) => {
      audioEngine.playTongsClick();
      engine.equipUtensil(u);
    },
    onDiscardGloves: () => {
      audioEngine.playTap('ceramic');
      engine.discardUsedGloves();
    },
    onProceedToSurfacesForTongs: () => {
      audioEngine.playTap('wood');
      engine.proceedToSurfacesForTongs();
    },
    onRemoveDirtyTray: () => {
      audioEngine.playTap('metal');
      engine.removeDirtyTray();
    },
    onApproveSurface: (target) => {
      audioEngine.playTap('metal');
      engine.approveCleanSurfaces(target);
    },
    onToggleVitrine: (open) => {
      audioEngine.playTap('wood');
      if (open) engine.openVitrine();
      else engine.closeVitrine();
    },
    onExtractVitrine: (tray: VitrineTray) => {
      audioEngine.playTongsClick();
      engine.extractFromVitrine(tray);
      audioEngine.vibrate(15);
    },
    onExtractCold: (lotId: ColdLotId) => {
      audioEngine.playTongsClick();
      engine.extractFromColdStorage(lotId, 2);
      audioEngine.vibrate(15);
    },
    onRotatePeps: (lotId) => {
      audioEngine.playTap('metal');
      engine.rotateFreezerLotToFridge(lotId);
    },
    onCloseColdDrawers: () => {
      engine.setColdDrawerOpen('fridge', false);
      engine.setColdDrawerOpen('freezer', false);
    },
    onSprayDayOld: () => {
      const snap = engine.getSnapshot();
      const target =
        snap.pieces.find((p) => p.location === 'charola' && p.origin === 'dia_anterior') ??
        snap.pieces.find((p) => p.location === 'charola');
      if (!target) return;
      audioEngine.playSpray();
      const pos = kitchen.getPieceWorldPos(target.id) ?? kitchen.trayCenter;
      kitchen.triggerSprayAnimation(pos);
      engine.sprayPiece(target.id);
    },
    onProceedToAct2: () => {
      audioEngine.playOvenDing();
      engine.proceedToAct2Ovens();
    },
    onStartBake: (config: EquipmentConfig) => {
      audioEngine.playDialTick();
      engine.startBake(config);
    },
    onTriggerMicrowaveTrap: () => {
      audioEngine.playDialTick();
      engine.startBake({ equipment: 'microondas' });
    },
    onPullEarly: (pieceId: string) => {
      audioEngine.playTap('metal');
      engine.pullPieceEarly(pieceId);
    },
    onWatchToaster: (slotId?: string) => {
      audioEngine.playTap('metal');
      engine.watchToaster(slotId);
    },
    onMoveToRack: () => {
      audioEngine.playTongsClick();
      engine.moveToRestRack();
    },
    onVerifyRapidWarm: () => {
      audioEngine.playCrunch(1);
      engine.verifyRapidWarmCenter();
    },
    onServeCurrent: () => {
      engine.serveCurrentStepPieces();
    },
    onSwipeCut: (pieceId: string, angleDeg: number) => {
      audioEngine.playSawCut();
      kitchen.triggerCutAnimation();
      engine.cutPiece(pieceId, 'cuchillo_sierra', angleDeg);
    },
    onAddColdIngredient: (ingredient: ColdIngredientItem) => {
      const snap = engine.getSnapshot();
      const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
      if (!p6) return;
      audioEngine.playTap('ceramic');
      engine.addColdIngredient(p6.id, ingredient);
    },
    onAddMeltingFilling: () => {
      const snap = engine.getSnapshot();
      const p7 = snap.pieces.find((p) => p.taskId === 7 && p.location !== 'merma');
      if (!p7) return;
      audioEngine.playTap('ceramic');
      engine.addFilling(p7.id, snap.requestedMeltingFilling);
    },
    onProbeMelting: () => {
      runAnimatedProbe();
    },
    onInspectAuditA: () => {
      audioEngine.playCrunch(2);
      engine.inspectAuditPiece('pieza_a');
    },
    onApproveAuditA: () => {
      audioEngine.playCrunch(0);
      engine.approveDisplayQuality('pieza_a');
    },
    onMoveAuditBToBin: () => {
      audioEngine.playTap('metal');
      engine.placeAuditBInBin();
    },
    onConfirmWaste: (pieceIdOrAuditId: string) => {
      audioEngine.playTap('metal');
      engine.logOperationalWaste(pieceIdOrAuditId);
    },
  });

  // Interacción contextual directa sobre la escena 3D (0 selector herramientas, 0 paneo manual)
  const interactive = new InteractiveSystem(canvas, sceneManager, kitchen, {
    canDragPiece: (pieceId) => {
      const snap = engine.getSnapshot();
      const p = snap.pieces.find((x) => x.id === pieceId);
      if (!p) return false;
      return (
        p.location === 'charola' ||
        p.location === 'staging_hornos' ||
        p.location === 'rejilla' ||
        p.location === 'expositor' ||
        p.location === 'esperando_merma' ||
        (p.location === 'tabla_corte' && p.coldFillingAdded)
      );
    },
    shouldSwipeCutPiece: (pieceId) => {
      const snap = engine.getSnapshot();
      const p = snap.pieces.find((x) => x.id === pieceId);
      if (!p) return false;
      return (
        (snap.step === '3A_corte_frio' || snap.step === '3B_preparar_fundente') &&
        p.cutStyle !== 'cortado_longitudinal'
      );
    },
    onWashHoldStart: () => {
      if (!gameStarted || hud.isTitleVisible()) return;
      audioEngine.unlock();
      const snap = engine.getSnapshot();
      if (snap.hygiene.utensilEquipped === 'guantes' && snap.hygiene.glovesDirtyAfterInterruption) {
        engine.scrubHands(10);
        return;
      }
      washHolding = true;
      audioEngine.playWaterWash();
      kitchen.particles.emitSoapBubbles(kitchen.anchors.get('wash') ?? kitchen.trayCenter);
    },
    onWashHoldEnd: () => {
      if (!washHolding) return;
      washHolding = false;
      const snap = engine.getSnapshot();
      if (!snap.hygiene.washCompleted && snap.hygiene.washProgress > 0 && snap.hygiene.washProgress < 100) {
        engine.releaseWash();
      }
    },
    onSwipeCutPiece: (pieceId, angleDeg) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      audioEngine.playSawCut();
      kitchen.triggerCutAnimation();
      engine.cutPiece(pieceId, 'cuchillo_sierra', angleDeg);
    },
    onDragToolToPiece: (toolStationId, pieceId) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      const snap = engine.getSnapshot();
      if (toolStationId === 'spray') {
        const target =
          (pieceId && snap.pieces.find((p) => p.id === pieceId)) ||
          snap.pieces.find((p) => p.location === 'charola' && p.origin === 'dia_anterior');
        if (target) {
          audioEngine.playSpray();
          kitchen.triggerSprayAnimation(kitchen.getPieceWorldPos(target.id) ?? kitchen.trayCenter);
          engine.sprayPiece(target.id);
        }
      } else if (toolStationId === 'probe') {
        if (snap.step === '3B_sonda_fundente') runAnimatedProbe();
      } else if (toolStationId === 'cold_bowl_ham') {
        const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
        if (p6) engine.addColdIngredient(p6.id, 'ham');
      } else if (toolStationId === 'cold_bowl_cheese') {
        const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
        if (p6) engine.addColdIngredient(p6.id, 'cheese');
      } else if (toolStationId === 'cold_bowl_salad') {
        const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
        if (p6) engine.addColdIngredient(p6.id, 'salad');
      }
    },
    onTapStation: (stationId) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      audioEngine.unlock();
      const snap = engine.getSnapshot();

      switch (stationId) {
        case 'locker':
          hud.openPopover('locker');
          break;
        case 'gloves':
          if (snap.hygiene.glovesDirtyAfterInterruption) {
            audioEngine.playTap('ceramic');
            engine.discardUsedGloves();
          } else {
            audioEngine.playTongsClick();
            engine.equipUtensil('guantes');
          }
          break;
        case 'tongs':
          audioEngine.playTongsClick();
          engine.equipUtensil('pinzas');
          break;
        case 'dirty_tray':
          audioEngine.playTap('metal');
          engine.removeDirtyTray();
          break;
        case 'clean_tray':
          if (snap.step === '1B_superficies') {
            audioEngine.playTap('metal');
            engine.approveCleanSurfaces('charola');
          }
          break;
        case 'rack':
          if (snap.step === '1B_superficies') {
            audioEngine.playTap('metal');
            engine.approveCleanSurfaces('rejilla');
          } else if (snap.step === '2A_reposo_amb' || snap.step === '2A_reposo_refrig') {
            audioEngine.playTongsClick();
            engine.moveToRestRack();
          }
          break;
        case 'vitrine_door':
          audioEngine.playTap('wood');
          if (snap.vitrine.isOpen) engine.closeVitrine();
          else engine.openVitrine();
          break;
        case 'vitrine_shelf_fresh':
          audioEngine.playTongsClick();
          engine.extractFromVitrine('superior_fresco');
          break;
        case 'vitrine_shelf_old':
          audioEngine.playTongsClick();
          engine.extractFromVitrine('inferior_ayer');
          break;
        case 'cold_fridge':
          audioEngine.playTap('metal');
          engine.setColdDrawerOpen('fridge', true);
          engine.setColdDrawerOpen('freezer', false);
          hud.openPopover('cold_fridge');
          break;
        case 'cold_freezer':
          audioEngine.playTap('metal');
          engine.setColdDrawerOpen('freezer', true);
          engine.setColdDrawerOpen('fridge', false);
          hud.openPopover('cold_freezer');
          break;
        case 'spray': {
          const dayOld =
            snap.pieces.find((p) => p.location === 'charola' && p.origin === 'dia_anterior') ??
            snap.pieces.find((p) => p.location === 'charola');
          if (dayOld) {
            audioEngine.playSpray();
            kitchen.triggerSprayAnimation(kitchen.getPieceWorldPos(dayOld.id) ?? kitchen.trayCenter);
            engine.sprayPiece(dayOld.id);
          }
          break;
        }
        case 'oven_convection':
          hud.openPopover('oven_convection');
          break;
        case 'oven_rapid':
          hud.openPopover('oven_rapid');
          break;
        case 'oven_toaster': {
          const tSlot = snap.ovenSlots.find(
            (s) => s.equipment === 'tostador' && !s.completed && s.min3AlertTriggered && !s.min3Watched
          );
          if (tSlot) engine.watchToaster(tSlot.id);
          else hud.openPopover('oven_toaster');
          break;
        }
        case 'microwave':
          // GDD v2: sin micro-popover, inicia el ciclo de inmediato!
          audioEngine.playDialTick();
          engine.startBake({ equipment: 'microondas' });
          break;
        case 'cold_bowl_ham': {
          const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
          if (p6) engine.addColdIngredient(p6.id, 'ham');
          break;
        }
        case 'cold_bowl_cheese': {
          const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
          if (p6) engine.addColdIngredient(p6.id, 'cheese');
          break;
        }
        case 'cold_bowl_salad': {
          const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
          if (p6) engine.addColdIngredient(p6.id, 'salad');
          break;
        }
        case 'probe':
          if (snap.step === '3B_sonda_fundente') runAnimatedProbe();
          break;
        case 'plate':
          engine.serveCurrentStepPieces();
          break;
        case 'waste_bin': {
          if (snap.step === '3C_cierre_merma') {
            if (!snap.audit.piezaBInBin) engine.placeAuditBInBin();
            else if (!snap.audit.piezaBWasteLogged) engine.logOperationalWaste('pieza_b');
          } else {
            const ruined = snap.pieces.find((p) => p.location === 'esperando_merma');
            if (ruined) engine.logOperationalWaste(ruined.id);
          }
          break;
        }
      }
    },
    onTapPiece: (pieceId) => {
      if (!gameStarted || hud.isTitleVisible()) return;
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.id === pieceId);
      if (!piece) return;

      if (snap.hygiene.utensilEquipped === 'mano_desnuda') {
        engine.attemptBareHandTouch();
        return;
      }

      if (piece.auditId === 'pieza_a') {
        if (!snap.audit.piezaAInspected) {
          audioEngine.playCrunch(2);
          engine.inspectAuditPiece('pieza_a');
        } else if (!snap.audit.piezaAApproved) {
          audioEngine.playCrunch(0);
          engine.approveDisplayQuality('pieza_a');
        }
        return;
      }
      if (piece.auditId === 'pieza_b') {
        engine.inspectAuditPiece('pieza_b');
        return;
      }
      if (snap.step === '2B_horno_rapido' && piece.hasCompletedThermalCycle && !piece.rapidWarmCenterChecked && !piece.soggy) {
        audioEngine.playCrunch(1);
        engine.verifyRapidWarmCenter(piece.id);
        return;
      }
      if (snap.step === '3B_sonda_fundente' && (!piece.probeMeasured || piece.internalTempC < 65)) {
        runAnimatedProbe();
        return;
      }
      if (piece.hasCompletedThermalCycle) {
        audioEngine.playCrunch(0);
      }
    },
    onDropPieceOnTray: (pieceId, localX, localZ) => {
      audioEngine.playTap('ceramic');
      // Snap magnético suave hacia slots válidos >= 3 cm en táctil (sin impedir pruebas de solape intencional)
      const snap = engine.getSnapshot();
      const otherTrayPieces = snap.pieces.filter(
        (p) => p.location === 'charola' && p.id !== pieceId && p.trayPosition !== null
      );
      const traySlots = [-0.125, 0.0, 0.125];
      let targetX = localX;
      let targetZ = localZ;
      let bestDist = 0.092;
      for (const sx of traySlots) {
        const occupied = otherTrayPieces.some((p) => Math.abs((p.trayPosition?.x ?? 0) - sx) < 0.068);
        if (occupied) continue;
        const dist = Math.hypot(localX - sx, localZ);
        if (dist <= bestDist) {
          bestDist = dist;
          targetX = sx;
          targetZ = Math.max(-0.024, Math.min(0.024, localZ));
        }
      }
      const res = engine.placeOnTray(pieceId, { x: targetX, z: targetZ, rotationY: 1.45 });
      if (res.ok) audioEngine.vibrate(15);
    },
    onDropPieceOnStation: (pieceId, stationId) => {
      const snap = engine.getSnapshot();
      const piece = snap.pieces.find((p) => p.id === pieceId);
      if (!piece) return;

      if (stationId === 'waste_bin') {
        if (piece.auditId === 'pieza_b') {
          engine.placeAuditBInBin();
        } else {
          engine.logOperationalWaste(piece.id);
        }
      } else if (stationId === 'rack') {
        audioEngine.playTongsClick();
        engine.moveToRestRack();
      } else if (stationId === 'plate') {
        if (piece.auditId === 'pieza_a') {
          audioEngine.playCrunch(0);
          engine.approveDisplayQuality('pieza_a');
        } else {
          engine.serveCurrentStepPieces();
        }
      } else if (stationId === 'microwave') {
        if (piece.auditId === 'pieza_b') {
          engine.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 180 } }, [piece.id]);
        } else {
          audioEngine.playDialTick();
          engine.startBake({ equipment: 'microondas' }, [piece.id]);
        }
      } else if (
        stationId === 'oven_convection' ||
        stationId === 'oven_rapid' ||
        stationId === 'oven_toaster'
      ) {
        if (piece.auditId === 'pieza_b') {
          engine.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 180 } }, [piece.id]);
        } else {
          hud.openPopover(stationId as MicroPopoverKind);
        }
      }
    },
  });

  // API de depuración/QA para Dream Loop y pruebas E2E
  window.__POE_DEBUG__ = {
    getSnapshot: () => engine.getSnapshot(),
    openPopover: (p) => hud.openPopover(p),
    setCameraZone: (z) => sceneManager.setZone(z),
    snapCamera: () => sceneManager.snapCameraImmediate(),
    setShowcase: (v) => kitchen.setShowcaseMode(v),
    skipTitle: () => {
      gameStarted = true;
      kitchen.setShowcaseMode(false);
      hud.setShowTitle(false);
      sceneManager.setZone(engine.getSnapshot().cameraZone);
      sceneManager.snapCameraImmediate();
    },
    isForbiddenBadgeVisible: () => kitchen.isForbiddenBadgeVisible(),
    getHitBoxIds: () => kitchen.stationHitBoxes.map((h) => h.id),
    getVitrineShelfIds: () => kitchen.vitrineShelfHitBoxes.map((h) => h.id),
    getDraggingPieceId: () => kitchen.getDraggingPieceId(),
    getPieceWorldPos: (id) => {
      const p = kitchen.getPieceWorldPos(id);
      return p ? [Number(p.x.toFixed(4)), Number(p.y.toFixed(4)), Number(p.z.toFixed(4))] : null;
    },
    getPieceScreenPos: (id) => {
      const p = kitchen.getPieceWorldPos(id);
      if (!p) return null;
      const v = p.clone();
      v.y += 0.026;
      v.project(sceneManager.camera);
      return {
        x: Math.round((v.x * 0.5 + 0.5) * window.innerWidth),
        y: Math.round((-v.y * 0.5 + 0.5) * window.innerHeight),
      };
    },
    raycastAt: (x, y) => interactive.raycastAt(x, y),
    tickSim: (seconds: number) => {
      const snap = engine.tick(seconds);
      kitchen.syncFromSnapshot(snap);
      hud.render(snap);
      return snap;
    },
  };

  window.addEventListener('resize', () => {
    sceneManager.resize(window.innerWidth, window.innerHeight);
  });

  // Bucle principal 60 FPS
  let lastTs = performance.now();
  const loop = (now: number): void => {
    requestAnimationFrame(loop);
    const dt = Math.min(0.05, Math.max(0.001, (now - lastTs) / 1000));
    lastTs = now;

    if (gameStarted && washHolding) {
      // 2.0 s completos para llegar al 100 % (antebrazos)
      const deltaPct = (dt / 2.0) * 100;
      const res = engine.scrubHands(deltaPct);
      washBubbleCooldown -= dt;
      if (washBubbleCooldown <= 0) {
        washBubbleCooldown = 0.28;
        audioEngine.playWaterWash();
        kitchen.particles.emitSoapBubbles(kitchen.anchors.get('wash') ?? kitchen.trayCenter);
      }
      if (!res.ok || (res.data !== undefined && res.data >= 100)) {
        washHolding = false;
      }
    }

    const snap = gameStarted ? engine.tick(dt) : engine.getSnapshot();
    const toasterAlertActive = snap.ovenSlots.some(
      (s) => s.equipment === 'tostador' && !s.completed && s.min3AlertTriggered && !s.min3Watched
    );
    if (toasterAlertActive) {
      toasterAlertBeepCooldown -= dt;
      if (toasterAlertBeepCooldown <= 0) {
        toasterAlertBeepCooldown = 1.35;
        audioEngine.playAlertPulse(true);
      }
    } else {
      toasterAlertBeepCooldown = 1.0;
    }
    kitchen.syncFromSnapshot(snap);
    kitchen.update(dt, snap);
    hud.render(snap);
    window.__GAME_METRICS__ = sceneManager.updateAndRender(dt);
  };

  const initSnap = engine.getSnapshot();
  kitchen.syncFromSnapshot(initSnap);
  hud.render(initSnap);
  requestAnimationFrame(loop);
}

bootstrap().catch((err) => {
  console.error('[La Barra Dorada v2] Error fatal de arranque:', err);
});
