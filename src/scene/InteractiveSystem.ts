import * as THREE from 'three';
import { COUNTER_TOP_Y, type KitchenEnvironment } from './KitchenEnvironment';
import type { SceneManager } from './SceneManager';

export interface InteractionCallbacks {
  onTapStation: (stationId: string) => void;
  onTapPiece: (pieceId: string) => void;
  onDropPieceOnTray: (pieceId: string, localX: number, localZ: number) => void;
  onDropPieceOnStation: (pieceId: string, stationId: string) => void;
  onSwipeCutPiece: (pieceId: string, angleDeg: number) => void;
  onWashHoldStart: () => void;
  onWashHoldEnd: () => void;
  onDragToolToPiece: (toolStationId: string, pieceId: string | null) => void;
  canDragPiece: (pieceId: string) => boolean;
  shouldSwipeCutPiece: (pieceId: string) => boolean;
}

/**
 * Sistema de interacción directa contextual v2 (tocar, arrastrar, mantener en lavabo, swipe horizontal en corte).
 * CERO barra de herramientas, CERO paneo manual en 9:16 (arrastrar el fondo NO mueve la cámara).
 */
export class InteractiveSystem {
  private readonly canvas: HTMLCanvasElement;
  private readonly sceneManager: SceneManager;
  private readonly kitchen: KitchenEnvironment;
  private readonly callbacks: InteractionCallbacks;

  private readonly raycaster = new THREE.Raycaster();
  private readonly pointerNdc = new THREE.Vector2();
  private readonly counterPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -COUNTER_TOP_Y);
  private readonly intersectPoint = new THREE.Vector3();

  private activePointerId: number | null = null;
  private downX = 0;
  private downY = 0;
  private downHitId: string | null = null;
  private draggingPieceId: string | null = null;
  private swipingCutPieceId: string | null = null;
  private holdingWash = false;
  private draggingToolId: string | null = null;
  private movedDist = 0;

  constructor(
    canvas: HTMLCanvasElement,
    sceneManager: SceneManager,
    kitchen: KitchenEnvironment,
    callbacks: InteractionCallbacks
  ) {
    this.canvas = canvas;
    this.sceneManager = sceneManager;
    this.kitchen = kitchen;
    this.callbacks = callbacks;

    this.canvas.addEventListener('pointerdown', this.onPointerDown);
    window.addEventListener('pointermove', this.onPointerMove);
    window.addEventListener('pointerup', this.onPointerUp);
    window.addEventListener('pointercancel', this.onPointerCancel);
  }

  dispose(): void {
    this.canvas.removeEventListener('pointerdown', this.onPointerDown);
    window.removeEventListener('pointermove', this.onPointerMove);
    window.removeEventListener('pointerup', this.onPointerUp);
    window.removeEventListener('pointercancel', this.onPointerCancel);
  }

  private setNdc(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    this.pointerNdc.x = ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1;
    this.pointerNdc.y = -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1;
  }

  public raycastAt(clientX: number, clientY: number): string | null {
    this.setNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.sceneManager.camera);
    return this.resolveRay();
  }

  private resolveRay(): string | null {
    let bestId: string | null = null;
    let bestDist = Infinity;
    const hitPt = new THREE.Vector3();

    // 1. Mallas dinámicas visibles (piezas de croissant, charola sucia, puerta vitrina, utensilios)
    const hits = this.raycaster.intersectObjects(this.kitchen.interactiveObjects, true);
    for (const h of hits) {
      if (!h.object.visible) continue;
      let p: THREE.Object3D | null = h.object;
      let vis = true;
      while (p) {
        if (!p.visible) {
          vis = false;
          break;
        }
        p = p.parent;
      }
      if (!vis) continue;
      const id = h.object.userData.interactiveId as string | undefined;
      if (id && h.distance < bestDist) {
        bestDist = h.distance;
        bestId = id;
      }
    }

    // 2. Vitrina desagrupada (GDD v2 §6.1.B): cerrada -> 'vitrine_door'; abierta -> balda superior/inferior
    if (this.kitchen.vitrineOpenState) {
      for (const shelf of this.kitchen.vitrineShelfHitBoxes) {
        if (this.raycaster.ray.intersectBox(shelf.box, hitPt)) {
          const d = hitPt.distanceTo(this.raycaster.ray.origin);
          if (d < bestDist && !(bestId && bestId.startsWith('piece:'))) {
            bestDist = d;
            bestId = shelf.id;
          }
        }
      }
    } else if (this.kitchen.vitrineClosedBox) {
      if (this.raycaster.ray.intersectBox(this.kitchen.vitrineClosedBox, hitPt)) {
        const d = hitPt.distanceTo(this.raycaster.ray.origin);
        if (d < bestDist && !(bestId && bestId.startsWith('piece:'))) {
          bestDist = d;
          bestId = 'vitrine_door';
        }
      }
    }

    // 3. Hitboxes AABB individuales de estaciones fusionadas estáticamente (incluyendo ColdBowlHam/Cheese/Salad y WasteBin)
    // Si el rayo ya impactó directamente una malla 3D de croissant ('piece:*'), las estaciones debajo (charola/rejilla/plato/tabla) no deben robar el hit.
    if (!(bestId && bestId.startsWith('piece:'))) {
      for (const hb of this.kitchen.stationHitBoxes) {
        if (this.raycaster.ray.intersectBox(hb.box, hitPt)) {
          const d = hitPt.distanceTo(this.raycaster.ray.origin);
          if (d < bestDist) {
            bestDist = d;
            bestId = hb.id;
          }
        }
      }
    }

    return bestId;
  }

  private projectOntoCounter(clientX: number, clientY: number): THREE.Vector3 | null {
    this.setNdc(clientX, clientY);
    this.raycaster.setFromCamera(this.pointerNdc, this.sceneManager.camera);
    return this.raycaster.ray.intersectPlane(this.counterPlane, this.intersectPoint)
      ? this.intersectPoint.clone()
      : null;
  }

  private onPointerDown = (e: PointerEvent): void => {
    if (this.activePointerId !== null) return;
    this.activePointerId = e.pointerId;
    this.downX = e.clientX;
    this.downY = e.clientY;
    this.movedDist = 0;
    this.draggingPieceId = null;
    this.swipingCutPieceId = null;
    this.holdingWash = false;
    this.draggingToolId = null;

    const hitId = this.raycastAt(e.clientX, e.clientY);
    this.downHitId = hitId;

    if (!hitId) {
      // GDD v2: CERO paneo manual al arrastrar el fondo!
      return;
    }

    if (hitId === 'wash') {
      this.holdingWash = true;
      this.callbacks.onWashHoldStart();
      return;
    }

    if (hitId.startsWith('piece:')) {
      const pieceId = hitId.slice(6);
      if (this.callbacks.shouldSwipeCutPiece(pieceId)) {
        this.swipingCutPieceId = pieceId;
      } else if (this.callbacks.canDragPiece(pieceId)) {
        this.draggingPieceId = pieceId;
      }
      return;
    }

    if (
      hitId === 'spray' ||
      hitId === 'probe' ||
      hitId === 'cold_bowl_ham' ||
      hitId === 'cold_bowl_cheese' ||
      hitId === 'cold_bowl_salad'
    ) {
      this.draggingToolId = hitId;
    }
  };

  private onPointerMove = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    this.movedDist = Math.hypot(e.clientX - this.downX, e.clientY - this.downY);

    if (this.draggingPieceId && this.movedDist > 8) {
      const pt = this.projectOntoCounter(e.clientX, e.clientY);
      if (pt) {
        pt.x = THREE.MathUtils.clamp(pt.x, -1.0, 1.75);
        pt.z = THREE.MathUtils.clamp(pt.z, -0.28, 0.58);
        this.kitchen.setDraggingPiece(this.draggingPieceId, pt);
      }
    }
  };

  private clearInteractionState(): void {
    this.activePointerId = null;
    this.draggingPieceId = null;
    this.swipingCutPieceId = null;
    this.draggingToolId = null;
    this.downHitId = null;
    this.kitchen.setDraggingPiece(null);
  }

  private onPointerCancel = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;
    if (this.holdingWash) {
      this.holdingWash = false;
      this.callbacks.onWashHoldEnd();
    }
    this.clearInteractionState();
  };

  private onPointerUp = (e: PointerEvent): void => {
    if (this.activePointerId !== e.pointerId) return;

    const wasHoldingWash = this.holdingWash;
    const swipingPieceId = this.swipingCutPieceId;
    const toolId = this.draggingToolId;
    const pieceId = this.draggingPieceId;
    const hitId = this.downHitId;
    const moved = this.movedDist;

    this.holdingWash = false;
    this.clearInteractionState();

    if (wasHoldingWash) {
      this.callbacks.onWashHoldEnd();
      return;
    }

    // 1. Gesto swipe horizontal directo sobre croissant en tabla de corte (Acto 3)
    if (swipingPieceId && moved >= 24) {
      const dx = e.clientX - this.downX;
      const dy = e.clientY - this.downY;
      let angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
      if (angleDeg > 90) angleDeg -= 180;
      if (angleDeg < -90) angleDeg += 180;
      this.callbacks.onSwipeCutPiece(swipingPieceId, Math.round(angleDeg));
      return;
    }

    // 2. Arrastre de herramienta o bowl frío hacia una pieza
    if (toolId && moved >= 18) {
      const dropHit = this.raycastAt(e.clientX, e.clientY);
      const targetPieceId = dropHit?.startsWith('piece:') ? dropHit.slice(6) : null;
      this.callbacks.onDragToolToPiece(toolId, targetPieceId);
      return;
    }

    // 3. Arrastre de croissant hacia charola, rejilla, plato, cubo de merma u horno
    if (pieceId && moved > 12) {
      // Primero raycast directo sobre estación destino (hornos, microondas, waste_bin, rack, plate)
      const dropHit = this.raycastAt(e.clientX, e.clientY);
      if (
        dropHit === 'waste_bin' ||
        dropHit === 'rack' ||
        dropHit === 'plate' ||
        dropHit === 'oven_convection' ||
        dropHit === 'oven_rapid' ||
        dropHit === 'oven_toaster' ||
        dropHit === 'microwave'
      ) {
        this.callbacks.onDropPieceOnStation(pieceId, dropHit);
        return;
      }

      const pt = this.projectOntoCounter(e.clientX, e.clientY);
      if (pt) {
        // Comprobar cercanía a WasteBin (0.48, 0.54)
        if (Math.hypot(pt.x - this.kitchen.wasteBinPos.x, pt.z - this.kitchen.wasteBinPos.z) <= 0.24) {
          this.callbacks.onDropPieceOnStation(pieceId, 'waste_bin');
          return;
        }
        // Comprobar charola limpia
        const tc = this.kitchen.trayCenter;
        if (Math.abs(pt.x - tc.x) <= 0.22 && Math.abs(pt.z - tc.z) <= 0.17) {
          const lx = THREE.MathUtils.clamp(pt.x - tc.x, -0.16, 0.16);
          const lz = THREE.MathUtils.clamp(pt.z - tc.z, -0.11, 0.11);
          this.callbacks.onDropPieceOnTray(pieceId, lx, lz);
          return;
        }
        // Comprobar rejilla
        const rc = this.kitchen.rackCenter;
        if (Math.abs(pt.x - rc.x) <= 0.20 && Math.abs(pt.z - rc.z) <= 0.16) {
          this.callbacks.onDropPieceOnStation(pieceId, 'rack');
          return;
        }
        // Comprobar plato
        const pc = this.kitchen.plateCenter;
        if (Math.abs(pt.x - pc.x) <= 0.16 && Math.abs(pt.z - pc.z) <= 0.16) {
          this.callbacks.onDropPieceOnStation(pieceId, 'plate');
          return;
        }
        // Zona hornos derecha
        if (pt.x > 0.58) {
          this.callbacks.onDropPieceOnStation(pieceId, 'oven_convection');
          return;
        }
      }
      return;
    }

    // 4. Tap limpio (< 16 px)
    if (moved <= 16 && hitId) {
      if (hitId.startsWith('piece:')) {
        this.callbacks.onTapPiece(hitId.slice(6));
      } else {
        this.callbacks.onTapStation(hitId);
      }
    }
  };
}
