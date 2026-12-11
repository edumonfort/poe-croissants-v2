import * as THREE from 'three';
import type { CameraZone } from '../types/poe';

export interface CameraTarget {
  pos: THREE.Vector3;
  look: THREE.Vector3;
}

export interface RenderMetrics {
  drawCalls: number;
  triangles: number;
  textures: number;
  geometries: number;
  fps: number;
  frameTimeMs: number;
  width: number;
  height: number;
  isPortrait: boolean;
  cameraZone: CameraZone;
  cameraPos: [number, number, number];
}

/**
 * Tabla exacta de encuadres automáticos calibrados del GDD v2 §6.2 (9:16 y 16:9).
 * Cero paneo manual, roll = 0° estricto, interpolación fluida (THREE.MathUtils.damp, λ = 7.0).
 */
const CAMERA_PRESETS_PORTRAIT: Record<CameraZone, { pos: [number, number, number]; look: [number, number, number] }> = {
  showcase: { pos: [-0.01, 1.48, 1.56], look: [-0.01, 0.92, 0.02] },
  higiene: { pos: [-1.04, 1.44, 1.22], look: [-1.04, 1.02, -0.08] },
  preparacion: { pos: [-0.01, 1.48, 1.56], look: [-0.01, 0.92, 0.02] },
  almacen_peps: { pos: [-0.80, 1.30, 1.98], look: [-0.80, 0.68, 0.04] },
  hornos: { pos: [1.13, 1.58, 2.98], look: [1.13, 1.08, -0.02] },
  reposo: { pos: [0.58, 1.48, 2.22], look: [0.58, 0.98, 0.02] },
  encimera_rellenos: { pos: [-0.25, 1.48, 1.80], look: [-0.25, 0.92, 0.02] },
  sonda_calidad: { pos: [0.01, 1.54, 2.66], look: [0.01, 0.92, 0.04] },
  cierre_merma: { pos: [0.16, 1.38, 2.48], look: [0.16, 0.56, 0.16] },
};

const CAMERA_PRESETS_LANDSCAPE: Record<CameraZone, { pos: [number, number, number]; look: [number, number, number] }> = {
  showcase: { pos: [0.0, 1.48, 1.18], look: [0.0, 0.96, 0.0] },
  higiene: { pos: [-1.02, 1.42, 1.12], look: [-1.02, 1.02, -0.08] },
  preparacion: { pos: [0.0, 1.42, 1.16], look: [0.0, 0.92, 0.02] },
  almacen_peps: { pos: [-0.80, 1.28, 2.02], look: [-0.80, 0.64, 0.04] },
  hornos: { pos: [1.12, 1.50, 1.62], look: [1.12, 1.08, -0.02] },
  reposo: { pos: [0.54, 1.42, 1.18], look: [0.54, 0.98, 0.02] },
  encimera_rellenos: { pos: [-0.25, 1.40, 1.16], look: [-0.25, 0.92, 0.02] },
  sonda_calidad: { pos: [0.01, 1.42, 1.40], look: [0.01, 0.92, 0.04] },
  cierre_merma: { pos: [0.16, 1.32, 2.08], look: [0.16, 0.50, 0.16] },
};

export class SceneManager {
  readonly renderer: THREE.WebGLRenderer;
  readonly scene: THREE.Scene;
  readonly camera: THREE.PerspectiveCamera;
  readonly sunLight: THREE.DirectionalLight;
  readonly hemiLight: THREE.HemisphereLight;

  private isPortrait = false;
  private focusZone: CameraZone = 'showcase';

  private readonly currentPos = new THREE.Vector3(0.0, 1.48, 1.18);
  private readonly currentLook = new THREE.Vector3(0.0, 0.96, 0.0);
  private readonly desiredPos = new THREE.Vector3(0.0, 1.48, 1.18);
  private readonly desiredLook = new THREE.Vector3(0.0, 0.96, 0.0);

  private frameCount = 0;
  private fpsAccum = 0;
  private lastFps = 60;
  private lastFrameMs = 16.6;

  constructor(canvas: HTMLCanvasElement) {
    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: true,
      powerPreference: 'high-performance',
      alpha: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color('#FAF3E6');
    this.scene.environmentIntensity = 0.85;

    this.camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.05, 25.0);
    this.camera.position.copy(this.currentPos);
    this.camera.lookAt(this.currentLook);

    // 1. Luz direccional solar matinal cálida entrando desde la ventana trasera-izquierda
    this.sunLight = new THREE.DirectionalLight('#FFF1D6', 2.85);
    const elev = THREE.MathUtils.degToRad(33);
    const azim = THREE.MathUtils.degToRad(-38);
    const dist = 3.2;
    this.sunLight.position.set(
      Math.sin(azim) * Math.cos(elev) * dist,
      0.9 + Math.sin(elev) * dist,
      -Math.cos(azim) * Math.cos(elev) * dist
    );
    this.sunLight.target.position.set(0.18, 0.9, 0.14);
    this.sunLight.castShadow = true;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.left = -1.45;
    this.sunLight.shadow.camera.right = 1.45;
    this.sunLight.shadow.camera.top = 1.05;
    this.sunLight.shadow.camera.bottom = -1.05;
    this.sunLight.shadow.camera.near = 0.5;
    this.sunLight.shadow.camera.far = 6.5;
    this.sunLight.shadow.bias = -0.0004;
    this.sunLight.shadow.normalBias = 0.02;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // 2. Luz hemisférica cálida (#FFF8EA / #CBA070)
    this.hemiLight = new THREE.HemisphereLight('#FFF8EA', '#CBA070', 0.72);
    this.scene.add(this.hemiLight);

    // 3. Relleno frontal sutil sin sombras para legibilidad de hornos, vitrina y cubo de merma
    const frontFill = new THREE.DirectionalLight('#FFF6E6', 0.30);
    frontFill.position.set(0.25, 1.85, 2.3);
    this.scene.add(frontFill);

    this.resize(window.innerWidth, window.innerHeight);
    this.snapCameraImmediate();
  }

  resize(width: number, height: number): void {
    const safeW = Math.max(1, width);
    const safeH = Math.max(1, height);
    const aspect = safeW / safeH;
    this.isPortrait = aspect < 0.85;

    if (this.isPortrait) {
      // GDD v2 §6.2: FOV dinámico = clamp(56 + (0.56 - aspect) * 14, 54, 62)
      this.camera.fov = THREE.MathUtils.clamp(56 + (0.56 - aspect) * 14, 54, 62);
    } else {
      // 16:9 / 19.5:9: FOV vertical fijo 46°
      this.camera.fov = 46;
    }

    this.camera.aspect = aspect;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(safeW, safeH, false);
  }

  getIsPortrait(): boolean {
    return this.isPortrait;
  }

  setZone(zone: CameraZone): void {
    this.focusZone = zone;
  }

  getZone(): CameraZone {
    return this.focusZone;
  }

  snapCameraImmediate(): void {
    this.computeDesiredCamera();
    this.currentPos.copy(this.desiredPos);
    this.currentLook.copy(this.desiredLook);
    this.camera.position.copy(this.currentPos);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(this.currentLook);
    this.camera.updateMatrixWorld(true);
  }

  private computeDesiredCamera(): void {
    const table = this.isPortrait ? CAMERA_PRESETS_PORTRAIT : CAMERA_PRESETS_LANDSCAPE;
    const preset = table[this.focusZone] ?? table.preparacion;
    this.desiredPos.set(preset.pos[0], preset.pos[1], preset.pos[2]);
    this.desiredLook.set(preset.look[0], preset.look[1], preset.look[2]);
  }

  updateAndRender(dt: number): RenderMetrics {
    const safeDt = Math.min(Math.max(dt, 0.001), 0.1);
    const camLambda = 7.0; // ~0.40 s según GDD v2 §1.2

    this.computeDesiredCamera();

    this.currentPos.x = THREE.MathUtils.damp(this.currentPos.x, this.desiredPos.x, camLambda, safeDt);
    this.currentPos.y = THREE.MathUtils.damp(this.currentPos.y, this.desiredPos.y, camLambda, safeDt);
    this.currentPos.z = THREE.MathUtils.damp(this.currentPos.z, this.desiredPos.z, camLambda, safeDt);

    this.currentLook.x = THREE.MathUtils.damp(this.currentLook.x, this.desiredLook.x, camLambda, safeDt);
    this.currentLook.y = THREE.MathUtils.damp(this.currentLook.y, this.desiredLook.y, camLambda, safeDt);
    this.currentLook.z = THREE.MathUtils.damp(this.currentLook.z, this.desiredLook.z, camLambda, safeDt);

    this.camera.position.copy(this.currentPos);
    this.camera.up.set(0, 1, 0); // roll = 0° estricto
    this.camera.lookAt(this.currentLook);

    const t0 = performance.now();
    this.renderer.render(this.scene, this.camera);
    this.lastFrameMs = Math.max(0.1, performance.now() - t0);

    this.frameCount++;
    this.fpsAccum += safeDt;
    if (this.fpsAccum >= 0.5) {
      this.lastFps = Math.round(this.frameCount / this.fpsAccum);
      this.frameCount = 0;
      this.fpsAccum = 0;
    }

    const info = this.renderer.info;
    return {
      drawCalls: info.render.calls,
      triangles: info.render.triangles,
      textures: info.memory.textures,
      geometries: info.memory.geometries,
      fps: this.lastFps,
      frameTimeMs: Number(this.lastFrameMs.toFixed(2)),
      width: this.renderer.domElement.clientWidth,
      height: this.renderer.domElement.clientHeight,
      isPortrait: this.isPortrait,
      cameraZone: this.focusZone,
      cameraPos: [
        Number(this.currentPos.x.toFixed(3)),
        Number(this.currentPos.y.toFixed(3)),
        Number(this.currentPos.z.toFixed(3)),
      ],
    };
  }
}
