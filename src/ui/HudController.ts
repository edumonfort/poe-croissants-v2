import * as THREE from 'three';
import type {
  ColdIngredientItem,
  ColdLotId,
  EquipmentConfig,
  FeedbackMessage,
  POESnapshot,
  VentilationLevel,
  VitrineTray,
} from '../types/poe';
import { PHASE_TIMINGS } from '../types/poe';
import { STEP_METADATA } from '../core/orders';
import type { SceneManager } from '../scene/SceneManager';
import type { KitchenEnvironment } from '../scene/KitchenEnvironment';

/**
 * Los ÚNICOS 3 puntos con micro-popover flotante compacto permitidos por GDD v2 §1.2:
 * 1) HygieneLocker ('locker')
 * 2) cold_unit.glb ('cold_fridge' | 'cold_freezer')
 * 3) LCD de los 3 hornos autorizados ('oven_convection' | 'oven_rapid' | 'oven_toaster')
 * CERO modales grandes, CERO bottom sheets, CERO selector Tocar/Pinzas/Sonda, CERO pestañas Frío/Encimera/Hornos.
 */
export type MicroPopoverKind =
  | null
  | 'locker'
  | 'cold_fridge'
  | 'cold_freezer'
  | 'oven_convection'
  | 'oven_rapid'
  | 'oven_toaster';

export interface HudActions {
  onStartFromTitle: () => void;
  onRestartGame: () => void;
  onToggleMute: () => boolean;
  onRemoveAllJewelry: () => void;
  onEquipAllPPE: () => void;
  onWashHoldStart: () => void;
  onWashHoldEnd: () => void;
  onEquipUtensil: (u: 'pinzas' | 'guantes') => void;
  onDiscardGloves: () => void;
  onProceedToSurfacesForTongs: () => void;
  onRemoveDirtyTray: () => void;
  onApproveSurface: (target: 'charola' | 'rejilla') => void;
  onToggleVitrine: (open: boolean) => void;
  onExtractVitrine: (tray: VitrineTray) => void;
  onExtractCold: (lotId: ColdLotId) => void;
  onRotatePeps: (lotId: 'LOTE_C1' | 'LOTE_C2') => void;
  onCloseColdDrawers: () => void;
  onSprayDayOld: () => void;
  onProceedToAct2: () => void;
  onStartBake: (config: EquipmentConfig) => void;
  onTriggerMicrowaveTrap: () => void;
  onPullEarly: (pieceId: string) => void;
  onWatchToaster: (slotId?: string) => void;
  onMoveToRack: () => void;
  onVerifyRapidWarm: () => void;
  onServeCurrent: () => void;
  onSwipeCut: (pieceId: string, angleDeg: number) => void;
  onAddColdIngredient: (ingredient: ColdIngredientItem) => void;
  onAddMeltingFilling: () => void;
  onProbeMelting: () => void;
  onInspectAuditA: () => void;
  onApproveAuditA: () => void;
  onMoveAuditBToBin: () => void;
  onConfirmWaste: (pieceIdOrAuditId: string) => void;
}

const CROISSANT_SVG = `<svg class="hud-croissant-icon" viewBox="0 0 64 64" fill="none" aria-hidden="true">
  <path d="M12 42C8 34 11 22 21 16C31 10 44 12 52 21C58 28 57 39 50 45C45 49 38 48 34 45C29 48 16 49 12 42Z" fill="#E3973B" stroke="#7A4415" stroke-width="3" stroke-linejoin="round"/>
  <path d="M22 16C20 26 21 37 25 46M33 13C32 24 32 36 33 45M44 16C45 25 43 36 39 45" stroke="#8C4C16" stroke-width="2.8" stroke-linecap="round"/>
  <path d="M18 25C22 22 26 21 29 22M35 20C39 20 43 22 46 25" stroke="#F9D98C" stroke-width="2.6" stroke-linecap="round"/>
</svg>`;

const STAR_SVG = `<svg class="hud-bar-star" viewBox="0 0 24 24" fill="#F8C84A" stroke="#9A5B14" stroke-width="1.6" aria-hidden="true">
  <path d="M12 2.5L14.9 8.4L21.4 9.3L16.7 13.9L17.8 20.4L12 17.3L6.2 20.4L7.3 13.9L2.6 9.3L9.1 8.4L12 2.5Z"/>
</svg>`;

function formatClock(seconds: number): string {
  const clamped = Math.max(0, Math.ceil(seconds));
  const m = Math.floor(clamped / 60);
  const s = clamped % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface BadgeSpec {
  key: string;
  anchorPos: THREE.Vector3;
  text: string;
  cls: 'default' | 'primary' | 'ok' | 'warn' | 'danger' | 'neutral-trap';
  testId?: string;
  holdWash?: boolean;
  onClick?: () => void;
}

export class HudController {
  private readonly root: HTMLElement;
  private readonly sceneManager: SceneManager;
  private readonly kitchen: KitchenEnvironment;
  private readonly actions: HudActions;

  private showTitle = true;
  private muted = false;
  private activePopover: MicroPopoverKind = null;

  // Presets compactos de los 3 hornos (null por defecto al abrir: no regala la respuesta)
  private selectedConvPreset: string | null = null;
  private selectedRapidPreset: string | null = null;
  private selectedToasterPreset: string | null = null;

  // Contenedores DOM persistentes
  private worldBadgesEl!: HTMLDivElement;
  private customerBubbleEl!: HTMLDivElement;
  private topHudEl!: HTMLDivElement;
  private toastStackEl!: HTMLDivElement;
  private bottomHudEl!: HTMLDivElement;
  private popoverMountEl!: HTMLDivElement;
  private titleMountEl!: HTMLDivElement;

  private lastSnapshot: POESnapshot | null = null;
  private lastUiHash = '';
  private lastPopoverHash = '';
  private toasts: Array<{ id: string; severity: FeedbackMessage['severity']; text: string; expiresAt: number }> = [];
  private toastEls = new Map<string, HTMLDivElement>();
  private toastSeq = 0;

  private badgeNodes = new Map<
    string,
    { el: HTMLButtonElement; onClick?: () => void; holdWash: boolean }
  >();
  private washBarEl: HTMLDivElement | null = null;
  private swipePadEl: HTMLDivElement | null = null;
  private swipeStartX = 0;
  private swipeStartY = 0;
  private swipeActive = false;
  private projVec = new THREE.Vector3();

  constructor(
    root: HTMLElement,
    sceneManager: SceneManager,
    kitchen: KitchenEnvironment,
    actions: HudActions
  ) {
    this.root = root;
    this.sceneManager = sceneManager;
    this.kitchen = kitchen;
    this.actions = actions;
    this.mountBaseDom();
  }

  private mountBaseDom(): void {
    this.root.innerHTML = '';

    this.worldBadgesEl = document.createElement('div');
    this.worldBadgesEl.className = 'world-badges-layer';

    this.customerBubbleEl = document.createElement('div');
    this.customerBubbleEl.className = 'customer-bubble';
    this.customerBubbleEl.style.display = 'none';

    this.topHudEl = document.createElement('div');
    this.topHudEl.className = 'hud-top';

    this.toastStackEl = document.createElement('div');
    this.toastStackEl.className = 'hud-toast-stack';

    this.bottomHudEl = document.createElement('div');
    this.bottomHudEl.className = 'hud-bottom';

    this.popoverMountEl = document.createElement('div');
    this.popoverMountEl.className = 'micro-popover-layer';

    this.titleMountEl = document.createElement('div');

    this.root.append(
      this.worldBadgesEl,
      this.customerBubbleEl,
      this.topHudEl,
      this.toastStackEl,
      this.bottomHudEl,
      this.popoverMountEl,
      this.titleMountEl
    );

    this.renderTitleOverlay();
  }

  setShowTitle(show: boolean): void {
    this.showTitle = show;
    if (show) this.closePopover();
    this.renderTitleOverlay();
    this.lastUiHash = '';
    if (this.lastSnapshot) this.render(this.lastSnapshot);
  }

  isTitleVisible(): boolean {
    return this.showTitle;
  }

  private computePopoverHash(snap: POESnapshot): string {
    return JSON.stringify({
      k: this.activePopover,
      step: snap.step,
      j: snap.hygiene.jewelryRemoved,
      ppe: snap.hygiene.cofiaEquipped && snap.hygiene.cubrebocasEquipped && snap.hygiene.uniformeLimpioConfirmed,
      lots: snap.coldStorage.lots,
      cp: this.selectedConvPreset,
      rp: this.selectedRapidPreset,
      tp: this.selectedToasterPreset,
    });
  }

  openPopover(kind: MicroPopoverKind): void {
    if (this.activePopover === kind && kind !== null) return;
    this.activePopover = kind;
    // Reiniciar selección a null cada vez que se abre un horno para no regalar la respuesta
    if (kind === 'oven_convection') this.selectedConvPreset = null;
    else if (kind === 'oven_rapid') this.selectedRapidPreset = null;
    else if (kind === 'oven_toaster') this.selectedToasterPreset = null;
    this.lastPopoverHash = '';
    this.worldBadgesEl.style.visibility = kind ? 'hidden' : 'visible';
    if (!kind) {
      this.actions.onCloseColdDrawers();
    }
    this.renderPopover();
  }

  closePopover(): void {
    if (this.activePopover === null) return;
    this.activePopover = null;
    this.lastPopoverHash = '';
    this.popoverMountEl.innerHTML = '';
    this.worldBadgesEl.style.visibility = 'visible';
    this.actions.onCloseColdDrawers();
  }

  getActivePopover(): MicroPopoverKind {
    return this.activePopover;
  }

  pushFeedback(fb: FeedbackMessage): void {
    const now = performance.now();
    // Mostrar como máximo 1 toast compacto a la vez para no obstruir la escena ni los micro-popovers
    this.toasts = [
      {
        id: `${fb.id}_${++this.toastSeq}`,
        severity: fb.severity,
        text: fb.message,
        expiresAt: now + (fb.severity === 'error' ? 4400 : fb.severity === 'warning' ? 3600 : 2400),
      },
    ];
    this.renderToasts();
  }

  private renderToasts(): void {
    const now = performance.now();
    this.toasts = this.toasts.filter((t) => t.expiresAt > now);
    const activeIds = new Set<string>();
    for (const t of this.toasts) {
      activeIds.add(t.id);
      if (!this.toastEls.has(t.id)) {
        const div = document.createElement('div');
        const cls =
          t.severity === 'success'
            ? 'ok'
            : t.severity === 'warning'
              ? 'warn'
              : t.severity === 'error'
                ? 'danger'
                : '';
        const icon =
          t.severity === 'success' ? '✓' : t.severity === 'warning' ? '⚠' : t.severity === 'error' ? '⊘' : 'ℹ';
        const cleanText = t.text.replace(/^[✓⚠⊘ℹ]\s*/u, '');
        div.className = `poe-toast ${cls}`;
        div.textContent = `${icon} ${cleanText}`;
        this.toastStackEl.appendChild(div);
        this.toastEls.set(t.id, div);
      }
    }
    for (const [id, el] of this.toastEls) {
      if (!activeIds.has(id)) {
        el.remove();
        this.toastEls.delete(id);
      }
    }
  }

  private renderTitleOverlay(): void {
    this.titleMountEl.innerHTML = '';
    if (!this.showTitle) return;

    const wrap = document.createElement('div');
    wrap.className = 'title-overlay';
    wrap.innerHTML = `
      <div class="title-card">
        <div class="title-kicker">POE · NOM-251-SSA1 · Flujo Guiado 05:00</div>
        <h1 class="title-main">La Barra Dorada</h1>
        <p class="title-desc">
          La cámara te acompaña paso a paso por 3 actos directos: toca o arrastra cada pieza y equipo
          cumpliendo higiene NOM-251, cadena PEPS, los 3 hornos autorizados y control de merma.
        </p>
        <div class="title-pillars">
          <div class="pillar-box">🧼 Acto 1<br/>NOM-251 y PEPS</div>
          <div class="pillar-box">🔥 Acto 2<br/>3 Hornos</div>
          <div class="pillar-box">🥐 Acto 3<br/>Rellenos y Merma</div>
        </div>
        <button class="btn-poe primary" id="btn-start-game" style="width:100%;min-height:54px;font-size:16px;">
          Comenzar Turno Matinal
        </button>
      </div>
    `;
    this.titleMountEl.appendChild(wrap);
    wrap.querySelector('#btn-start-game')?.addEventListener('click', () => {
      this.actions.onStartFromTitle();
    });
  }

  private projectToScreen(worldPos: THREE.Vector3): { x: number; y: number; inFront: boolean } {
    const w = window.innerWidth;
    const h = window.innerHeight;
    this.projVec.copy(worldPos).project(this.sceneManager.camera);
    const inFront = this.projVec.z >= -1 && this.projVec.z <= 1;
    return {
      x: (this.projVec.x * 0.5 + 0.5) * w,
      y: (-this.projVec.y * 0.5 + 0.5) * h,
      inFront,
    };
  }

  render(snap: POESnapshot): void {
    this.lastSnapshot = snap;
    this.renderToasts();

    // Auto-cerrar micro-popovers obsoletos cuando el paso avanza o se completa su objetivo
    if (this.activePopover === 'locker') {
      const j = snap.hygiene.jewelryRemoved;
      const done = j.reloj && j.anillo && j.pulsera && snap.hygiene.cofiaEquipped && snap.hygiene.cubrebocasEquipped && snap.hygiene.uniformeLimpioConfirmed;
      if (done || snap.step !== '1A_higiene') this.closePopover();
    } else if (this.activePopover === 'cold_fridge' && (snap.coldStorage.pepsExtractedCorrectly || snap.step !== '1C_almacen_peps')) {
      this.closePopover();
    } else if (this.activePopover === 'cold_freezer' && (snap.coldStorage.pepsRotatedCorrectly || snap.step !== '1C_almacen_peps')) {
      this.closePopover();
    } else if (
      (this.activePopover === 'oven_convection' ||
        this.activePopover === 'oven_rapid' ||
        this.activePopover === 'oven_toaster') &&
      snap.cameraZone !== 'hornos'
    ) {
      this.closePopover();
    }

    if (snap.step === 'resumen') {
      this.closePopover();
    }

    const remainingS = Math.max(0, PHASE_TIMINGS.MAX_VALID_DURATION_S - snap.elapsedS);
    const overtimeS = snap.overtimeActive
      ? Math.max(1, Math.floor(snap.elapsedS - PHASE_TIMINGS.MAX_VALID_DURATION_S))
      : 0;
    const clockDisplay = snap.overtimeActive ? `+${formatClock(overtimeS)}` : formatClock(remainingS);
    const uiHash = JSON.stringify({
      t: this.showTitle,
      act: snap.act,
      step: snap.step,
      done: snap.completedMilestones,
      clk: clockDisplay,
      ov: snap.overtimeActive,
      hc: snap.hygiene.hygieneClean,
      ut: snap.hygiene.utensilEquipped,
      dt: snap.hygiene.dirtyTrayRemoved,
      ct: snap.hygiene.cleanTrayApproved,
      cr: snap.hygiene.cleanRackApproved,
      int: snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved,
      sc: snap.score.total,
      m: this.muted,
    });

    if (uiHash !== this.lastUiHash) {
      this.lastUiHash = uiHash;
      this.renderTopHud(snap, remainingS, clockDisplay);
      this.renderBottomHud(snap);
      if (snap.step === 'resumen') {
        this.renderSummaryOverlay(snap);
      } else if (!this.showTitle && this.titleMountEl.childElementCount > 0) {
        this.titleMountEl.innerHTML = '';
      }
    }

    const bubbleRect = this.updateCustomerBubble(snap);
    this.updateWorldBadgesAndGuides(snap, bubbleRect);

    if (this.activePopover) {
      const popHash = this.computePopoverHash(snap);
      if (popHash !== this.lastPopoverHash) {
        this.renderPopover();
      }
    }
  }

  private renderTopHud(snap: POESnapshot, remainingS: number, clockDisplay: string): void {
    const actLabel =
      snap.act === 'acto1'
        ? 'Acto 1'
        : snap.act === 'acto2'
          ? 'Acto 2'
          : snap.act === 'acto3'
            ? 'Acto 3'
            : 'Final';

    const pct = Math.min(100, Math.round((snap.completedMilestones / snap.totalMilestones) * 100));
    const starLeft = Math.max(12, Math.min(92, pct > 0 ? pct : 14));

    const hygieneStatus =
      snap.hygiene.interruptionTriggered && !snap.hygiene.interruptionResolved
        ? `<span class="status-pill danger">⚠ Re-lavar</span>`
        : snap.hygiene.hygieneClean
          ? `<span class="status-pill ok">✓ NOM-251 · ${
              snap.hygiene.utensilEquipped === 'guantes'
                ? 'Guantes'
                : snap.hygiene.utensilEquipped === 'pinzas'
                  ? 'Pinzas'
                  : 'Limpio'
            }</span>`
          : `<span class="status-pill warn">🧼 Higiene</span>`;

    // GDD v2: CERO barra Tocar/Pinzas/Sonda en esquina superior derecha; SOLO botón Mute 48x48dp!
    this.topHudEl.innerHTML = `
      <div class="hud-card hud-progress-card" data-testid="hud-progress">
        <div class="hud-progress-row">
          ${CROISSANT_SVG}
          <div class="hud-progress-titles">
            <div class="hud-progress-label">
              <span>Comandas</span>
              <span class="hud-phase-chip" data-testid="act-chip">${actLabel}</span>
            </div>
            <div class="hud-counter-clock-row">
              <span class="hud-progress-count" data-testid="order-counter">${snap.completedMilestones} / ${snap.totalMilestones}</span>
              <span class="hud-clock-badge mono ${remainingS <= 45 || snap.overtimeActive ? 'urgent' : ''}" data-testid="shift-clock">
                ${clockDisplay}
              </span>
            </div>
          </div>
        </div>
        <div class="hud-bar-track">
          <div class="hud-bar-fill" style="width:${Math.max(8, pct)}%;"></div>
          <div style="position:absolute;left:${starLeft}%;top:50%;">${STAR_SVG}</div>
        </div>
        <div class="hud-hygiene-strip">
          ${hygieneStatus}
          <span class="mono hud-score-num" data-testid="hud-score">${snap.score.total} pts</span>
        </div>
      </div>

      <div class="hud-right-wrap">
        <button class="icon-round-btn" id="btn-mute" aria-label="${this.muted ? 'Activar sonido' : 'Silenciar sonido'}" title="Sonido">
          ${this.muted ? '🔇' : '🔊'}
        </button>
      </div>
    `;

    this.topHudEl.querySelector('#btn-mute')?.addEventListener('click', () => {
      this.muted = this.actions.onToggleMute();
      this.lastUiHash = '';
      if (this.lastSnapshot) this.render(this.lastSnapshot);
    });
  }

  private renderBottomHud(snap: POESnapshot): void {
    if (this.showTitle || snap.step === 'resumen') {
      this.bottomHudEl.innerHTML = '';
      return;
    }
    const meta = STEP_METADATA[snap.step];
    let hintText = meta.hint;
    if (snap.step === '1B_superficies') {
      const pending: string[] = [];
      if (!snap.hygiene.dirtyTrayRemoved) pending.push('retira la charola sucia');
      if (!snap.hygiene.cleanTrayApproved && !snap.hygiene.cleanRackApproved) {
        pending.push('confirma la charola limpia y la rejilla');
      } else if (!snap.hygiene.cleanTrayApproved) {
        pending.push('confirma la charola limpia');
      } else if (!snap.hygiene.cleanRackApproved) {
        pending.push('confirma la rejilla limpia');
      }
      if (snap.hygiene.utensilEquipped === 'mano_desnuda') {
        pending.push('toma las pinzas');
      }
      if (pending.length > 0) {
        const joined =
          pending.length === 1
            ? pending[0]
            : `${pending.slice(0, -1).join(', ')} y ${pending[pending.length - 1]}`;
        hintText = `${joined.charAt(0).toUpperCase()}${joined.slice(1)}.`;
      }
    }
    // GDD v2: CERO pestañas Frío/Encimera/Hornos, CERO barra de botones rápida pesada; solo tarjeta breve de paso
    this.bottomHudEl.innerHTML = `
      <div class="hud-card order-dock" data-testid="step-card">
        <div class="order-header">
          <span class="order-title">${meta.title}</span>
          <span class="order-badge">${snap.cameraZone.replace('_', ' ')}</span>
        </div>
        <div class="order-step-hint">${hintText}</div>
      </div>
    `;
  }

  private updateCustomerBubble(
    snap: POESnapshot
  ): { left: number; right: number; top: number; bottom: number } | null {
    if (this.showTitle || snap.step === 'resumen' || !snap.customerBubble || this.activePopover !== null) {
      this.customerBubbleEl.style.display = 'none';
      return null;
    }

    const w = window.innerWidth;
    const h = window.innerHeight;
    const isNarrow = w < 640;

    const text = `💬 «${snap.customerBubble}»`;
    if (this.customerBubbleEl.textContent !== text) {
      this.customerBubbleEl.textContent = text;
    }
    this.customerBubbleEl.style.display = 'block';

    const bw = Math.max(170, this.customerBubbleEl.offsetWidth || 220);
    const bh = Math.max(36, this.customerBubbleEl.offsetHeight || 46);
    const halfW = bw * 0.5;

    const progRect = this.topHudEl.querySelector('.hud-progress-card')?.getBoundingClientRect() ?? null;
    const toastEl = this.toastStackEl.firstElementChild as HTMLElement | null;
    const toastRect = toastEl ? toastEl.getBoundingClientRect() : null;

    const safeTopBase = isNarrow
      ? Math.max(progRect ? progRect.bottom + 8 : 108, toastRect ? toastRect.bottom + 8 : 108)
      : toastRect
        ? toastRect.bottom + 10
        : 18;

    const custAnchor = this.kitchen.anchors.get('customer');
    let bx = w * 0.5;
    let by = safeTopBase;

    if (!isNarrow && custAnchor) {
      const p = this.projectToScreen(custAnchor);
      if (p.inFront && p.x >= 40 && p.x <= w - 40) {
        bx = p.x;
        by = THREE.MathUtils.clamp(p.y - bh, safeTopBase, Math.max(safeTopBase, h * 0.24));
      }
    }

    // Nunca invadir la tarjeta de progreso superior izquierda ni el toast activo
    if (progRect && by < progRect.bottom + 8) {
      if (isNarrow) {
        by = Math.max(by, progRect.bottom + 8);
      } else {
        bx = Math.max(bx, progRect.right + halfW + 14);
      }
    }
    if (
      toastRect &&
      bx + halfW > toastRect.left - 8 &&
      bx - halfW < toastRect.right + 8 &&
      by < toastRect.bottom + 8
    ) {
      by = toastRect.bottom + 8;
    }

    const minX =
      !isNarrow && progRect && by < progRect.bottom + 8 ? progRect.right + halfW + 14 : halfW + 12;
    const maxX = by < 74 ? w - 72 - halfW : w - 12 - halfW;
    bx = THREE.MathUtils.clamp(bx, minX, Math.max(minX, maxX));

    this.customerBubbleEl.style.left = `${Math.round(bx)}px`;
    this.customerBubbleEl.style.top = `${Math.round(by)}px`;
    return {
      left: bx - halfW,
      right: bx + halfW,
      top: by,
      bottom: by + bh,
    };
  }

  private updateWorldBadgesAndGuides(
    snap: POESnapshot,
    bubbleRect: { left: number; right: number; top: number; bottom: number } | null
  ): void {
    if (this.showTitle || snap.step === 'resumen') {
      this.clearWorldLayer();
      return;
    }

    const specs: BadgeSpec[] = [];
    const anchor = (id: string) => this.kitchen.anchors.get(id);
    const piecePos = (id: string) => {
      const p = this.kitchen.getPieceWorldPos(id);
      return p ? p.add(new THREE.Vector3(0, 0.11, 0)) : null;
    };

    const j = snap.hygiene.jewelryRemoved;
    const lockerDone =
      j.reloj &&
      j.anillo &&
      j.pulsera &&
      snap.hygiene.cofiaEquipped &&
      snap.hygiene.cubrebocasEquipped &&
      snap.hygiene.uniformeLimpioConfirmed;

    // 1. Construir worldBadges contextuales breves (<= 3-4 palabras) según el paso guiado actual
    switch (snap.step) {
      case '1A_higiene': {
        if (!lockerDone && anchor('locker')) {
          specs.push({
            key: 'locker',
            anchorPos: anchor('locker')!,
            text: '🚪 Joyas y EPP',
            cls: 'primary',
            testId: 'badge-locker',
            onClick: () => this.openPopover('locker'),
          });
        }
        if (!snap.hygiene.washCompleted && anchor('wash')) {
          specs.push({
            key: 'wash',
            anchorPos: anchor('wash')!,
            text: snap.hygiene.washProgress > 0 ? `🧼 ${Math.round(snap.hygiene.washProgress)} %` : '🧼 Mantener 2 s',
            cls: 'warn',
            testId: 'badge-wash',
            holdWash: true,
          });
        }
        if (snap.hygiene.utensilEquipped === 'mano_desnuda' && anchor('gloves')) {
          specs.push({
            key: 'gloves',
            anchorPos: anchor('gloves')!,
            text: '🧤 Guantes',
            cls: lockerDone && snap.hygiene.washCompleted ? 'primary' : 'default',
            testId: 'badge-gloves',
            onClick: () => this.actions.onEquipUtensil('guantes'),
          });
        }
        if (lockerDone && snap.hygiene.washCompleted && snap.hygiene.utensilEquipped === 'mano_desnuda' && anchor('wash')) {
          specs.push({
            key: 'to_tongs',
            anchorPos: anchor('wash')!.clone().add(new THREE.Vector3(0.26, 0.04, 0.10)),
            text: '🥢 Usar pinzas →',
            cls: 'ok',
            testId: 'badge-use-tongs',
            onClick: () => this.actions.onProceedToSurfacesForTongs(),
          });
        }
        break;
      }

      case '1B_superficies': {
        if (!snap.hygiene.dirtyTrayRemoved && anchor('dirty_tray')) {
          specs.push({
            key: 'dirty_tray',
            anchorPos: anchor('dirty_tray')!,
            text: '🗑 Retirar sucia',
            cls: 'danger',
            testId: 'badge-dirty-tray',
            onClick: () => this.actions.onRemoveDirtyTray(),
          });
        }
        if (!snap.hygiene.cleanTrayApproved && anchor('clean_tray')) {
          specs.push({
            key: 'clean_tray',
            anchorPos: anchor('clean_tray')!,
            text: '✓ Charola limpia',
            cls: 'primary',
            testId: 'badge-clean-tray',
            onClick: () => this.actions.onApproveSurface('charola'),
          });
        }
        if (!snap.hygiene.cleanRackApproved && anchor('rack')) {
          specs.push({
            key: 'clean_rack',
            anchorPos: anchor('rack')!,
            text: '✓ Rejilla limpia',
            cls: 'primary',
            testId: 'badge-clean-rack',
            onClick: () => this.actions.onApproveSurface('rejilla'),
          });
        }
        if (snap.hygiene.utensilEquipped === 'mano_desnuda' && anchor('tongs')) {
          specs.push({
            key: 'tongs',
            anchorPos: anchor('tongs')!,
            text: '🥢 Pinzas',
            cls: 'primary',
            testId: 'badge-tongs',
            onClick: () => this.actions.onEquipUtensil('pinzas'),
          });
        }
        break;
      }

      case '1C_almacen_peps': {
        const carga1 = snap.pieces.filter((p) => p.taskId === 2 && p.location !== 'merma');
        const freshCount = carga1.filter((p) => p.origin === 'fresco').length;
        const oldCount = carga1.filter((p) => p.origin === 'dia_anterior').length;
        const needVitrine = freshCount < 2 || oldCount < 1;

        if (!snap.vitrine.closedInitially && anchor('vitrine_door')) {
          specs.push({
            key: 'vitrine_close_init',
            anchorPos: anchor('vitrine_door')!,
            text: '🔒 Cerrar vitrina',
            cls: 'warn',
            testId: 'badge-vitrine-close',
            onClick: () => this.actions.onToggleVitrine(false),
          });
        } else if (needVitrine) {
          if (!snap.vitrine.isOpen && anchor('vitrine_door')) {
            specs.push({
              key: 'vitrine_open',
              anchorPos: anchor('vitrine_door')!,
              text: '🥐 Abrir vitrina',
              cls: 'primary',
              testId: 'badge-vitrine-open',
              onClick: () => this.actions.onToggleVitrine(true),
            });
          } else {
            if (freshCount < 2 && anchor('vitrine_shelf_fresh')) {
              specs.push({
                key: 'shelf_fresh',
                anchorPos: anchor('vitrine_shelf_fresh')!,
                text: `🥐 Fresco (${freshCount}/2)`,
                cls: 'primary',
                testId: 'badge-shelf-fresh',
                onClick: () => this.actions.onExtractVitrine('superior_fresco'),
              });
            }
            if (oldCount < 1 && anchor('vitrine_shelf_old')) {
              specs.push({
                key: 'shelf_old',
                anchorPos: anchor('vitrine_shelf_old')!,
                text: `🥐 Ayer (${oldCount}/1)`,
                cls: 'warn',
                testId: 'badge-shelf-old',
                onClick: () => this.actions.onExtractVitrine('inferior_ayer'),
              });
            }
          }
        }

        if (!snap.coldStorage.pepsExtractedCorrectly && anchor('cold_fridge')) {
          specs.push({
            key: 'cold_fridge',
            anchorPos: anchor('cold_fridge')!,
            text: '❄ 2 °C · PEPS',
            cls: 'primary',
            testId: 'badge-cold-fridge',
            onClick: () => this.openPopover('cold_fridge'),
          });
        }
        if (!snap.coldStorage.pepsRotatedCorrectly && anchor('cold_freezer')) {
          specs.push({
            key: 'cold_freezer',
            anchorPos: anchor('cold_freezer')!,
            text: '🧊 -18 °C · Rotar',
            cls: 'primary',
            testId: 'badge-cold-freezer',
            onClick: () => this.openPopover('cold_freezer'),
          });
        }
        break;
      }

      case '1D_charola_atomizado': {
        if (anchor('clean_tray')) {
          specs.push({
            key: 'spacing',
            anchorPos: anchor('clean_tray')!.clone().add(new THREE.Vector3(-0.08, 0.05, -0.06)),
            text: snap.traySpacing.valid ? '3 cm ✓' : '⚠ Gap < 3 cm',
            cls: snap.traySpacing.valid ? 'ok' : 'danger',
            testId: 'badge-spacing',
          });
        }
        const dayOld = snap.pieces.find((p) => p.location === 'charola' && p.origin === 'dia_anterior');
        if (dayOld && dayOld.atomizerSprays < 2) {
          const pos = piecePos(dayOld.id) ?? anchor('spray');
          if (pos) {
            specs.push({
              key: 'spray_day_old',
              anchorPos: pos,
              text: dayOld.atomizerSprays === 0 ? '💧 Atomizar Ayer' : '💧 Atomizado ✓',
              cls: dayOld.atomizerSprays === 0 ? 'warn' : 'ok',
              testId: 'badge-spray',
              onClick: () => this.actions.onSprayDayOld(),
            });
          }
        }
        if (snap.traySpacing.valid && anchor('clean_tray')) {
          const sprayed = !dayOld || dayOld.atomizerSprays >= 1;
          specs.push({
            key: 'go_ovens',
            anchorPos: anchor('clean_tray')!.clone().add(new THREE.Vector3(0.06, 0.05, 0.10)),
            text: '🔥 Ir a Hornos →',
            cls: sprayed ? 'primary' : 'default',
            testId: 'badge-go-ovens',
            onClick: () => this.actions.onProceedToAct2(),
          });
        }
        break;
      }

      case '2A_conveccion_amb':
      case '2A_conveccion_refrig':
      case '3A_hornear_solo_pan':
      case '3B_hornear_fundente': {
        const convSlot = snap.ovenSlots.find((s) => s.equipment === 'conveccion' && !s.completed);
        if (anchor('oven_convection')) {
          if (convSlot) {
            const rem = Math.max(0, Math.ceil(convSlot.targetPoeS - convSlot.poeElapsedS));
            specs.push({
              key: 'oven_conv_run',
              anchorPos: anchor('oven_convection')!,
              text: `🔥 ${formatClock(rem)}`,
              cls: 'warn',
              testId: 'badge-oven-conv-run',
            });
            if (snap.step === '3B_hornear_fundente' && convSlot.pieceIds[0]) {
              specs.push({
                key: 'pull_early',
                anchorPos: anchor('oven_convection')!.clone().add(new THREE.Vector3(0, -0.18, 0.14)),
                text: '↗ Sacar antes',
                cls: 'default',
                testId: 'badge-pull-early',
                onClick: () => this.actions.onPullEarly(convSlot.pieceIds[0]),
              });
            }
          } else {
            specs.push({
              key: 'oven_conv_cfg',
              anchorPos: anchor('oven_convection')!,
              text: '🔥 Convección',
              cls: 'primary',
              testId: 'badge-oven-convection',
              onClick: () => this.openPopover('oven_convection'),
            });
          }
        }
        break;
      }

      case '2A_reposo_amb':
      case '2A_reposo_refrig': {
        const taskId = snap.step === '2A_reposo_amb' ? 2 : 3;
        const pieces = snap.pieces.filter((p) => p.taskId === taskId && p.location !== 'merma');
        const resting = snap.rackSlots.find((r) => pieces.some((p) => p.id === r.pieceId));
        const allRested = pieces.length > 0 && pieces.every((p) => p.restedOnRack);

        if (anchor('rack')) {
          if (resting) {
            const rem = Math.max(0, Math.ceil(resting.targetPoeS - resting.poeElapsedS));
            specs.push({
              key: 'rack_rest',
              anchorPos: anchor('rack')!,
              text: `🕒 Rejilla ${formatClock(rem)}`,
              cls: 'ok',
              testId: 'badge-rack-timer',
            });
          } else if (allRested) {
            specs.push({
              key: 'rack_serve',
              anchorPos: anchor('rack')!,
              text: '🍽 Servir Carga ✓',
              cls: 'primary',
              testId: 'badge-serve-rack',
              onClick: () => this.actions.onServeCurrent(),
            });
          } else {
            specs.push({
              key: 'rack_move',
              anchorPos: anchor('rack')!,
              text: '🕒 Reposar 1 min',
              cls: 'primary',
              testId: 'badge-move-rack',
              onClick: () => this.actions.onMoveToRack(),
            });
          }
        }
        break;
      }

      case '2B_horno_rapido': {
        const p4 = snap.pieces.find((p) => p.taskId === 4 && p.location !== 'merma');
        const rapidSlot = snap.ovenSlots.find((s) => s.equipment === 'horno_rapido' && !s.completed);
        const microSlot = snap.ovenSlots.find((s) => s.equipment === 'microondas' && !s.completed);

        if (p4 && p4.location === 'esperando_merma') {
          const pos = piecePos(p4.id) ?? anchor('oven_rapid');
          if (pos) {
            specs.push({
              key: 'waste_soggy',
              anchorPos: pos,
              text: '🗑 Merma gomoso',
              cls: 'danger',
              testId: 'badge-waste-soggy',
              onClick: () => this.actions.onConfirmWaste(p4.id),
            });
          }
        } else if (p4 && p4.hasCompletedThermalCycle && !p4.rapidWarmCenterChecked) {
          const pos = piecePos(p4.id) ?? anchor('oven_rapid');
          if (pos) {
            specs.push({
              key: 'rapid_warm',
              anchorPos: pos,
              text: '🌡 Centro tibio ✓',
              cls: 'primary',
              testId: 'badge-rapid-warm',
              onClick: () => this.actions.onVerifyRapidWarm(),
            });
          }
        } else {
          if (anchor('oven_rapid')) {
            if (rapidSlot) {
              const rem = Math.max(0, Math.ceil(rapidSlot.targetPoeS - rapidSlot.poeElapsedS));
              specs.push({
                key: 'rapid_run',
                anchorPos: anchor('oven_rapid')!,
                text: `⚡ Rápido 00:${String(rem).padStart(2, '0')}`,
                cls: 'warn',
                testId: 'badge-rapid-run',
              });
            } else {
              specs.push({
                key: 'rapid_cfg',
                anchorPos: anchor('oven_rapid')!,
                text: '⚡ Horno Rápido',
                cls: 'primary',
                testId: 'badge-oven-rapid',
                onClick: () => this.openPopover('oven_rapid'),
              });
            }
          }
          // Microondas trampa: badge neutro/tentador '⚡ Atajo 15 s' SIN revelar ForbiddenBadge hasta fallo (GDD v2 §4.2)
          if (anchor('microwave')) {
            if (microSlot) {
              const rem = Math.max(0, Math.ceil(microSlot.targetPoeS - microSlot.poeElapsedS));
              specs.push({
                key: 'micro_run',
                anchorPos: anchor('microwave')!,
                text: `⚡ 00:${String(rem).padStart(2, '0')}`,
                cls: 'danger',
                testId: 'badge-micro-run',
              });
            } else if (!snap.forbiddenBadgeRevealed) {
              specs.push({
                key: 'micro_trap',
                anchorPos: anchor('microwave')!,
                text: '⚡ Atajo 15 s',
                cls: 'neutral-trap',
                testId: 'badge-microwave-trap',
                onClick: () => this.actions.onTriggerMicrowaveTrap(),
              });
            } else {
              specs.push({
                key: 'micro_forbid',
                anchorPos: anchor('microwave')!,
                text: '⊘ Prohibido',
                cls: 'danger',
                testId: 'badge-microwave-forbidden',
              });
            }
          }
        }
        break;
      }

      case '2C_tostador': {
        const p5 = snap.pieces.find((p) => p.taskId === 5 && p.location !== 'merma');
        const toastSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);

        if (p5 && p5.location === 'esperando_merma') {
          const pos = piecePos(p5.id) ?? anchor('oven_toaster');
          if (pos) {
            specs.push({
              key: 'waste_burnt',
              anchorPos: pos,
              text: '🗑 Merma quemado',
              cls: 'danger',
              testId: 'badge-waste-burnt',
              onClick: () => this.actions.onConfirmWaste(p5.id),
            });
          }
        } else if (p5 && p5.hasCompletedThermalCycle && !p5.burntTips) {
          const pos = piecePos(p5.id) ?? anchor('oven_toaster');
          if (pos) {
            specs.push({
              key: 'serve_toaster',
              anchorPos: pos,
              text: '🍽 Servir Tostador',
              cls: 'primary',
              testId: 'badge-serve-toaster',
              onClick: () => this.actions.onServeCurrent(),
            });
          }
        } else if (anchor('oven_toaster')) {
          if (toastSlot) {
            if (toastSlot.min3AlertTriggered && !toastSlot.min3Watched) {
              specs.push({
                key: 'toast_min3',
                anchorPos: anchor('oven_toaster')!,
                text: '⚠ Min 3 — Vigilar',
                cls: 'danger',
                testId: 'badge-toaster-min3',
                onClick: () => this.actions.onWatchToaster(toastSlot.id),
              });
            } else {
              const rem = Math.max(0, Math.ceil(toastSlot.targetPoeS - toastSlot.poeElapsedS));
              specs.push({
                key: 'toast_run',
                anchorPos: anchor('oven_toaster')!,
                text: toastSlot.min3Watched ? `✓ ${formatClock(rem)}` : `🔥 ${formatClock(rem)}`,
                cls: toastSlot.min3Watched ? 'ok' : 'warn',
                testId: 'badge-toaster-run',
              });
            }
          } else {
            specs.push({
              key: 'toast_cfg',
              anchorPos: anchor('oven_toaster')!,
              text: '🔥 Tostador 160°C',
              cls: 'primary',
              testId: 'badge-oven-toaster',
              onClick: () => this.openPopover('oven_toaster'),
            });
          }
        }
        break;
      }

      case '2D_interrupcion': {
        if (snap.hygiene.glovesDirtyAfterInterruption && anchor('gloves')) {
          specs.push({
            key: 'discard_gloves',
            anchorPos: anchor('gloves')!,
            text: '🗑 Desechar guantes',
            cls: 'danger',
            testId: 'badge-discard-gloves',
            onClick: () => this.actions.onDiscardGloves(),
          });
        } else if (!snap.hygiene.washCompleted && anchor('wash')) {
          specs.push({
            key: 'rewash',
            anchorPos: anchor('wash')!,
            text: snap.hygiene.washProgress > 0 ? `🧼 ${Math.round(snap.hygiene.washProgress)} %` : '🧼 Mantener 2 s',
            cls: 'danger',
            testId: 'badge-rewash',
            holdWash: true,
          });
        } else if (snap.hygiene.utensilEquipped === 'mano_desnuda' && anchor('gloves')) {
          specs.push({
            key: 'new_gloves',
            anchorPos: anchor('gloves')!,
            text: '🧤 Guantes nuevos',
            cls: 'primary',
            testId: 'badge-new-gloves',
            onClick: () => this.actions.onEquipUtensil('guantes'),
          });
        }
        break;
      }

      case '3A_corte_frio': {
        // Mostrar los 3 bowls desagrupados visibles (tocarlos antes de hornear dispara aviso POE)
        if (anchor('cold_bowl_ham')) {
          specs.push({
            key: 'bowl_ham',
            anchorPos: anchor('cold_bowl_ham')!,
            text: '🥩 Jamón',
            cls: 'default',
            testId: 'badge-bowl-ham',
            onClick: () => this.actions.onAddColdIngredient('ham'),
          });
        }
        if (anchor('cold_bowl_cheese')) {
          specs.push({
            key: 'bowl_cheese',
            anchorPos: anchor('cold_bowl_cheese')!,
            text: '🧀 Queso',
            cls: 'default',
            testId: 'badge-bowl-cheese',
            onClick: () => this.actions.onAddColdIngredient('cheese'),
          });
        }
        if (anchor('cold_bowl_salad')) {
          specs.push({
            key: 'bowl_salad',
            anchorPos: anchor('cold_bowl_salad')!,
            text: '🥗 Ensalada',
            cls: 'default',
            testId: 'badge-bowl-salad',
            onClick: () => this.actions.onAddColdIngredient('salad'),
          });
        }
        break;
      }

      case '3A_montar_frio': {
        const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
        const hasHam = Boolean(p6?.coldIngredientsAdded.includes('ham'));
        const hasCheese = Boolean(p6?.coldIngredientsAdded.includes('cheese'));
        const hasSalad = Boolean(p6?.coldIngredientsAdded.includes('salad'));

        if (anchor('cold_bowl_ham')) {
          specs.push({
            key: 'bowl_ham',
            anchorPos: anchor('cold_bowl_ham')!,
            text: hasHam ? '✓ Jamón' : '🥩 Jamón',
            cls: hasHam ? 'ok' : 'primary',
            testId: 'badge-bowl-ham',
            onClick: () => this.actions.onAddColdIngredient('ham'),
          });
        }
        if (anchor('cold_bowl_cheese')) {
          specs.push({
            key: 'bowl_cheese',
            anchorPos: anchor('cold_bowl_cheese')!,
            text: hasCheese ? '✓ Queso' : '🧀 Queso',
            cls: hasCheese ? 'ok' : 'primary',
            testId: 'badge-bowl-cheese',
            onClick: () => this.actions.onAddColdIngredient('cheese'),
          });
        }
        if (anchor('cold_bowl_salad')) {
          specs.push({
            key: 'bowl_salad',
            anchorPos: anchor('cold_bowl_salad')!,
            text: hasSalad ? '✓ Ensalada' : '🥗 Ensalada',
            cls: hasSalad ? 'ok' : 'default',
            testId: 'badge-bowl-salad',
            onClick: () => this.actions.onAddColdIngredient('salad'),
          });
        }
        if (p6?.coldFillingAdded && anchor('plate')) {
          specs.push({
            key: 'plate_cold',
            anchorPos: anchor('plate')!,
            text: '🍽 Emplatar ✓',
            cls: 'primary',
            testId: 'badge-plate-cold',
            onClick: () => this.actions.onServeCurrent(),
          });
        }
        break;
      }

      case '3B_preparar_fundente': {
        const p7 = snap.pieces.find((p) => p.taskId === 7 && p.location !== 'merma');
        const labelMap = {
          queso_gratinar: '🧀 Añadir queso gratinar',
          chocolate: '🍫 Añadir chocolate',
          almendra: '🌰 Añadir almendra',
        };
        const pos = (p7 && piecePos(p7.id)) ?? anchor('cutting_board');
        if (pos) {
          specs.push({
            key: 'add_melting',
            anchorPos: pos,
            text: labelMap[snap.requestedMeltingFilling],
            cls: 'primary',
            testId: 'badge-add-melting',
            onClick: () => this.actions.onAddMeltingFilling(),
          });
        }
        break;
      }

      case '3B_sonda_fundente': {
        const p7 = snap.pieces.find((p) => p.taskId === 7 && p.location !== 'merma');
        const pos = (p7 && piecePos(p7.id)) ?? anchor('probe');
        if (p7 && (!p7.probeMeasured || p7.internalTempC < 65) && pos) {
          specs.push({
            key: 'probe_measure',
            anchorPos: pos,
            text: '🌡 Medir (>= 65°C)',
            cls: 'primary',
            testId: 'badge-probe',
            onClick: () => this.actions.onProbeMelting(),
          });
        } else if (p7 && p7.probeMeasured && p7.internalTempC >= 65) {
          if (pos) {
            specs.push({
              key: 'probe_ok',
              anchorPos: pos,
              text: `${p7.internalTempC.toFixed(1)} °C ✓`,
              cls: 'ok',
              testId: 'badge-probe-ok',
            });
          }
          if (anchor('plate')) {
            specs.push({
              key: 'plate_melt',
              anchorPos: anchor('plate')!,
              text: '🍽 Emplatar ✓',
              cls: 'primary',
              testId: 'badge-plate-melting',
              onClick: () => this.actions.onServeCurrent(),
            });
          }
        }
        break;
      }

      case '3C_cierre_merma': {
        const pA = snap.pieces.find((p) => p.auditId === 'pieza_a');
        const pB = snap.pieces.find((p) => p.auditId === 'pieza_b');

        if (pA && !snap.audit.piezaAApproved) {
          const posA = piecePos(pA.id) ?? anchor('clean_tray');
          if (posA) {
            specs.push({
              key: 'audit_a',
              anchorPos: posA,
              text: snap.audit.piezaAInspected ? '✓ Aprobar calidad' : '🔍 Pieza A · 4 min',
              cls: snap.audit.piezaAInspected ? 'ok' : 'primary',
              testId: 'badge-audit-a',
              onClick: () =>
                snap.audit.piezaAInspected ? this.actions.onApproveAuditA() : this.actions.onInspectAuditA(),
            });
          }
        }
        if (pB && !snap.audit.piezaBWasteLogged) {
          if (!snap.audit.piezaBInBin) {
            const posB = piecePos(pB.id);
            if (posB) {
              specs.push({
                key: 'audit_b',
                anchorPos: posB,
                text: '⏱ 18 min (> 15 min)',
                cls: 'warn',
                testId: 'badge-audit-b',
                onClick: () => this.actions.onMoveAuditBToBin(),
              });
            }
            if (anchor('waste_bin')) {
              specs.push({
                key: 'waste_bin_drop',
                anchorPos: anchor('waste_bin')!,
                text: '🗑 Merma > 15m',
                cls: 'danger',
                testId: 'badge-waste-bin',
                onClick: () => this.actions.onMoveAuditBToBin(),
              });
            }
          } else if (anchor('waste_bin')) {
            specs.push({
              key: 'confirm_waste_b',
              anchorPos: anchor('waste_bin')!,
              text: '📋 Registrar Merma (> 15 min)',
              cls: 'danger',
              testId: 'badge-confirm-waste-b',
              onClick: () => this.actions.onConfirmWaste('pieza_b'),
            });
          }
        }
        break;
      }
    }

    // 2. Proyectar y resolver anticolisión en pantalla dentro del área segura (sin tapar HUD, toast ni burbuja)
    const w = window.innerWidth;
    const h = window.innerHeight;
    const isNarrow = w < 640;
    const progRect = this.topHudEl.querySelector('.hud-progress-card')?.getBoundingClientRect() ?? null;
    const toastEl = this.toastStackEl.firstElementChild as HTMLElement | null;
    const toastRect = toastEl ? toastEl.getBoundingClientRect() : null;
    const bottomRect = this.bottomHudEl.querySelector('.order-dock')?.getBoundingClientRect() ?? null;

    const minY = isNarrow
      ? Math.max(156, (toastRect ? toastRect.bottom : progRect ? progRect.bottom : 104) + 58)
      : Math.max(124, toastRect ? toastRect.bottom + 58 : 124);
    const maxY = bottomRect ? Math.max(minY + 40, bottomRect.top - 10) : h - 104;
    const placed: Array<{ spec: BadgeSpec; x: number; y: number }> = [];

    const hitsBubble = (x: number, y: number): boolean => {
      if (!bubbleRect) return false;
      return (
        x + 86 > bubbleRect.left - 8 &&
        x - 86 < bubbleRect.right + 8 &&
        y > bubbleRect.top - 8 &&
        y - 52 < bubbleRect.bottom + 8
      );
    };

    for (const spec of specs) {
      const p = this.projectToScreen(spec.anchorPos);
      if (!p.inFront) continue;
      let sx = THREE.MathUtils.clamp(p.x, 86, w - 86);
      let sy = THREE.MathUtils.clamp(p.y, minY, maxY);

      if (progRect && sy - 52 < progRect.bottom + 8 && sx - 86 < progRect.right + 8) {
        if (isNarrow) sy = Math.min(maxY, Math.max(sy, progRect.bottom + 58));
        else sx = Math.min(w - 86, progRect.right + 96);
      }

      if (bubbleRect && hitsBubble(sx, sy)) {
        sy = THREE.MathUtils.clamp(bubbleRect.bottom + 62, minY, maxY);
      }

      // Evitar solape entre dos badges cercanos (hasta 2 pasadas, respetando burbuja)
      for (let pass = 0; pass < 2; pass++) {
        for (const prev of placed) {
          if (Math.abs(prev.x - sx) < 134 && Math.abs(prev.y - sy) < 54) {
            const upY = THREE.MathUtils.clamp(prev.y - 56, minY, maxY);
            const downY = THREE.MathUtils.clamp(prev.y + 56, minY, maxY);
            if (!hitsBubble(sx, upY) && Math.abs(prev.y - upY) >= 50) {
              sy = upY;
            } else {
              sy = downY;
            }
          }
        }
      }
      placed.push({ spec, x: sx, y: sy });
    }

    const activeKeys = new Set<string>();
    for (const item of placed) {
      const { spec, x, y } = item;
      activeKeys.add(spec.key);
      let entry = this.badgeNodes.get(spec.key);
      if (!entry) {
        const el = document.createElement('button');
        el.type = 'button';
        el.className = 'world-badge';
        const nodeRef = { el, onClick: spec.onClick, holdWash: Boolean(spec.holdWash) };

        el.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!nodeRef.holdWash) nodeRef.onClick?.();
        });
        el.addEventListener('pointerdown', (e) => {
          if (!nodeRef.holdWash) return;
          e.stopPropagation();
          el.setPointerCapture(e.pointerId);
          this.actions.onWashHoldStart();
        });
        const endHold = (e: PointerEvent) => {
          if (!nodeRef.holdWash) return;
          e.stopPropagation();
          this.actions.onWashHoldEnd();
        };
        el.addEventListener('pointerup', endHold);
        el.addEventListener('pointercancel', endHold);

        this.worldBadgesEl.appendChild(el);
        entry = nodeRef;
        this.badgeNodes.set(spec.key, entry);
      }

      entry.onClick = spec.onClick;
      entry.holdWash = Boolean(spec.holdWash);
      if (spec.testId) entry.el.dataset.testid = spec.testId;
      const cls = `world-badge ${spec.cls === 'default' ? '' : spec.cls}`;
      if (entry.el.className !== cls) entry.el.className = cls;
      if (entry.el.textContent !== spec.text) entry.el.textContent = spec.text;
      entry.el.style.left = `${Math.round(x)}px`;
      entry.el.style.top = `${Math.round(y)}px`;
    }

    for (const [k, entry] of this.badgeNodes) {
      if (!activeKeys.has(k)) {
        entry.el.remove();
        this.badgeNodes.delete(k);
      }
    }

    // 3. Barra diegética de lavado clínico (0-50 % Palmas / 50-100 % Antebrazos) sobre WashStation
    const showWashBar =
      (snap.step === '1A_higiene' || snap.step === '2D_interrupcion') &&
      !snap.hygiene.washCompleted &&
      !snap.hygiene.glovesDirtyAfterInterruption;

    if (showWashBar && anchor('wash')) {
      const p = this.projectToScreen(anchor('wash')!);
      if (!this.washBarEl) {
        this.washBarEl = document.createElement('div');
        this.washBarEl.className = 'world-wash-bar';
        this.washBarEl.innerHTML = `
          <div class="wash-bar-dual">
            <div class="wash-bar-fill" style="width:0%"></div>
            <div class="wash-bar-mid"></div>
          </div>
          <div class="wash-bar-labels">
            <span>Palmas 50%</span>
            <span>Antebrazos 100%</span>
          </div>
        `;
        this.worldBadgesEl.appendChild(this.washBarEl);
      }
      const fill = this.washBarEl.querySelector('.wash-bar-fill') as HTMLDivElement;
      if (fill) fill.style.width = `${Math.round(snap.hygiene.washProgress)}%`;
      this.washBarEl.style.left = `${Math.round(THREE.MathUtils.clamp(p.x, 96, w - 96))}px`;
      this.washBarEl.style.top = `${Math.round(THREE.MathUtils.clamp(p.y + 4, minY, maxY))}px`;
    } else if (this.washBarEl) {
      this.washBarEl.remove();
      this.washBarEl = null;
    }

    // 4. Guía interactiva de swipe horizontal en 3A_corte_frio (sobre tabla de corte)
    const p6 = snap.pieces.find((p) => p.taskId === 6 && p.location !== 'merma');
    if (snap.step === '3A_corte_frio' && p6 && anchor('cutting_board')) {
      const p = this.projectToScreen(anchor('cutting_board')!);
      if (!this.swipePadEl) {
        const pad = document.createElement('div');
        pad.className = 'world-swipe-pad';
        pad.dataset.testid = 'swipe-cut-pad';
        pad.textContent = '🔪 Desliza horizontal ↔';
        pad.addEventListener('pointerdown', (e) => {
          e.stopPropagation();
          this.swipeActive = true;
          this.swipeStartX = e.clientX;
          this.swipeStartY = e.clientY;
          pad.setPointerCapture(e.pointerId);
        });
        pad.addEventListener('pointerup', (e) => {
          if (!this.swipeActive) return;
          e.stopPropagation();
          this.swipeActive = false;
          const dx = e.clientX - this.swipeStartX;
          const dy = e.clientY - this.swipeStartY;
          const dist = Math.hypot(dx, dy);
          const activeP6 = this.lastSnapshot?.pieces.find((x) => x.taskId === 6 && x.location !== 'merma');
          if (!activeP6) return;
          if (dist >= 22) {
            let angle = (Math.atan2(dy, dx) * 180) / Math.PI;
            if (angle > 90) angle -= 180;
            if (angle < -90) angle += 180;
            this.actions.onSwipeCut(activeP6.id, Math.round(angle));
          }
        });
        this.worldBadgesEl.appendChild(pad);
        this.swipePadEl = pad;
      }
      this.swipePadEl.style.left = `${Math.round(THREE.MathUtils.clamp(p.x, 112, w - 112))}px`;
      this.swipePadEl.style.top = `${Math.round(THREE.MathUtils.clamp(p.y + 18, minY + 34, maxY - 10))}px`;
    } else if (this.swipePadEl) {
      this.swipePadEl.remove();
      this.swipePadEl = null;
    }
  }

  private clearWorldLayer(): void {
    for (const entry of this.badgeNodes.values()) entry.el.remove();
    this.badgeNodes.clear();
    if (this.washBarEl) {
      this.washBarEl.remove();
      this.washBarEl = null;
    }
    if (this.swipePadEl) {
      this.swipePadEl.remove();
      this.swipePadEl = null;
    }
  }

  /**
   * Renderiza SOLO uno de los 3 micro-popovers compactos permitidos (GDD v2 §1.2):
   * 1) HygieneLocker (2 botones)
   * 2) cold_unit.glb PEPS (2 lotes)
   * 3) LCD de los 3 hornos autorizados (<= 3 grupos táctiles + Hornear)
   */
  private renderPopover(): void {
    this.popoverMountEl.innerHTML = '';
    const snap = this.lastSnapshot;
    if (!this.activePopover || !snap) return;
    this.lastPopoverHash = this.computePopoverHash(snap);

    const card = document.createElement('div');
    card.className = 'micro-popover';
    card.dataset.testid = `popover-${this.activePopover}`;

    // Posicionar flotando cerca de su estación 3D dentro de márgenes seguros (sin solapar HUD top ni bottom)
    const anchorMap: Record<NonNullable<MicroPopoverKind>, string> = {
      locker: 'locker',
      cold_fridge: 'cold_fridge',
      cold_freezer: 'cold_freezer',
      oven_convection: 'oven_convection',
      oven_rapid: 'oven_rapid',
      oven_toaster: 'oven_toaster',
    };
    const w = window.innerWidth;
    const h = window.innerHeight;
    const worldA = this.kitchen.anchors.get(anchorMap[this.activePopover]);
    const proj = worldA ? this.projectToScreen(worldA) : { x: w * 0.5, y: h * 0.45, inFront: true };

    const popW = Math.min(308, w - 24);
    const isOvenPop =
      this.activePopover === 'oven_convection' ||
      this.activePopover === 'oven_rapid' ||
      this.activePopover === 'oven_toaster';
    const estH = isOvenPop ? 248 : 220;
    const isPortraitView = w < 640;

    let left = Math.round(THREE.MathUtils.clamp(proj.x - popW * 0.5, 12, w - popW - 12));
    let top = Math.round(THREE.MathUtils.clamp(proj.y - 40, 118, Math.max(120, h - estH - 96)));
    if (isOvenPop) {
      if (isPortraitView) {
        // En 390x844 situar debajo de la encimera (y ~ 500..744) para dejar los 3 hornos 100 % visibles
        left = Math.round((w - popW) * 0.5);
        top = Math.round(THREE.MathUtils.clamp(h - estH - 100, 496, Math.max(496, h - estH - 94)));
      } else {
        // En 16:9 colocar arriba/izquierda compacto sin tapar los frentes de los hornos
        top = Math.round(THREE.MathUtils.clamp(proj.y - 60, 82, Math.max(84, h - estH - 100)));
      }
    }
    card.style.left = `${left}px`;
    card.style.top = `${top}px`;

    if (this.activePopover === 'locker') {
      const j = snap.hygiene.jewelryRemoved;
      const jewelryDone = j.reloj && j.anillo && j.pulsera;
      const ppeDone =
        snap.hygiene.cofiaEquipped &&
        snap.hygiene.cubrebocasEquipped &&
        snap.hygiene.uniformeLimpioConfirmed;

      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">🚪 Casillero NOM-251</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <button class="btn-poe ${jewelryDone ? 'ok' : 'primary'}" id="pop-jewelry">
          ${jewelryDone ? '✓' : '⌚'} Retirar reloj, anillo y pulsera
        </button>
        <button class="btn-poe ${ppeDone ? 'ok' : 'primary'}" id="pop-ppe">
          ${ppeDone ? '✓' : '🧢'} Cofia, cubrebocas y uniforme
        </button>
      `;
      card.querySelector('#pop-jewelry')?.addEventListener('click', () => this.actions.onRemoveAllJewelry());
      card.querySelector('#pop-ppe')?.addEventListener('click', () => this.actions.onEquipAllPPE());
    } else if (this.activePopover === 'cold_fridge') {
      const lotA = snap.coldStorage.lots.LOTE_A;
      const lotB = snap.coldStorage.lots.LOTE_B;
      // Estilo neutro en todos los lotes PEPS (no delatar la respuesta correcta)
      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">❄ Refrigeración 2 °C (0–4 °C)</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <button class="btn-poe" id="pop-lot-a" data-testid="btn-lot-a">
          📦 ${lotA.label} (${lotA.count} pz)
        </button>
        <button class="btn-poe" id="pop-lot-b" data-testid="btn-lot-b">
          📦 ${lotB.label} (${lotB.count} pz)
        </button>
      `;
      card.querySelector('#pop-lot-a')?.addEventListener('click', () => this.actions.onExtractCold('LOTE_A'));
      card.querySelector('#pop-lot-b')?.addEventListener('click', () => this.actions.onExtractCold('LOTE_B'));
    } else if (this.activePopover === 'cold_freezer') {
      const c1 = snap.coldStorage.lots.LOTE_C1;
      const c2 = snap.coldStorage.lots.LOTE_C2;
      // Estilo neutro en todos los lotes PEPS (no delatar la respuesta correcta)
      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">🧊 Congelación -18 °C (PEPS)</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <button class="btn-poe" id="pop-lot-c1" data-testid="btn-lot-c1">
          🔄 ${c1.label} → 0–4 °C
        </button>
        <button class="btn-poe" id="pop-lot-c2" data-testid="btn-lot-c2">
          🔄 ${c2.label} → 0–4 °C
        </button>
      `;
      card.querySelector('#pop-lot-c1')?.addEventListener('click', () => this.actions.onRotatePeps('LOTE_C1'));
      card.querySelector('#pop-lot-c2')?.addEventListener('click', () => this.actions.onRotatePeps('LOTE_C2'));
    } else if (this.activePopover === 'oven_convection') {
      const convPresets = [
        { id: 'conv_230', temp: 170, vent: 'media_baja' as VentilationLevel, durS: 150, line1: '170 °C · M-Baja', line2: '02:30 min' },
        { id: 'conv_330', temp: 170, vent: 'media_baja' as VentilationLevel, durS: 210, line1: '170 °C · M-Baja', line2: '03:30 min' },
        { id: 'conv_430', temp: 165, vent: 'media_baja' as VentilationLevel, durS: 270, line1: '165 °C · M-Baja', line2: '04:30 min' },
        { id: 'conv_530', temp: 170, vent: 'media_baja' as VentilationLevel, durS: 330, line1: '170 °C · M-Baja', line2: '05:30 min' },
      ];
      const chosen = convPresets.find((p) => p.id === this.selectedConvPreset) ?? null;
      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">🔥 Convección</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <div class="preset-grid-2">
          ${convPresets
            .map(
              (p) =>
                `<button class="chip-opt preset-btn ${this.selectedConvPreset === p.id ? 'selected' : ''}" data-conv-preset="${p.id}" data-testid="preset-${p.id}">
                  <span>${p.line1}</span>
                  <span class="mono preset-sub">${p.line2}</span>
                </button>`
            )
            .join('')}
        </div>
        <button class="btn-poe primary" id="pop-bake-conv" data-testid="btn-bake-conv" ${chosen ? '' : 'disabled'}>
          ${chosen ? '🔥 Hornear' : 'Elige un programa'}
        </button>
      `;
      card.querySelectorAll<HTMLButtonElement>('[data-conv-preset]').forEach((b) =>
        b.addEventListener('click', () => {
          this.selectedConvPreset = b.dataset.convPreset ?? null;
          this.lastPopoverHash = '';
          this.renderPopover();
        })
      );
      card.querySelector('#pop-bake-conv')?.addEventListener('click', () => {
        if (!chosen) return;
        this.actions.onStartBake({
          equipment: 'conveccion',
          params: { temperatureC: chosen.temp, ventilation: chosen.vent, poeDurationS: chosen.durS },
        });
        this.closePopover();
      });
    } else if (this.activePopover === 'oven_rapid') {
      const rapidPresets = [
        {
          id: 'rapid_man_40',
          label: 'Manual · 160 °C (50/40%) · 40 s',
          params: { presetPanaderia: false, temperatureC: 160, microwavePct: 50, hotAirPct: 40, poeDurationS: 40 },
        },
        {
          id: 'rapid_pan_40',
          label: 'Prog. Panadería · 180 °C (20/60%) · 40 s',
          params: { presetPanaderia: true, temperatureC: 180, microwavePct: 20, hotAirPct: 60, poeDurationS: 40 },
        },
        {
          id: 'rapid_pan_60',
          label: 'Prog. Panadería · 180 °C (20/60%) · 60 s',
          params: { presetPanaderia: true, temperatureC: 180, microwavePct: 20, hotAirPct: 60, poeDurationS: 60 },
        },
      ];
      const chosen = rapidPresets.find((p) => p.id === this.selectedRapidPreset) ?? null;
      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">⚡ Horno Rápido</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <div class="preset-stack">
          ${rapidPresets
            .map(
              (p) =>
                `<button class="chip-opt preset-row-btn ${this.selectedRapidPreset === p.id ? 'selected' : ''}" data-rapid-preset="${p.id}" data-testid="preset-${p.id}">
                  ${p.label}
                </button>`
            )
            .join('')}
        </div>
        <button class="btn-poe primary" id="pop-bake-rapid" data-testid="btn-bake-rapid" ${chosen ? '' : 'disabled'}>
          ${chosen ? '🔥 Hornear' : 'Elige un programa'}
        </button>
      `;
      card.querySelectorAll<HTMLButtonElement>('[data-rapid-preset]').forEach((b) =>
        b.addEventListener('click', () => {
          this.selectedRapidPreset = b.dataset.rapidPreset ?? null;
          this.lastPopoverHash = '';
          this.renderPopover();
        })
      );
      card.querySelector('#pop-bake-rapid')?.addEventListener('click', () => {
        if (!chosen) return;
        this.actions.onStartBake({ equipment: 'horno_rapido', params: chosen.params });
        this.closePopover();
      });
    } else if (this.activePopover === 'oven_toaster') {
      const toasterPresets = [
        { id: 'toast_160_200', label: '160 °C · 02:00 min', params: { temperatureC: 160, poeDurationS: 120 } },
        { id: 'toast_180_330', label: '180 °C · 03:30 min', params: { temperatureC: 180, poeDurationS: 210 } },
        { id: 'toast_160_330', label: '160 °C · 03:30 min', params: { temperatureC: 160, poeDurationS: 210 } },
      ];
      const chosen = toasterPresets.find((p) => p.id === this.selectedToasterPreset) ?? null;
      card.innerHTML = `
        <div class="popover-head">
          <h3 class="popover-title">🔥 Tostador / Air-Fryer</h3>
          <button class="popover-close" id="pop-close" aria-label="Cerrar">✕</button>
        </div>
        <div class="preset-stack">
          ${toasterPresets
            .map(
              (p) =>
                `<button class="chip-opt preset-row-btn mono ${this.selectedToasterPreset === p.id ? 'selected' : ''}" data-toaster-preset="${p.id}" data-testid="preset-${p.id}">
                  ${p.label}
                </button>`
            )
            .join('')}
        </div>
        <button class="btn-poe primary" id="pop-bake-toaster" data-testid="btn-bake-toaster" ${chosen ? '' : 'disabled'}>
          ${chosen ? '🔥 Hornear' : 'Elige un programa'}
        </button>
      `;
      card.querySelectorAll<HTMLButtonElement>('[data-toaster-preset]').forEach((b) =>
        b.addEventListener('click', () => {
          this.selectedToasterPreset = b.dataset.toasterPreset ?? null;
          this.lastPopoverHash = '';
          this.renderPopover();
        })
      );
      card.querySelector('#pop-bake-toaster')?.addEventListener('click', () => {
        if (!chosen) return;
        this.actions.onStartBake({ equipment: 'tostador', params: chosen.params });
        this.closePopover();
      });
    }

    card.querySelector('#pop-close')?.addEventListener('click', () => this.closePopover());
    this.popoverMountEl.appendChild(card);
  }

  private renderSummaryOverlay(snap: POESnapshot): void {
    const ev = snap.evaluation;
    const starsStr = '★'.repeat(ev.stars) + '☆'.repeat(3 - ev.stars);
    const rulesHtml =
      ev.failedRules.length > 0
        ? `<div class="failed-rules-box">
             <div>Reglas POE a reforzar:</div>
             <ul style="margin:5px 0 0 18px;padding:0;">
               ${ev.failedRules.map((r) => `<li>${r.message}</li>`).join('')}
             </ul>
           </div>`
        : `<div style="background:var(--green-bg);color:#1c5b38;padding:9px 12px;border-radius:12px;font-size:13px;font-weight:800;">
             ✓ 100 % cumplimiento POE NOM-251, PEPS, 3 hornos, rellenos y merma.
           </div>`;

    this.titleMountEl.innerHTML = `
      <div class="title-overlay" data-testid="summary-overlay">
        <div class="title-card">
          <div class="title-kicker">Evaluación Final POE · Turno Completado</div>
          <div class="stars-display" data-testid="final-stars">${starsStr}</div>
          <h2 class="title-main" data-testid="final-tier">${ev.tierLabel}</h2>
          <div class="mono" style="font-size:28px;font-weight:800;color:var(--gold-end);" data-testid="final-score">
            ${ev.score.total} / 1000 pts
          </div>
          <div class="score-breakdown">
            <span>Higiene NOM-251</span><span class="mono">${ev.score.nom251} / 200</span>
            <span>Precisión POE (PEPS, Hornos, Rellenos)</span><span class="mono">${ev.score.precisionPoe} / 500</span>
            <span>Calidad y Merma (&gt; 15 min)</span><span class="mono">${ev.score.calidadMerma} / 200</span>
            <span>Ritmo Operativo (4–6 min)</span><span class="mono">${ev.score.ritmo} / 100</span>
            <span>Tiempo total turno</span><span class="mono">${formatClock(snap.elapsedS)}</span>
          </div>
          ${rulesHtml}
          <button class="btn-poe primary" id="btn-restart-game" style="width:100%;min-height:52px;font-size:15.5px;">
            🔄 Repetir Turno
          </button>
        </div>
      </div>
    `;

    this.titleMountEl.querySelector('#btn-restart-game')?.addEventListener('click', () => {
      this.actions.onRestartGame();
    });
  }
}
