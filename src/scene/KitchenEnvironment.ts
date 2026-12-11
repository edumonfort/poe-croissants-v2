import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { AssetLoader, type PbrTextureSet } from './AssetLoader';
import {
  applyCroissantPreset,
  createCroissantCrustMaterial,
  createCrumbMaterial,
  prepareCroissantGeometry,
  type CroissantUniforms,
  type CroissantVisualPreset,
} from './CroissantShader';
import {
  createBrushedSteelTexture,
  createForbiddenMicrowaveTexture,
  createLcdDisplay,
  createMorningWindowBackdrop,
  createParchmentTexture,
  createSubwayTileTextures,
  updateOvenLcd,
  updateParchmentTexture,
  updateProbeLcd,
  type LcdDisplay,
  type ParchmentOverlay,
} from './LcdTextures';
import { ParticleFX } from './ParticleFX';
import type { CroissantPiece, POESnapshot } from '../types/poe';

export const COUNTER_TOP_Y = 0.90;

interface ActivePieceVisual {
  id: string;
  group: THREE.Group;
  wholeMesh: THREE.Mesh;
  cutGroup: THREE.Group;
  topHalf: THREE.Object3D;
  bottomHalf: THREE.Object3D;
  uniforms: CroissantUniforms;
  fillings: Map<string, THREE.Object3D>;
  blobShadow: THREE.Mesh;
  targetPos: THREE.Vector3;
  targetRotY: number;
  targetTiltX: number;
}

export class KitchenEnvironment {
  readonly root = new THREE.Group();
  readonly interactiveObjects: THREE.Object3D[] = [];
  readonly stationHitBoxes: Array<{ id: string; box: THREE.Box3 }> = [];
  readonly vitrineShelfHitBoxes: Array<{ id: 'vitrine_shelf_fresh' | 'vitrine_shelf_old'; box: THREE.Box3 }> = [];
  vitrineClosedBox: THREE.Box3 | null = null;
  vitrineOpenState = true;

  readonly particles = new ParticleFX(24);
  readonly anchors = new Map<string, THREE.Vector3>();

  private readonly loader: AssetLoader;
  private readonly scene: THREE.Scene;

  // Materiales PBR compartidos
  private oakMat!: THREE.MeshStandardMaterial;
  private oakDarkMat!: THREE.MeshStandardMaterial;
  private tileMat!: THREE.MeshStandardMaterial;
  private steelMat!: THREE.MeshStandardMaterial;
  private glassMat!: THREE.MeshStandardMaterial;
  private crumbMat!: THREE.MeshStandardMaterial;

  // Displays LCD dinámicos
  private lcdConvection!: LcdDisplay;
  private lcdRapid!: LcdDisplay;
  private lcdToaster!: LcdDisplay;
  private lcdFridge!: LcdDisplay;
  private lcdFreezer!: LcdDisplay;
  private lcdProbe!: LcdDisplay;
  private parchmentOverlay!: ParchmentOverlay;
  private dirtyParchmentOverlay!: ParchmentOverlay;

  // Referencias animables / controlables
  private vitrineGroup: THREE.Group | null = null;
  private vitrineDoorPivot: THREE.Object3D | null = null;
  private convectionDoorPivot: THREE.Object3D | null = null;
  private rapidDoorPivot: THREE.Object3D | null = null;
  private toasterDoorPivot: THREE.Object3D | null = null;
  private toasterCoilMat: THREE.MeshStandardMaterial | null = null;
  private microwaveForbiddenBadge: THREE.Object3D | null = null;
  private fridgeDrawer: THREE.Object3D | null = null;
  private freezerDrawer: THREE.Object3D | null = null;
  private dirtyTrayGroup: THREE.Group | null = null;
  private sprayBottleObj: THREE.Object3D | null = null;
  private probeObj: THREE.Object3D | null = null;
  private probeHomePos = new THREE.Vector3(0.47, COUNTER_TOP_Y + 0.012, 0.23);
  private knifeObj: THREE.Object3D | null = null;
  private tongsObj: THREE.Object3D | null = null;
  private blobShadowMat!: THREE.MeshBasicMaterial;
  private blobShadowGeo = new THREE.PlaneGeometry(0.18, 0.12);

  // Showcase inicial fiel a concepto-1.png
  private showcaseGroup = new THREE.Group();
  private showcaseVisible = true;
  private showcaseSteamPos = new THREE.Vector3(0.38, COUNTER_TOP_Y + 0.045, 0.04);

  // Prototipos de croissant & rellenos
  private heroCroissantGeo!: THREE.BufferGeometry;
  private lod1CroissantGeo!: THREE.BufferGeometry;
  private cutTopProto!: THREE.Object3D;
  private cutBottomProto!: THREE.Object3D;
  private customerBaseY = 0;
  private fillingTemplates = new Map<string, THREE.Object3D>();
  private pieceVisuals = new Map<string, ActivePieceVisual>();
  private draggingPieceId: string | null = null;
  private blobShadowTex!: THREE.CanvasTexture;

  // Cliente animado Tripo
  private customerMixer: THREE.AnimationMixer | null = null;
  private customerGroup: THREE.Object3D | null = null;
  private customerReactionTimer = 0;

  // Animaciones efímeras (spray, sonda con rampa térmica 1.2 s, cuchillo)
  private sprayAnimTimer = 0;
  private sprayTargetPos = new THREE.Vector3();
  private probeAnimTimer = 0;
  private probeDuration = 1.2;
  private probeTargetPos = new THREE.Vector3();
  private probeEndTempC = 67.4;
  private probeEndPassed = true;
  private cutAnimTimer = 0;
  private vitrineInstancedFresh: THREE.InstancedMesh | null = null;
  private vitrineInstancedOld: THREE.InstancedMesh | null = null;

  // Posiciones clave de estaciones (GDD v2 §6.1)
  readonly trayCenter = new THREE.Vector3(-0.07, COUNTER_TOP_Y + 0.008, 0.09);
  readonly rackCenter = new THREE.Vector3(0.38, COUNTER_TOP_Y + 0.026, 0.04);
  readonly plateCenter = new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.022, -0.02);
  readonly boardCenter = new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.018, 0.20);
  readonly ovenStagingCenter = new THREE.Vector3(0.92, COUNTER_TOP_Y + 0.012, 0.27);
  readonly wasteBinPos = new THREE.Vector3(0.48, 0.02, 0.54); // GDD v2 §6.1.A.3

  constructor(scene: THREE.Scene, loader: AssetLoader) {
    this.scene = scene;
    this.loader = loader;
    this.root.name = 'KitchenEnvironment';
    this.scene.add(this.root);
    this.root.add(this.particles.group);
    this.root.add(this.showcaseGroup);
    this.blobShadowTex = this.createBlobShadowTexture();
    this.blobShadowMat = new THREE.MeshBasicMaterial({
      map: this.blobShadowTex,
      transparent: true,
      depthWrite: false,
    });
  }

  private createBlobShadowTexture(): THREE.CanvasTexture {
    const c = document.createElement('canvas');
    c.width = 64;
    c.height = 64;
    const ctx = c.getContext('2d')!;
    const g = ctx.createRadialGradient(32, 32, 4, 32, 32, 30);
    g.addColorStop(0, 'rgba(42, 24, 10, 0.42)');
    g.addColorStop(0.6, 'rgba(42, 24, 10, 0.16)');
    g.addColorStop(1, 'rgba(42, 24, 10, 0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 64, 64);
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }

  private tagInteractive(obj: THREE.Object3D, interactiveId: string): void {
    obj.userData.interactiveId = interactiveId;
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.userData.interactiveId = interactiveId;
      }
    });
    this.interactiveObjects.push(obj);
  }

  private enableShadows(obj: THREE.Object3D, cast = true, receive = true): void {
    obj.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        child.castShadow = cast;
        child.receiveShadow = receive;
      }
    });
  }

  private applyPbr(mat: THREE.MeshStandardMaterial, set: PbrTextureSet | null): void {
    if (!set) return;
    mat.map = set.map;
    if (set.normalMap) mat.normalMap = set.normalMap;
    if (set.ormMap) {
      mat.aoMap = set.ormMap;
      mat.roughnessMap = set.ormMap;
      mat.metalnessMap = set.ormMap;
    }
    mat.needsUpdate = true;
  }

  async init(renderer: THREE.WebGLRenderer): Promise<void> {
    const [envTex, oakTex] = await Promise.all([
      this.loader.loadEnvironmentHDRI(renderer, './assets/hdri/morning_cafe_1k.hdr'),
      this.loader.loadPbrSet('./assets/textures/oak', 1.6, 1.0),
    ]);

    if (envTex) {
      this.scene.environment = envTex;
      this.scene.environmentIntensity = 0.85;
    }

    this.oakMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#F2D0A4'),
      roughness: 0.54,
      metalness: 0.0,
      envMapIntensity: 0.72,
    });
    this.applyPbr(this.oakMat, oakTex);

    this.oakDarkMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#D5A470'),
      roughness: 0.58,
      metalness: 0.0,
      envMapIntensity: 0.65,
    });
    this.applyPbr(this.oakDarkMat, oakTex);

    const subway = createSubwayTileTextures();
    this.tileMat = new THREE.MeshStandardMaterial({
      map: subway.map,
      normalMap: subway.normalMap,
      normalScale: new THREE.Vector2(0.45, 0.45),
      roughness: 0.24,
      metalness: 0.0,
      envMapIntensity: 0.85,
    });

    const brushedSteelMap = createBrushedSteelTexture();
    this.steelMat = new THREE.MeshStandardMaterial({
      map: brushedSteelMap,
      color: new THREE.Color('#E2E6EA'),
      roughness: 0.28,
      metalness: 0.86,
      envMapIntensity: 1.15,
    });

    this.glassMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#E8F3F5'),
      roughness: 0.08,
      metalness: 0.05,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      envMapIntensity: 1.3,
    });

    this.crumbMat = createCrumbMaterial();

    // LCDs y papeles encerados
    this.lcdConvection = createLcdDisplay(256, 64);
    this.lcdRapid = createLcdDisplay(256, 128);
    this.lcdToaster = createLcdDisplay(192, 96);
    this.lcdFridge = createLcdDisplay(256, 64);
    this.lcdFreezer = createLcdDisplay(256, 64);
    this.lcdProbe = createLcdDisplay(128, 256, '#9ed198');
    this.parchmentOverlay = createParchmentTexture();
    this.dirtyParchmentOverlay = createParchmentTexture();
    updateParchmentTexture(this.dirtyParchmentOverlay, {
      dirty: true,
      showGuides: false,
      spacingOk: false,
      itemPositions: [],
    });

    updateOvenLcd(this.lcdConvection, 'CONVECCIÓN', '170°C', 'M-BAJA', '#7ef09a', false);
    updateOvenLcd(this.lcdRapid, 'RÁPIDO', '180°C', '20%MW 60%AIR', '#5ce1e6', false);
    updateOvenLcd(this.lcdToaster, 'TOSTADOR', '160°C', '3:30', '#ffb74d', false);
    updateOvenLcd(this.lcdFridge, 'REFRIG.', '2°C', '0-4°C', '#5ce1e6', true);
    updateOvenLcd(this.lcdFreezer, 'CONGEL.', '-18°C', 'PEPS', '#5ce1e6', true);
    updateProbeLcd(this.lcdProbe, null, 'idle');

    // Cargar los 23 GLBs reutilizados en paralelo
    const [
      archGltf,
      heroGltf,
      lod1Gltf,
      cutGltf,
      fillingsGltf,
      vitrineGltf,
      coldGltf,
      convGltf,
      rapidGltf,
      toasterGltf,
      microGltf,
      trayGltf,
      rackGltf,
      tongsGltf,
      knifeGltf,
      sprayGltf,
      probeGltf,
      hygieneGltf,
      plateGltf,
      cupGltf,
      plantGltf,
      jarGltf,
      customerGltf,
    ] = await Promise.all([
      this.loader.loadGLB('./assets/models/blender/cafe_counter_arch.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_hero.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_lod1.glb'),
      this.loader.loadGLB('./assets/models/blender/croissant_cut.glb'),
      this.loader.loadGLB('./assets/models/blender/fillings.glb'),
      this.loader.loadGLB('./assets/models/blender/display_case.glb'),
      this.loader.loadGLB('./assets/models/blender/cold_unit.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_convection.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_rapid.glb'),
      this.loader.loadGLB('./assets/models/blender/oven_toaster.glb'),
      this.loader.loadGLB('./assets/models/blender/microwave_trap.glb'),
      this.loader.loadGLB('./assets/models/blender/baking_tray.glb'),
      this.loader.loadGLB('./assets/models/blender/cooling_rack.glb'),
      this.loader.loadGLB('./assets/models/blender/tongs_and_stand.glb'),
      this.loader.loadGLB('./assets/models/blender/serrated_knife.glb'),
      this.loader.loadGLB('./assets/models/blender/spray_bottle.glb'),
      this.loader.loadGLB('./assets/models/blender/probe_thermometer.glb'),
      this.loader.loadGLB('./assets/models/blender/hygiene_and_waste.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/plate.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/espresso_cup.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/potted_plant.glb'),
      this.loader.tryLoadGLB('./assets/models/polyhaven/glass_jar.glb'),
      this.loader.tryLoadGLB('./assets/models/tripo/customer_animated.glb'),
    ]);

    heroGltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !this.heroCroissantGeo) {
        this.heroCroissantGeo = (o as THREE.Mesh).geometry.clone();
        prepareCroissantGeometry(this.heroCroissantGeo);
      }
    });
    lod1Gltf.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !this.lod1CroissantGeo) {
        this.lod1CroissantGeo = (o as THREE.Mesh).geometry.clone();
        prepareCroissantGeometry(this.lod1CroissantGeo);
      }
    });
    const topObj = cutGltf.scene.getObjectByName('CroissantTopHalf');
    const botObj = cutGltf.scene.getObjectByName('CroissantBottomHalf');
    this.cutTopProto = topObj ? topObj.clone(true) : new THREE.Mesh(this.heroCroissantGeo);
    this.cutBottomProto = botObj ? botObj.clone(true) : new THREE.Mesh(this.heroCroissantGeo);
    for (const proto of [this.cutTopProto, this.cutBottomProto]) {
      proto.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          m.geometry = m.geometry.clone();
          prepareCroissantGeometry(m.geometry);
        }
      });
    }
    fillingsGltf.scene.children.forEach((ch) => {
      this.fillingTemplates.set(ch.name, ch.clone(true));
    });

    this.setupArchitecture(archGltf.scene);
    this.setupWindowBackdropAndRays();
    this.setupPolyhavenProps(
      plateGltf?.scene ?? null,
      cupGltf?.scene ?? null,
      plantGltf?.scene ?? null,
      jarGltf?.scene ?? null
    );
    this.setupVitrine(vitrineGltf.scene);
    this.setupColdUnit(coldGltf.scene);
    this.setupOvens(convGltf.scene, rapidGltf.scene, toasterGltf.scene, microGltf.scene);
    this.setupCounterTools(
      trayGltf.scene,
      rackGltf.scene,
      tongsGltf.scene,
      knifeGltf.scene,
      sprayGltf.scene,
      probeGltf.scene,
      hygieneGltf.scene
    );

    if (customerGltf) {
      this.setupTripoCustomer(customerGltf.scene, customerGltf.animations);
    }

    this.buildInitialShowcase();

    // Fusión estática por material tras desagrupar hitboxes individuales (GDD v2 §6.1)
    this.optimizeStaticDrawCalls();
  }

  private optimizeStaticDrawCalls(): void {
    this.root.updateMatrixWorld(true);

    // 1. Calcular hitboxes desagrupadas de vitrina en coordenadas mundo (GDD v2 §6.1.B)
    if (this.vitrineGroup) {
      this.vitrineClosedBox = new THREE.Box3().setFromObject(this.vitrineGroup);
      this.vitrineClosedBox.expandByScalar(0.012);

      const freshLocal = new THREE.Box3(
        new THREE.Vector3(-0.21, 0.16, -0.14),
        new THREE.Vector3(0.21, 0.37, 0.14)
      );
      const oldLocal = new THREE.Box3(
        new THREE.Vector3(-0.21, 0.01, -0.14),
        new THREE.Vector3(0.21, 0.155, 0.14)
      );
      freshLocal.applyMatrix4(this.vitrineGroup.matrixWorld);
      oldLocal.applyMatrix4(this.vitrineGroup.matrixWorld);
      this.vitrineShelfHitBoxes.length = 0;
      this.vitrineShelfHitBoxes.push(
        { id: 'vitrine_shelf_fresh', box: freshLocal },
        { id: 'vitrine_shelf_old', box: oldLocal }
      );
    }

    // 2. Capturar hitboxes independientes de estaciones antes del merge estático
    const stationBoxMap = new Map<string, THREE.Box3>();
    for (const obj of this.interactiveObjects) {
      const id = obj.userData.interactiveId as string | undefined;
      if (!id || id.startsWith('piece:') || id === 'dirty_tray' || id === 'vitrine_door') continue;
      const b = new THREE.Box3().setFromObject(obj);
      if (b.isEmpty()) continue;

      if (id === 'cold_bowl_ham' || id === 'cold_bowl_cheese' || id === 'cold_bowl_salad') {
        // GDD v2 §6.1.A.2: expandir +0.015 m en XZ sin invadir vecino (maxWidth <= 0.12 m)
        const c = b.getCenter(new THREE.Vector3());
        const sz = b.getSize(new THREE.Vector3());
        const halfX = Math.min(0.06, sz.x * 0.5 + 0.015);
        const halfZ = Math.min(0.06, sz.z * 0.5 + 0.015);
        b.min.set(c.x - halfX, b.min.y, c.z - halfZ);
        b.max.set(c.x + halfX, b.max.y + 0.02, c.z + halfZ);
      } else {
        b.expandByScalar(0.012);
      }

      const prev = stationBoxMap.get(id);
      if (prev) prev.union(b);
      else stationBoxMap.set(id, b);
    }
    this.stationHitBoxes.length = 0;
    for (const [id, box] of stationBoxMap) {
      this.stationHitBoxes.push({ id, box });
    }

    // 3. Fusión global estática (texturizados por material + sólidos por vertex-color) para <= 45 draw calls
    const dynamicAncestors: THREE.Object3D[] = [
      this.showcaseGroup,
      this.particles.group,
      this.dirtyTrayGroup,
      this.vitrineDoorPivot,
      this.convectionDoorPivot,
      this.rapidDoorPivot,
      this.toasterDoorPivot,
      this.fridgeDrawer,
      this.freezerDrawer,
      this.sprayBottleObj,
      this.probeObj,
      this.knifeObj,
      this.tongsObj,
      this.microwaveForbiddenBadge,
      this.customerGroup,
    ].filter((x): x is THREE.Object3D => Boolean(x));

    const texturedBuckets = new Map<THREE.Material, Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }>>();
    const dielectricSolid: Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }> = [];
    const metallicSolid: Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }> = [];

    const toFloatAttr = (
      attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute,
      itemSize: number
    ): THREE.BufferAttribute => {
      const count = attr.count;
      const arr = new Float32Array(count * itemSize);
      for (let i = 0; i < count; i++) {
        arr[i * itemSize] = attr.getX(i);
        if (itemSize >= 2) arr[i * itemSize + 1] = attr.getY(i);
        if (itemSize >= 3) arr[i * itemSize + 2] = attr.getZ(i);
      }
      return new THREE.BufferAttribute(arr, itemSize);
    };

    const normalizeGeo = (m: THREE.Mesh, withColor?: THREE.Color): THREE.BufferGeometry => {
      const nonIndexed = m.geometry.index ? m.geometry.toNonIndexed() : null;
      const src = nonIndexed ?? m.geometry;
      const g = new THREE.BufferGeometry();
      const posAttr = src.getAttribute('position');
      g.setAttribute('position', toFloatAttr(posAttr, 3));
      const normAttr = src.getAttribute('normal');
      if (normAttr) g.setAttribute('normal', toFloatAttr(normAttr, 3));
      const uvAttr = src.getAttribute('uv');
      const cnt = posAttr.count;
      g.setAttribute(
        'uv',
        uvAttr ? toFloatAttr(uvAttr, 2) : new THREE.BufferAttribute(new Float32Array(cnt * 2), 2)
      );
      if (nonIndexed) nonIndexed.dispose();

      g.applyMatrix4(m.matrixWorld);
      if (!g.getAttribute('normal')) g.computeVertexNormals();
      if (withColor) {
        const colArr = new Float32Array(cnt * 3);
        for (let i = 0; i < cnt; i++) {
          colArr[i * 3] = withColor.r;
          colArr[i * 3 + 1] = withColor.g;
          colArr[i * 3 + 2] = withColor.b;
        }
        g.setAttribute('color', new THREE.BufferAttribute(colArr, 3));
      }
      return g;
    };

    this.root.traverse((o) => {
      if (!(o as THREE.Mesh).isMesh) return;
      const m = o as THREE.Mesh;
      if ((m as THREE.InstancedMesh).isInstancedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
      if (Array.isArray(m.material)) return;
      if (m.userData.skipStaticMerge === true) return;
      if (dynamicAncestors.some((anc) => this.isDescendantOf(m, anc))) return;
      if (
        m.name.includes('Lcd') ||
        m.name.includes('Door') ||
        m.name.includes('Drawer') ||
        m.name.includes('Heating') ||
        m.name.includes('Parchment') ||
        m.name.includes('Badge')
      ) {
        return;
      }

      const mat = m.material as THREE.Material;
      const std = mat as THREE.MeshStandardMaterial;
      if (std.transparent && mat !== this.glassMat) return;

      const isEmissive =
        Boolean(std.emissive) &&
        (std.emissive.r > 0.002 || std.emissive.g > 0.002 || std.emissive.b > 0.002) &&
        std.emissiveIntensity > 0;

      const isSolidUntextured =
        std.isMeshStandardMaterial &&
        !std.transparent &&
        !std.map &&
        !std.normalMap &&
        !std.roughnessMap &&
        !std.metalnessMap &&
        !std.aoMap &&
        !std.emissiveMap &&
        !isEmissive;

      if (isSolidUntextured) {
        const geo = normalizeGeo(m, std.color);
        if (std.metalness >= 0.42) metallicSolid.push({ mesh: m, geo });
        else dielectricSolid.push({ mesh: m, geo });
      } else {
        const geo = normalizeGeo(m);
        const list = texturedBuckets.get(mat) ?? [];
        list.push({ mesh: m, geo });
        texturedBuckets.set(mat, list);
      }
    });

    const commitBucket = (
      items: Array<{ mesh: THREE.Mesh; geo: THREE.BufferGeometry }>,
      mat: THREE.Material,
      label: string
    ) => {
      if (items.length < 2) {
        items.forEach((it) => it.geo.dispose());
        return;
      }
      const merged = mergeGeometries(items.map((it) => it.geo), false);
      items.forEach((it) => it.geo.dispose());
      if (!merged) return;
      const mergedMesh = new THREE.Mesh(merged, mat);
      mergedMesh.name = `MergedStatic_${label}`;
      mergedMesh.castShadow = false;
      mergedMesh.receiveShadow = true;
      this.root.add(mergedMesh);
      for (const it of items) {
        it.mesh.visible = false;
      }
    };

    for (const [mat, items] of texturedBuckets) {
      commitBucket(items, mat, mat.name || 'tex');
    }
    commitBucket(
      dielectricSolid,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.48,
        metalness: 0.04,
        envMapIntensity: 0.65,
      }),
      'Dielectric'
    );
    commitBucket(
      metallicSolid,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        roughness: 0.30,
        metalness: 0.80,
        envMapIntensity: 1.05,
      }),
      'Metallic'
    );
  }

  private isDescendantOf(child: THREE.Object3D, ancestor: THREE.Object3D): boolean {
    let cur: THREE.Object3D | null = child;
    while (cur) {
      if (cur === ancestor) return true;
      cur = cur.parent;
    }
    return false;
  }

  private setupArchitecture(arch: THREE.Group): void {
    const group = arch.clone(true);
    group.traverse((child) => {
      if (!(child as THREE.Mesh).isMesh) return;
      const m = child as THREE.Mesh;
      const matName = (m.material as THREE.Material)?.name || '';
      if (matName.includes('OakWood')) m.material = this.oakMat;
      else if (matName.includes('OakTrim')) m.material = this.oakDarkMat;
      else if (matName.includes('VanillaTile')) m.material = this.tileMat;
      else if (matName.includes('CabinetHandle')) m.material = this.steelMat;
      else if (matName.includes('WindowGlass')) m.material = this.glassMat;

      if (m.name === 'CuttingBoard') {
        m.position.set(this.boardCenter.x, COUNTER_TOP_Y, this.boardCenter.z);
        m.scale.set(0.76, 0.9, 0.72);
        this.tagInteractive(m, 'cutting_board');
      }
      m.castShadow = false;
      m.receiveShadow = true;
    });
    this.root.add(group);
    // Extensión continua de pared de azulejo izquierda/derecha (0 draw calls extra por merge estático)
    const wallExtL = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.4), this.tileMat);
    wallExtL.position.set(-2.40, 1.85, -0.375);
    wallExtL.userData.staticMergeable = true;
    wallExtL.receiveShadow = true;
    const wallExtR = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 2.4), this.tileMat);
    wallExtR.position.set(2.50, 1.85, -0.375);
    wallExtR.userData.staticMergeable = true;
    wallExtR.receiveShadow = true;

    // Continuidad sin juntas de encimera de roble hacia izq/der + suelo cálido de cafetería
    const counterExtL = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.875, 0.72), this.oakDarkMat);
    counterExtL.position.set(-1.90, 0.4375, -0.01);
    counterExtL.userData.staticMergeable = true;
    counterExtL.receiveShadow = true;
    const slabExtL = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.032, 0.75), this.oakMat);
    slabExtL.position.set(-1.90, 0.884, 0.0);
    slabExtL.userData.staticMergeable = true;
    slabExtL.receiveShadow = true;

    const counterExtR = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.875, 0.72), this.oakDarkMat);
    counterExtR.position.set(2.38, 0.4375, -0.01);
    counterExtR.userData.staticMergeable = true;
    counterExtR.receiveShadow = true;
    const slabExtR = new THREE.Mesh(new THREE.BoxGeometry(1.12, 0.032, 0.75), this.oakMat);
    slabExtR.position.set(2.38, 0.884, 0.0);
    slabExtR.userData.staticMergeable = true;
    slabExtR.receiveShadow = true;

    const floorMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(9.0, 6.0),
      new THREE.MeshStandardMaterial({ color: '#E3D1B8', roughness: 0.86, metalness: 0.0, envMapIntensity: 0.45 })
    );
    floorMesh.rotation.x = -Math.PI * 0.5;
    floorMesh.position.set(0.0, 0.0, 1.2);
    floorMesh.receiveShadow = true;
    this.root.add(wallExtL, wallExtR, counterExtL, slabExtL, counterExtR, slabExtR, floorMesh);
    this.anchors.set('cutting_board', new THREE.Vector3(this.boardCenter.x, COUNTER_TOP_Y + 0.08, this.boardCenter.z));
  }

  private setupWindowBackdropAndRays(): void {
    const backdropTex = createMorningWindowBackdrop();
    const backdropMat = new THREE.MeshBasicMaterial({ map: backdropTex });
    const backdrop = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 2.8), backdropMat);
    backdrop.position.set(0.0, 1.72, -1.98);
    backdrop.userData.skipStaticMerge = true;
    this.root.add(backdrop);

    const rayCanvas = document.createElement('canvas');
    rayCanvas.width = 128;
    rayCanvas.height = 128;
    const rctx = rayCanvas.getContext('2d')!;
    const rg = rctx.createLinearGradient(0, 0, 128, 128);
    rg.addColorStop(0, 'rgba(255, 240, 200, 0.24)');
    rg.addColorStop(0.55, 'rgba(255, 232, 180, 0.10)');
    rg.addColorStop(1, 'rgba(255, 232, 180, 0)');
    rctx.fillStyle = rg;
    rctx.fillRect(0, 0, 128, 128);
    const rayTex = new THREE.CanvasTexture(rayCanvas);
    rayTex.colorSpace = THREE.SRGBColorSpace;

    const rayMat = new THREE.MeshBasicMaterial({
      map: rayTex,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
    });
    const ray1 = new THREE.Mesh(new THREE.PlaneGeometry(0.65, 0.95), rayMat);
    ray1.position.set(-0.08, 1.38, -0.18);
    ray1.rotation.set(-0.32, 0.18, -0.35);
    ray1.userData.skipStaticMerge = true;
    this.root.add(ray1);
  }

  private setupPolyhavenProps(
    plateScene: THREE.Group | null,
    cupScene: THREE.Group | null,
    plantScene: THREE.Group | null,
    jarScene: THREE.Group | null
  ): void {
    const plateWrap = new THREE.Group();
    plateWrap.position.set(this.plateCenter.x, COUNTER_TOP_Y, this.plateCenter.z);
    if (plateScene) {
      const p = plateScene.clone(true);
      const box = new THREE.Box3().setFromObject(p);
      const size = box.getSize(new THREE.Vector3());
      const scale = 0.21 / Math.max(size.x, size.z, 0.01);
      p.scale.setScalar(scale);
      const box2 = new THREE.Box3().setFromObject(p);
      p.position.y -= box2.min.y;
      this.enableShadows(p, false, true);
      plateWrap.add(p);
    } else {
      const fallback = new THREE.Mesh(
        new THREE.CylinderGeometry(0.105, 0.082, 0.018, 24),
        new THREE.MeshStandardMaterial({ color: '#FAF8F5', roughness: 0.22 })
      );
      fallback.position.y = 0.009;
      plateWrap.add(fallback);
    }
    this.tagInteractive(plateWrap, 'plate');
    this.root.add(plateWrap);
    this.anchors.set('plate', new THREE.Vector3(this.plateCenter.x, COUNTER_TOP_Y + 0.09, this.plateCenter.z));

    if (cupScene) {
      const cup = cupScene.clone(true);
      const box = new THREE.Box3().setFromObject(cup);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.082 / Math.max(sz.x, sz.z, 0.01);
      cup.scale.setScalar(sc);
      const b2 = new THREE.Box3().setFromObject(cup);
      cup.position.set(0.46, COUNTER_TOP_Y - b2.min.y, -0.22);
      this.enableShadows(cup, false, true);
      this.root.add(cup);
    }

    const sillY = 1.182;
    const sillZ = -0.34;
    if (plantScene) {
      const plant = plantScene.clone(true);
      const box = new THREE.Box3().setFromObject(plant);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.23 / Math.max(sz.y, 0.01);
      plant.scale.setScalar(sc);
      const b2 = new THREE.Box3().setFromObject(plant);
      plant.position.set(-0.34, sillY - b2.min.y, sillZ);
      plant.updateMatrixWorld(true);
      const subMeshes: Array<{ mesh: THREE.Mesh; minY: number }> = [];
      plant.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const mb = new THREE.Box3().setFromObject(m);
          subMeshes.push({ mesh: m, minY: mb.min.y });
          m.castShadow = false;
          m.receiveShadow = true;
        }
      });
      subMeshes.sort((a, b) => a.minY - b.minY);
      if (subMeshes.length >= 2) {
        subMeshes[0].mesh.material = new THREE.MeshStandardMaterial({ color: '#C66E4B', roughness: 0.72 });
      }
      this.root.add(plant);
    }

    // 3 frascos de vidrio instanciados en alféizar
    const jarContents = [
      { x: 0.14, color: new THREE.Color('#472A18') },
      { x: 0.26, color: new THREE.Color('#F0E4CC') },
      { x: 0.38, color: new THREE.Color('#D5AD74') },
    ];
    const fillGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.088, 12);
    const fillMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.78 });
    const fillInst = new THREE.InstancedMesh(fillGeo, fillMat, 3);
    const dummy = new THREE.Object3D();

    let jarGlassGeo: THREE.BufferGeometry | null = null;
    let jarLidGeo: THREE.BufferGeometry | null = null;
    if (jarScene) {
      jarScene.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(jarScene);
      const sz = box.getSize(new THREE.Vector3());
      const sc = 0.148 / Math.max(sz.y, 0.01);
      jarScene.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const g = m.geometry.clone();
          g.applyMatrix4(m.matrixWorld);
          g.scale(sc, sc, sc);
          g.translate(0, -box.min.y * sc, 0);
          if (m.name.toLowerCase().includes('cork')) jarLidGeo = g;
          else if (!jarGlassGeo) jarGlassGeo = g;
        }
      });
    }

    const glassInst = jarGlassGeo ? new THREE.InstancedMesh(jarGlassGeo, this.glassMat, 3) : null;
    const lidInst = jarLidGeo ? new THREE.InstancedMesh(jarLidGeo, this.steelMat, 3) : null;

    jarContents.forEach((jc, idx) => {
      dummy.position.set(jc.x, sillY, sillZ);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      glassInst?.setMatrixAt(idx, dummy.matrix);
      lidInst?.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(jc.x, sillY + 0.048, sillZ);
      dummy.updateMatrix();
      fillInst.setMatrixAt(idx, dummy.matrix);
      fillInst.setColorAt(idx, jc.color);
    });
    fillInst.instanceMatrix.needsUpdate = true;
    if (fillInst.instanceColor) fillInst.instanceColor.needsUpdate = true;
    this.root.add(fillInst);
    if (glassInst) {
      glassInst.instanceMatrix.needsUpdate = true;
      this.root.add(glassInst);
    }
    if (lidInst) {
      lidInst.instanceMatrix.needsUpdate = true;
      this.root.add(lidInst);
    }
  }

  /**
   * GDD v2 §6.1.B: Desacople de display_case.glb en vitrine_door + vitrine_shelf_fresh + vitrine_shelf_old.
   * SIN tag raíz único 'vitrine'.
   */
  private setupVitrine(vitrineScene: THREE.Group): void {
    const vitrine = vitrineScene.clone(true);
    vitrine.position.set(-0.80, COUNTER_TOP_Y, -0.06);
    vitrine.rotation.y = 0.14;

    vitrine.traverse((o) => {
      if (o.name === 'DoorPivot') {
        this.vitrineDoorPivot = o;
        this.tagInteractive(o, 'vitrine_door');
      } else if (o.name === 'DisplayCaseDoor') {
        this.tagInteractive(o, 'vitrine_door');
      }
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (mn.includes('OakWood')) m.material = this.oakMat;
        else if (mn.includes('BrushedSteel')) m.material = this.steelMat;
        else if (mn.includes('CleanGlass')) m.material = this.glassMat;
        m.castShadow = m.name === 'DisplayCaseFrame';
        m.receiveShadow = true;
      }
    });

    // InstancedMesh de croissants por balda (arriba: Fresco; abajo: Día anterior)
    const freshShader = createCroissantCrustMaterial();
    applyCroissantPreset(freshShader.uniforms, 'golden');
    this.vitrineInstancedFresh = new THREE.InstancedMesh(this.lod1CroissantGeo, freshShader.material, 3);
    this.vitrineInstancedFresh.castShadow = false;
    this.vitrineInstancedFresh.receiveShadow = true;

    const oldShader = createCroissantCrustMaterial();
    applyCroissantPreset(oldShader.uniforms, 'day_old');
    this.vitrineInstancedOld = new THREE.InstancedMesh(this.lod1CroissantGeo, oldShader.material, 3);
    this.vitrineInstancedOld.castShadow = false;
    this.vitrineInstancedOld.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const xs = [-0.11, 0.0, 0.11];
    for (let i = 0; i < 3; i++) {
      dummy.position.set(xs[i], 0.212, i === 1 ? 0.03 : -0.03);
      dummy.rotation.set(0, 0.18 * (i - 1), 0);
      dummy.scale.setScalar(0.86);
      dummy.updateMatrix();
      this.vitrineInstancedFresh.setMatrixAt(i, dummy.matrix);

      dummy.position.set(xs[i], 0.035, i === 1 ? -0.03 : 0.03);
      dummy.rotation.set(0, -0.15 * (i - 1), 0);
      dummy.scale.setScalar(0.86);
      dummy.updateMatrix();
      this.vitrineInstancedOld.setMatrixAt(i, dummy.matrix);
    }
    this.vitrineInstancedFresh.instanceMatrix.needsUpdate = true;
    this.vitrineInstancedOld.instanceMatrix.needsUpdate = true;
    vitrine.add(this.vitrineInstancedFresh);
    vitrine.add(this.vitrineInstancedOld);

    this.vitrineGroup = vitrine;
    this.root.add(vitrine);
    vitrine.updateMatrixWorld(true);

    // Anclas diegéticas desagrupadas: puerta, balda superior (fresco) y balda inferior (ayer)
    const doorAnchor = new THREE.Vector3(0.0, 0.40, 0.15).applyMatrix4(vitrine.matrixWorld);
    const freshAnchor = new THREE.Vector3(0.02, 0.28, 0.05).applyMatrix4(vitrine.matrixWorld);
    const oldAnchor = new THREE.Vector3(0.02, 0.09, 0.05).applyMatrix4(vitrine.matrixWorld);
    this.anchors.set('vitrine_door', doorAnchor);
    this.anchors.set('vitrine_shelf_fresh', freshAnchor);
    this.anchors.set('vitrine_shelf_old', oldAnchor);
  }

  /**
   * GDD v2 §6.1.C: Consistencia exacta de cajones y LCDs en cold_unit.glb:
   * - DrawerFridge (izq X=-0.98) -> LcdFridge (2 °C · 0–4 °C) -> 'cold_fridge'
   * - DrawerFreezer (der X=-0.62) -> LcdFreezer (-18 °C) -> 'cold_freezer'
   */
  private setupColdUnit(coldScene: THREE.Group): void {
    const cold = coldScene.clone(true);
    cold.position.set(-0.80, 0.02, 0.07);
    cold.traverse((o) => {
      if (o.name === 'DrawerFridge') {
        this.fridgeDrawer = o;
        this.tagInteractive(o, 'cold_fridge');
      } else if (o.name === 'DrawerFreezer') {
        this.freezerDrawer = o;
        this.tagInteractive(o, 'cold_freezer');
      }
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'LcdFridge') {
          m.material = this.lcdFridge.material;
          this.tagInteractive(m, 'cold_fridge');
        } else if (m.name === 'LcdFreezer') {
          m.material = this.lcdFreezer.material;
          this.tagInteractive(m, 'cold_freezer');
        } else if ((m.material as THREE.Material)?.name?.includes('BrushedSteel')) {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.root.add(cold);
    this.anchors.set('cold_fridge', new THREE.Vector3(-0.98, 0.56, 0.37));
    this.anchors.set('cold_freezer', new THREE.Vector3(-0.62, 0.56, 0.37));
  }

  private setupOvens(
    convScene: THREE.Group,
    rapidScene: THREE.Group,
    toasterScene: THREE.Group,
    microScene: THREE.Group
  ): void {
    // 1. Horno de Convección (Opción A)
    const conv = convScene.clone(true);
    conv.position.set(0.76, COUNTER_TOP_Y, -0.04);
    conv.rotation.y = -0.08;
    conv.scale.setScalar(0.94);
    conv.traverse((o) => {
      if (o.name === 'DoorPivot') this.convectionDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'LcdScreen') m.material = this.lcdConvection.material;
        else if (mn.includes('BrushedSteel')) m.material = this.steelMat;
        else if (mn.includes('OvenInterior')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#4c3824',
            roughness: 0.45,
            metalness: 0.6,
            emissive: new THREE.Color('#FFAA44'),
            emissiveIntensity: 0.95,
          });
        } else if (mn.includes('OvenGlass')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#1b1d20',
            roughness: 0.08,
            metalness: 0.12,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(conv, 'oven_convection');
    this.root.add(conv);
    this.anchors.set('oven_convection', new THREE.Vector3(0.76, COUNTER_TOP_Y + 0.44, 0.02));

    // 2. Horno Rápido Combinado (Opción B)
    const rapid = rapidScene.clone(true);
    rapid.position.set(1.23, COUNTER_TOP_Y, -0.06);
    rapid.rotation.y = -0.14;
    rapid.scale.setScalar(0.82);
    rapid.traverse((o) => {
      if (o.name === 'DoorPivot') this.rapidDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'LcdScreen') m.material = this.lcdRapid.material;
        else if ((m.material as THREE.Material)?.name?.includes('BrushedSteel')) m.material = this.steelMat;
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(rapid, 'oven_rapid');
    this.root.add(rapid);
    this.anchors.set('oven_rapid', new THREE.Vector3(1.22, COUNTER_TOP_Y + 0.48, -0.02));

    // 3. Horno Tostador / Air-Fryer (Opción C)
    const toaster = toasterScene.clone(true);
    toaster.position.set(1.60, COUNTER_TOP_Y, 0.02);
    toaster.rotation.y = -0.24;
    toaster.scale.setScalar(0.88);
    toaster.traverse((o) => {
      if (o.name === 'DoorPivot') this.toasterDoorPivot = o;
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'LcdScreen') m.material = this.lcdToaster.material;
        else if (m.name === 'HeatingElement') {
          this.toasterCoilMat = new THREE.MeshStandardMaterial({
            color: '#5a2b1c',
            roughness: 0.35,
            metalness: 0.6,
            emissive: new THREE.Color('#FF6B2B'),
            emissiveIntensity: 0.2,
          });
          m.material = this.toasterCoilMat;
        } else if (mn.includes('BrushedSteel')) {
          m.material = this.steelMat;
        } else if (mn.includes('ToasterGlass')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#202428',
            roughness: 0.08,
            transparent: true,
            opacity: 0.36,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(toaster, 'oven_toaster');
    this.root.add(toaster);
    this.anchors.set('oven_toaster', new THREE.Vector3(1.56, COUNTER_TOP_Y + 0.30, 0.06));

    // 4. Microondas convencional TRAMPA (GDD v2 §6.1.D: ForbiddenBadge OCULTO inicialmente!)
    const micro = microScene.clone(true);
    micro.position.set(1.22, COUNTER_TOP_Y + 0.49, -0.24);
    micro.rotation.y = -0.10;
    micro.scale.setScalar(0.84);
    const forbidTex = createForbiddenMicrowaveTexture();
    const forbidMat = new THREE.MeshStandardMaterial({
      map: forbidTex,
      emissiveMap: forbidTex,
      emissive: new THREE.Color('#ffffff'),
      emissiveIntensity: 0.55,
      roughness: 0.25,
    });
    micro.traverse((o) => {
      if (o.name === 'ForbiddenBadge') {
        this.microwaveForbiddenBadge = o;
        o.visible = false; // Ocultar al cargar para NO regalar la respuesta
      }
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (m.name === 'ForbiddenBadge') {
          m.material = forbidMat;
          m.visible = false;
        } else if (mn.includes('BrushedSteel')) {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });

    // Pooling de materiales estáticos de los 4 hornos para <= 60 draw calls
    const sharedOvenMat = new Map<string, THREE.MeshStandardMaterial>();
    for (const ovenGroup of [conv, rapid, toaster, micro]) {
      ovenGroup.traverse((o) => {
        if (!(o as THREE.Mesh).isMesh) return;
        const m = o as THREE.Mesh;
        if (
          m.name.includes('Lcd') ||
          m.name.includes('Door') ||
          m.name.includes('Heating') ||
          m.name.includes('Badge') ||
          (this.convectionDoorPivot && this.isDescendantOf(m, this.convectionDoorPivot)) ||
          (this.rapidDoorPivot && this.isDescendantOf(m, this.rapidDoorPivot)) ||
          (this.toasterDoorPivot && this.isDescendantOf(m, this.toasterDoorPivot))
        ) {
          return;
        }
        if (Array.isArray(m.material)) return;
        const std = m.material as THREE.MeshStandardMaterial;
        if (std.transparent || std.map || std.emissiveMap) {
          if (m.material === this.steelMat) m.userData.staticMergeable = true;
          return;
        }
        const isOvenEmissive =
          Boolean(std.emissive) &&
          (std.emissive.r > 0.002 || std.emissive.g > 0.002 || std.emissive.b > 0.002) &&
          std.emissiveIntensity > 0;
        if (std.isMeshStandardMaterial && !isOvenEmissive) {
          const key = `${std.color.getHexString()}_${std.roughness.toFixed(2)}_${std.metalness.toFixed(2)}`;
          const pooled = sharedOvenMat.get(key);
          if (pooled) m.material = pooled;
          else sharedOvenMat.set(key, std);
          m.userData.staticMergeable = true;
        }
      });
    }

    this.tagInteractive(micro, 'microwave');
    this.root.add(micro);
    this.anchors.set('microwave', new THREE.Vector3(1.22, COUNTER_TOP_Y + 0.72, -0.14));
  }

  private setupCounterTools(
    trayScene: THREE.Group,
    rackScene: THREE.Group,
    tongsScene: THREE.Group,
    knifeScene: THREE.Group,
    sprayScene: THREE.Group,
    probeScene: THREE.Group,
    hygieneScene: THREE.Group
  ): void {
    // 1. Charola limpia central
    const cleanTray = trayScene.clone(true);
    cleanTray.position.set(this.trayCenter.x, COUNTER_TOP_Y, this.trayCenter.z);
    cleanTray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'ParchmentSheet') {
          m.material = new THREE.MeshStandardMaterial({
            map: this.parchmentOverlay.texture,
            roughness: 0.64,
            metalness: 0.0,
            envMapIntensity: 0.45,
          });
        } else {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.tagInteractive(cleanTray, 'clean_tray');
    this.root.add(cleanTray);
    this.anchors.set('clean_tray', new THREE.Vector3(this.trayCenter.x, COUNTER_TOP_Y + 0.09, this.trayCenter.z));

    // 2. Charola sucia NOM-251 (visible en Paso 1B hasta retirarla)
    const dirtyTray = trayScene.clone(true);
    dirtyTray.position.set(-0.08, COUNTER_TOP_Y + 0.002, -0.17);
    dirtyTray.rotation.y = 0.04;
    dirtyTray.scale.setScalar(0.68);
    dirtyTray.visible = false;
    dirtyTray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'ParchmentSheet') {
          m.material = new THREE.MeshStandardMaterial({
            map: this.dirtyParchmentOverlay.texture,
            roughness: 0.48,
            metalness: 0.0,
          });
        } else {
          m.material = this.steelMat;
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.dirtyTrayGroup = dirtyTray;
    this.tagInteractive(dirtyTray, 'dirty_tray');
    this.root.add(dirtyTray);
    this.anchors.set('dirty_tray', new THREE.Vector3(-0.08, COUNTER_TOP_Y + 0.09, -0.17));

    // 3. Rejilla metálica de reposo ('rack')
    const rack = rackScene.clone(true);
    rack.position.set(this.rackCenter.x, COUNTER_TOP_Y, this.rackCenter.z);
    rack.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).material = this.steelMat;
        o.castShadow = false;
        o.receiveShadow = true;
      }
    });
    this.tagInteractive(rack, 'rack');
    this.root.add(rack);
    this.anchors.set('rack', new THREE.Vector3(this.rackCenter.x, COUNTER_TOP_Y + 0.11, this.rackCenter.z));

    // 4. Pinzas + dispensador de guantes
    tongsScene.children.forEach((orig) => {
      const c = orig.clone(true);
      this.enableShadows(c, false, true);
      if (c.name === 'SteelTongs' || c.name === 'TongsStand') {
        c.position.set(0.20, COUNTER_TOP_Y, 0.21);
        c.rotation.y = -0.68;
        c.traverse((m) => {
          if ((m as THREE.Mesh).isMesh) (m as THREE.Mesh).material = this.steelMat;
        });
        if (c.name === 'SteelTongs') this.tongsObj = c;
        this.tagInteractive(c, 'tongs');
        this.root.add(c);
      } else if (c.name === 'GlovesDispenser') {
        c.position.set(-1.14, COUNTER_TOP_Y, 0.14);
        c.rotation.y = 0.22;
        c.scale.setScalar(0.82);
        this.tagInteractive(c, 'gloves');
        this.root.add(c);
      }
    });
    this.anchors.set('tongs', new THREE.Vector3(0.20, COUNTER_TOP_Y + 0.08, 0.21));
    this.anchors.set('gloves', new THREE.Vector3(-1.14, COUNTER_TOP_Y + 0.11, 0.14));

    // 5. Cuchillo de sierra
    const knife = knifeScene.clone(true);
    knife.position.set(-0.46, COUNTER_TOP_Y + 0.016, 0.27);
    knife.rotation.y = Math.PI * 0.44;
    knife.scale.setScalar(0.84);
    this.enableShadows(knife, false, true);
    this.knifeObj = knife;
    this.tagInteractive(knife, 'knife');
    this.root.add(knife);
    this.anchors.set('knife', new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.06, 0.27));

    // 6. Atomizador de agua purificada
    const spray = sprayScene.clone(true);
    spray.position.set(0.18, COUNTER_TOP_Y, -0.05);
    spray.rotation.y = 0.28;
    spray.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        const mn = (m.material as THREE.Material)?.name || '';
        if (mn.includes('ClearBottle')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#E8F4F8',
            roughness: 0.1,
            transparent: true,
            opacity: 0.34,
            depthWrite: false,
          });
        } else if (mn.includes('PurifiedWater')) {
          m.material = new THREE.MeshStandardMaterial({
            color: '#CBE7F5',
            roughness: 0.08,
            transparent: true,
            opacity: 0.56,
            depthWrite: false,
          });
        }
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.sprayBottleObj = spray;
    this.tagInteractive(spray, 'spray');
    this.root.add(spray);
    this.anchors.set('spray', new THREE.Vector3(0.18, COUNTER_TOP_Y + 0.21, -0.05));

    // 7. Termómetro digital con sonda
    const probe = probeScene.clone(true);
    probe.position.copy(this.probeHomePos);
    probe.rotation.set(-Math.PI * 0.5, 0, Math.PI * 0.48);
    probe.scale.setScalar(0.82);
    probe.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        const m = o as THREE.Mesh;
        if (m.name === 'LcdProbe') m.material = this.lcdProbe.material;
        m.castShadow = false;
        m.receiveShadow = true;
      }
    });
    this.probeObj = probe;
    this.tagInteractive(probe, 'probe');
    this.root.add(probe);
    this.anchors.set('probe', new THREE.Vector3(0.47, COUNTER_TOP_Y + 0.08, 0.23));

    // 8. Higiene NOM-251, insertos ColdBowl* DESAGRUPADOS (14 cm centro-a-centro, escala 0.95) y WasteBin reubicado (GDD v2 §6.1.A)
    hygieneScene.children.forEach((orig) => {
      const c = orig.clone(true);
      this.enableShadows(c, false, true);
      if (c.name === 'WashStation') {
        c.position.set(-1.05, COUNTER_TOP_Y, -0.08);
        this.tagInteractive(c, 'wash');
        this.root.add(c);
        this.anchors.set('wash', new THREE.Vector3(-1.05, COUNTER_TOP_Y + 0.24, -0.08));
      } else if (c.name === 'HygieneLocker') {
        c.position.set(-1.12, COUNTER_TOP_Y + 0.24, -0.32);
        this.tagInteractive(c, 'locker');
        this.root.add(c);
        this.anchors.set('locker', new THREE.Vector3(-1.12, COUNTER_TOP_Y + 0.50, -0.32));
      } else if (c.name === 'ColdBowlHam') {
        c.position.set(-0.58, COUNTER_TOP_Y, -0.20);
        c.scale.setScalar(0.95);
        this.tagInteractive(c, 'cold_bowl_ham');
        this.root.add(c);
        this.anchors.set('cold_bowl_ham', new THREE.Vector3(-0.58, COUNTER_TOP_Y + 0.09, -0.20));
      } else if (c.name === 'ColdBowlCheese') {
        c.position.set(-0.44, COUNTER_TOP_Y, -0.20);
        c.scale.setScalar(0.95);
        this.tagInteractive(c, 'cold_bowl_cheese');
        this.root.add(c);
        this.anchors.set('cold_bowl_cheese', new THREE.Vector3(-0.44, COUNTER_TOP_Y + 0.09, -0.20));
      } else if (c.name === 'ColdBowlSalad') {
        c.position.set(-0.30, COUNTER_TOP_Y, -0.20);
        c.scale.setScalar(0.95);
        this.tagInteractive(c, 'cold_bowl_salad');
        this.root.add(c);
        this.anchors.set('cold_bowl_salad', new THREE.Vector3(-0.30, COUNTER_TOP_Y + 0.09, -0.20));
      } else if (c.name === 'LinenNapkin') {
        c.position.set(this.plateCenter.x, COUNTER_TOP_Y + 0.015, this.plateCenter.z);
        c.rotation.y = 0.22;
        this.root.add(c);
      } else if (c.name === 'WasteBin') {
        c.position.copy(this.wasteBinPos);
        this.tagInteractive(c, 'waste_bin');
        this.root.add(c);
        this.anchors.set('waste_bin', new THREE.Vector3(this.wasteBinPos.x, 0.42, this.wasteBinPos.z));
      }
    });
  }

  private setupTripoCustomer(sceneObj: THREE.Group, animations: THREE.AnimationClip[]): void {
    const customer = sceneObj;
    const box = new THREE.Box3().setFromObject(customer);
    const sz = box.getSize(new THREE.Vector3());
    const sc = 1.56 / Math.max(sz.y, 0.01);
    customer.scale.setScalar(sc);

    const b2 = new THREE.Box3().setFromObject(customer);
    this.customerBaseY = 0.01 - b2.min.y;
    customer.position.set(-0.34, this.customerBaseY, -1.65);
    customer.rotation.y = -1.15;
    customer.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = false;
        o.receiveShadow = false;
      }
    });
    this.root.add(customer);
    this.customerGroup = customer;
    this.anchors.set('customer', new THREE.Vector3(-0.34, 1.56, -1.55));

    if (animations && animations.length > 0) {
      this.customerMixer = new THREE.AnimationMixer(customer);
      const action = this.customerMixer.clipAction(animations[0]);
      action.timeScale = 0.78;
      action.play();
    }
  }

  private buildInitialShowcase(): void {
    const slots = [
      { pos: new THREE.Vector3(this.trayCenter.x - 0.112, this.trayCenter.y, this.trayCenter.z - 0.008), rot: 0.62 },
      { pos: new THREE.Vector3(this.trayCenter.x + 0.0, this.trayCenter.y, this.trayCenter.z + 0.004), rot: 0.56 },
      { pos: new THREE.Vector3(this.trayCenter.x + 0.112, this.trayCenter.y, this.trayCenter.z + 0.014), rot: 0.58 },
      { pos: new THREE.Vector3(this.rackCenter.x, this.rackCenter.y, this.rackCenter.z), rot: -0.32 },
    ];

    const shared = createCroissantCrustMaterial();
    applyCroissantPreset(shared.uniforms, 'golden');
    const inst = new THREE.InstancedMesh(this.heroCroissantGeo, shared.material, slots.length);
    inst.castShadow = true;
    inst.receiveShadow = true;
    const dummy = new THREE.Object3D();
    slots.forEach((s, idx) => {
      dummy.position.copy(s.pos);
      dummy.rotation.set(0, s.rot, 0);
      dummy.scale.setScalar(1);
      dummy.updateMatrix();
      inst.setMatrixAt(idx, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    this.showcaseGroup.add(inst);
  }

  setShowcaseMode(visible: boolean): void {
    this.showcaseVisible = visible;
    this.showcaseGroup.visible = visible;
  }

  isForbiddenBadgeVisible(): boolean {
    return Boolean(this.microwaveForbiddenBadge?.visible);
  }

  resetDynamicVisuals(): void {
    for (const vis of this.pieceVisuals.values()) {
      vis.group.visible = false;
      this.root.remove(vis.group);
    }
    this.pieceVisuals.clear();
    // Limpiar entradas antiguas 'piece:*' de interactiveObjects
    for (let i = this.interactiveObjects.length - 1; i >= 0; i--) {
      const id = this.interactiveObjects[i].userData.interactiveId as string | undefined;
      if (id?.startsWith('piece:')) this.interactiveObjects.splice(i, 1);
    }
    if (this.microwaveForbiddenBadge) {
      this.microwaveForbiddenBadge.visible = false;
    }
    updateProbeLcd(this.lcdProbe, null, 'idle');
  }

  triggerSprayAnimation(targetPos: THREE.Vector3): void {
    this.sprayAnimTimer = 0.55;
    this.sprayTargetPos.copy(targetPos);
    this.particles.burstSpray(targetPos);
  }

  triggerProbeAnimation(targetPos: THREE.Vector3, tempC: number, passed: boolean): void {
    this.probeDuration = 1.2;
    this.probeAnimTimer = 1.2;
    this.probeTargetPos.copy(targetPos);
    this.probeEndTempC = tempC;
    this.probeEndPassed = passed;
    updateProbeLcd(this.lcdProbe, 24.0, 'measuring');
  }

  triggerCutAnimation(): void {
    this.cutAnimTimer = 0.55;
  }

  triggerCustomerReaction(): void {
    this.customerReactionTimer = 1.6;
  }

  triggerSparkleAt(stationOrPos: string | THREE.Vector3): void {
    const pos =
      typeof stationOrPos === 'string'
        ? this.anchors.get(stationOrPos) ?? this.plateCenter
        : stationOrPos;
    this.particles.burstSparkles(pos);
  }

  setDraggingPiece(pieceId: string | null, worldPos?: THREE.Vector3): void {
    const prevId = this.draggingPieceId;
    this.draggingPieceId = pieceId;
    if (!pieceId && prevId) {
      const prevVis = this.pieceVisuals.get(prevId);
      if (prevVis) prevVis.blobShadow.visible = false;
    }
    if (pieceId && worldPos) {
      const vis = this.pieceVisuals.get(pieceId);
      if (vis) {
        vis.targetPos.set(worldPos.x, COUNTER_TOP_Y + 0.08, worldPos.z);
        vis.blobShadow.visible = true;
        vis.blobShadow.position.y = -(vis.group.position.y - COUNTER_TOP_Y - 0.004);
      }
    }
  }

  getDraggingPieceId(): string | null {
    return this.draggingPieceId;
  }

  getPieceWorldPos(pieceId: string): THREE.Vector3 | null {
    const vis = this.pieceVisuals.get(pieceId);
    return vis ? vis.group.position.clone() : null;
  }

  private getOrCreatePieceVisual(piece: CroissantPiece): ActivePieceVisual {
    const existing = this.pieceVisuals.get(piece.id);
    if (existing) return existing;

    const group = new THREE.Group();
    group.name = `Piece_${piece.id}`;
    const { material, uniforms } = createCroissantCrustMaterial();

    const wholeMesh = new THREE.Mesh(this.heroCroissantGeo, material);
    wholeMesh.castShadow = true;
    wholeMesh.receiveShadow = true;
    group.add(wholeMesh);

    const cutGroup = new THREE.Group();
    const topHalf = this.cutTopProto.clone(true);
    const bottomHalf = this.cutBottomProto.clone(true);
    for (const half of [topHalf, bottomHalf]) {
      half.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          const m = o as THREE.Mesh;
          const mn = ((m.material as THREE.Material)?.name || '').toLowerCase();
          m.material = mn.includes('crumb') ? this.crumbMat : material;
          m.castShadow = true;
          m.receiveShadow = true;
        }
      });
    }
    cutGroup.add(bottomHalf, topHalf);
    cutGroup.visible = false;
    group.add(cutGroup);

    const fillings = new Map<string, THREE.Object3D>();
    this.fillingTemplates.forEach((tmpl, key) => {
      const clone = tmpl.clone(true);
      clone.visible = false;
      this.enableShadows(clone, false, true);
      group.add(clone);
      fillings.set(key, clone);
    });

    const blobShadow = new THREE.Mesh(this.blobShadowGeo, this.blobShadowMat);
    blobShadow.rotation.x = -Math.PI * 0.5;
    blobShadow.visible = false;
    group.add(blobShadow);

    this.tagInteractive(group, `piece:${piece.id}`);
    this.root.add(group);

    const vis: ActivePieceVisual = {
      id: piece.id,
      group,
      wholeMesh,
      cutGroup,
      topHalf,
      bottomHalf,
      uniforms,
      fillings,
      blobShadow,
      targetPos: this.trayCenter.clone(),
      targetRotY: 0.2,
      targetTiltX: 0,
    };
    group.position.copy(vis.targetPos);
    this.pieceVisuals.set(piece.id, vis);
    return vis;
  }

  private resolveVisualPreset(piece: CroissantPiece): CroissantVisualPreset {
    if (piece.soggy || piece.qualityState === 'gomoso') return 'soggy';
    if (piece.burntTips || piece.qualityState === 'quemado') return 'burnt';
    if (
      piece.qualityState === 'optimo' ||
      piece.qualityState === 'listo_para_reposo' ||
      piece.hasCompletedThermalCycle
    ) {
      return 'golden';
    }
    if (piece.origin === 'congelado') return 'frozen';
    if (piece.origin === 'refrigerado') return 'refrigerated';
    if (piece.origin === 'dia_anterior' || piece.dry || piece.qualityState === 'caducado') {
      return 'day_old';
    }
    return 'fresh';
  }

  syncFromSnapshot(snap: POESnapshot): void {
    this.vitrineOpenState = snap.vitrine.isOpen;

    // 1. ForbiddenBadge del microondas oculto hasta fallo/feedback (GDD v2 §6.1.D)
    if (this.microwaveForbiddenBadge) {
      this.microwaveForbiddenBadge.visible = snap.forbiddenBadgeRevealed;
    }

    // 2. Charola sucia visible en 1B hasta retirarla
    if (this.dirtyTrayGroup) {
      this.dirtyTrayGroup.visible =
        !this.showcaseVisible && !snap.hygiene.dirtyTrayRemoved && snap.step === '1B_superficies';
    }

    // 3. Stock visual en vitrina
    if (this.vitrineInstancedFresh) {
      this.vitrineInstancedFresh.count = Math.min(3, Math.max(0, snap.vitrine.stock.fresco));
    }
    if (this.vitrineInstancedOld) {
      this.vitrineInstancedOld.count = Math.min(3, Math.max(0, snap.vitrine.stock.dia_anterior));
    }

    // 4. Actualizar LCDs de hornos
    const convSlot = snap.ovenSlots.find((s) => s.equipment === 'conveccion' && !s.completed);
    if (convSlot) {
      const rem = Math.max(0, Math.ceil(convSlot.targetPoeS - convSlot.poeElapsedS));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, '0');
      const cfg = convSlot.config as { temperatureC?: number };
      updateOvenLcd(this.lcdConvection, 'HORNEANDO', `${cfg.temperatureC ?? 170}°C`, `${mm}:${ss}`, '#ffb74d', true);
    } else {
      updateOvenLcd(this.lcdConvection, 'CONVECCIÓN', '170°C', 'M-BAJA', '#7ef09a', false);
    }

    const rapidSlot = snap.ovenSlots.find((s) => s.equipment === 'horno_rapido' && !s.completed);
    if (rapidSlot) {
      const rem = Math.max(0, Math.ceil(rapidSlot.targetPoeS - rapidSlot.poeElapsedS));
      updateOvenLcd(this.lcdRapid, 'PANADERÍA', `00:${String(rem).padStart(2, '0')}`, '180°C 20/60%', '#5ce1e6', true);
    } else {
      updateOvenLcd(this.lcdRapid, 'RÁPIDO', '180°C', '20%MW 60%AIR', '#5ce1e6', false);
    }

    const toastSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);
    if (toastSlot) {
      const rem = Math.max(0, Math.ceil(toastSlot.targetPoeS - toastSlot.poeElapsedS));
      const mm = Math.floor(rem / 60);
      const ss = String(rem % 60).padStart(2, '0');
      const alert = toastSlot.min3AlertTriggered && !toastSlot.min3Watched;
      updateOvenLcd(
        this.lcdToaster,
        alert ? '⚠ MIN 3!' : 'TOSTADOR',
        `${mm}:${ss}`,
        alert ? 'VIGILAR' : '160°C',
        alert ? '#ff5c5c' : '#ffb74d',
        true
      );
    } else {
      updateOvenLcd(this.lcdToaster, 'TOSTADOR', '160°C', '3:30', '#ffb74d', false);
    }

    // 5. Papel encerado con guías dinámicas (>= 3 cm verde / < 3 cm rojo)
    const trayPieces = snap.pieces.filter((p) => p.location === 'charola');
    const itemPositions = trayPieces.map((p) => {
      const px = p.trayPosition?.x ?? 0;
      const pz = p.trayPosition?.z ?? 0;
      const u = THREE.MathUtils.clamp((px + 0.182) / 0.364, 0.08, 0.92);
      const v = THREE.MathUtils.clamp((pz + 0.132) / 0.264, 0.08, 0.92);
      const violated =
        snap.traySpacing.edgeViolations.includes(p.id) ||
        snap.traySpacing.pairs.some((pr) => !pr.valid && (pr.aId === p.id || pr.bId === p.id));
      return { u, v, ok: !violated };
    });
    updateParchmentTexture(this.parchmentOverlay, {
      dirty: false,
      showGuides: true,
      spacingOk: snap.traySpacing.valid,
      itemPositions,
    });

    // 6. Sincronizar croissants activos
    const completedTaskIds = new Set(snap.tasks.filter((t) => t.completed).map((t) => t.id));
    const liveIds = new Set<string>();
    const rackPieces = snap.pieces.filter((p) => p.location === 'rejilla');
    const stagingPieces = snap.pieces.filter((p) => p.location === 'staging_hornos');
    const platePieces = snap.pieces.filter(
      (p) => p.location === 'plato' && !(p.taskId !== null && completedTaskIds.has(p.taskId))
    );

    for (const piece of snap.pieces) {
      if (
        piece.location === 'merma' ||
        piece.location === 'vitrina' ||
        piece.location === 'refrigeracion_lista' ||
        (piece.location === 'plato' && piece.taskId !== null && completedTaskIds.has(piece.taskId))
      ) {
        continue;
      }

      liveIds.add(piece.id);
      const isNew = !this.pieceVisuals.has(piece.id);
      const vis = this.getOrCreatePieceVisual(piece);
      vis.group.visible = piece.location !== 'horno';

      applyCroissantPreset(vis.uniforms, this.resolveVisualPreset(piece), piece.wetness);

      const isCut = piece.cutStyle === 'cortado_longitudinal';
      vis.wholeMesh.visible = !isCut;
      vis.cutGroup.visible = isCut;
      const hasAnyFill = piece.fillingVariant !== 'ninguno' || piece.coldIngredientsAdded.length > 0;
      vis.topHalf.position.y = isCut ? (hasAnyFill ? 0.011 : 0.002) : 0;
      vis.topHalf.rotation.x = isCut && hasAnyFill ? -0.14 : 0;

      vis.fillings.forEach((f) => {
        f.visible = false;
      });
      if (piece.coldIngredientsAdded.includes('ham') || piece.fillingVariant === 'jamon_queso') {
        const f = vis.fillings.get('FillingHam');
        if (f) f.visible = true;
      }
      if (piece.coldIngredientsAdded.includes('cheese') || piece.fillingVariant === 'jamon_queso') {
        const f = vis.fillings.get('FillingColdCheese');
        if (f) f.visible = true;
      }
      if (piece.coldIngredientsAdded.includes('salad') || piece.fillingVariant === 'ensalada') {
        const f = vis.fillings.get('FillingSalad');
        if (f) f.visible = true;
      }
      if (piece.fillingVariant === 'queso_gratinar') {
        const f = vis.fillings.get('FillingMeltedCheese');
        if (f) f.visible = true;
      } else if (piece.fillingVariant === 'chocolate') {
        const f = vis.fillings.get('FillingChocolate');
        if (f) f.visible = true;
      } else if (piece.fillingVariant === 'almendra') {
        const f = vis.fillings.get('FillingAlmond');
        if (f) f.visible = true;
      }

      if (this.draggingPieceId !== piece.id) {
        vis.blobShadow.visible = false;
        vis.targetTiltX = 0;

        if (piece.location === 'charola') {
          const lx = piece.trayPosition?.x ?? 0;
          const lz = piece.trayPosition?.z ?? 0;
          vis.targetPos.set(this.trayCenter.x + lx, this.trayCenter.y, this.trayCenter.z + lz);
          vis.targetRotY = piece.trayPosition?.rotationY ?? 1.45;
        } else if (piece.location === 'staging_hornos') {
          const idx = Math.max(0, stagingPieces.findIndex((p) => p.id === piece.id));
          const offX = (idx - (stagingPieces.length - 1) * 0.5) * 0.14;
          vis.targetPos.set(this.ovenStagingCenter.x + offX, this.ovenStagingCenter.y, this.ovenStagingCenter.z);
          vis.targetRotY = 1.4;
        } else if (piece.location === 'tabla_corte') {
          vis.targetPos.set(this.boardCenter.x, this.boardCenter.y, this.boardCenter.z);
          vis.targetRotY = 0.04;
        } else if (piece.location === 'rejilla') {
          const idx = Math.max(0, rackPieces.findIndex((p) => p.id === piece.id));
          const offX = (idx - (rackPieces.length - 1) * 0.5) * 0.11;
          vis.targetPos.set(this.rackCenter.x + offX, this.rackCenter.y, this.rackCenter.z);
          vis.targetRotY = 1.35;
        } else if (piece.location === 'plato') {
          const idx = Math.max(0, platePieces.findIndex((p) => p.id === piece.id));
          const offX = platePieces.length > 1 ? (idx - 0.5) * 0.07 : 0;
          vis.targetPos.set(this.plateCenter.x + offX, this.plateCenter.y, this.plateCenter.z);
          vis.targetRotY = 0.12;
        } else if (piece.location === 'expositor') {
          const exX = piece.auditId === 'pieza_a' ? -0.14 : 0.12;
          vis.targetPos.set(exX, this.trayCenter.y, this.trayCenter.z);
          vis.targetRotY = 0.16;
          vis.targetTiltX = piece.inspectedBase ? -0.45 : 0;
        } else if (piece.location === 'esperando_merma') {
          if (piece.auditId === 'pieza_b') {
            vis.targetPos.set(this.wasteBinPos.x, 0.39, this.wasteBinPos.z);
            vis.targetRotY = 0.3;
          } else {
            vis.targetPos.set(this.ovenStagingCenter.x, this.ovenStagingCenter.y, this.ovenStagingCenter.z);
            vis.targetRotY = 0.25;
          }
        }

        if (isNew) {
          vis.group.position.copy(vis.targetPos);
          vis.group.rotation.y = vis.targetRotY;
        }
      }
    }

    const inactiveIds: string[] = [];
    for (const [id, vis] of this.pieceVisuals) {
      if (!liveIds.has(id)) {
        vis.group.visible = false;
        const p = snap.pieces.find((x) => x.id === id);
        const retired =
          !p ||
          p.location === 'merma' ||
          (p.location === 'plato' && p.taskId !== null && completedTaskIds.has(p.taskId));
        if (retired) {
          inactiveIds.push(id);
        }
      }
    }
    for (const id of inactiveIds) {
      const vis = this.pieceVisuals.get(id);
      if (!vis) continue;
      this.root.remove(vis.group);
      (vis.wholeMesh.material as THREE.Material).dispose();
      const idx = this.interactiveObjects.indexOf(vis.group);
      if (idx >= 0) this.interactiveObjects.splice(idx, 1);
      this.pieceVisuals.delete(id);
    }
  }

  update(dt: number, snap: POESnapshot): void {
    const safeDt = Math.min(dt, 0.08);
    const lerpK = 1 - Math.exp(-10 * safeDt);

    // 1. Puertas y cajones animados
    if (this.vitrineDoorPivot) {
      const targetAngle = snap.vitrine.isOpen ? -1.42 : 0;
      this.vitrineDoorPivot.rotation.y = THREE.MathUtils.lerp(this.vitrineDoorPivot.rotation.y, targetAngle, lerpK);
    }
    if (this.fridgeDrawer) {
      const tz = snap.coldStorage.fridgeDoorOpen ? 0.44 : 0.304;
      this.fridgeDrawer.position.z = THREE.MathUtils.lerp(this.fridgeDrawer.position.z, tz, lerpK);
    }
    if (this.freezerDrawer) {
      const tz = snap.coldStorage.freezerDoorOpen ? 0.44 : 0.304;
      this.freezerDrawer.position.z = THREE.MathUtils.lerp(this.freezerDrawer.position.z, tz, lerpK);
    }

    const convActive = snap.ovenSlots.some((s) => s.equipment === 'conveccion' && !s.completed);
    const rapidActive = snap.ovenSlots.some((s) => s.equipment === 'horno_rapido' && !s.completed);
    const toasterSlot = snap.ovenSlots.find((s) => s.equipment === 'tostador' && !s.completed);

    if (this.convectionDoorPivot) {
      this.convectionDoorPivot.rotation.x = THREE.MathUtils.lerp(
        this.convectionDoorPivot.rotation.x,
        convActive ? 0 : 0.04,
        lerpK
      );
    }
    if (this.rapidDoorPivot) {
      this.rapidDoorPivot.rotation.x = THREE.MathUtils.lerp(
        this.rapidDoorPivot.rotation.x,
        rapidActive ? 0 : 0.02,
        lerpK
      );
    }
    if (this.toasterDoorPivot) {
      this.toasterDoorPivot.rotation.x = THREE.MathUtils.lerp(
        this.toasterDoorPivot.rotation.x,
        toasterSlot ? 0 : 0.04,
        lerpK
      );
    }

    // 2. Resistencias tostador Min 3 (#FF6B2B)
    if (this.toasterCoilMat) {
      const min3 = Boolean(toasterSlot && toasterSlot.min3AlertTriggered && !toasterSlot.min3Watched);
      const targetEmit = min3
        ? 2.8 + Math.sin(performance.now() * 0.018) * 1.1
        : toasterSlot
          ? 1.15
          : 0.15;
      this.toasterCoilMat.emissiveIntensity = THREE.MathUtils.lerp(
        this.toasterCoilMat.emissiveIntensity,
        targetEmit,
        lerpK
      );
      if (min3 && Math.random() < 0.25) {
        this.particles.emitToasterGlow(new THREE.Vector3(1.56, COUNTER_TOP_Y, 0.06));
      }
    }

    // 3. Croissants y vapor
    for (const vis of this.pieceVisuals.values()) {
      if (!vis.group.visible) continue;
      vis.group.position.lerp(vis.targetPos, lerpK);
      vis.group.rotation.y = THREE.MathUtils.lerp(vis.group.rotation.y, vis.targetRotY, lerpK);
      vis.group.rotation.x = THREE.MathUtils.lerp(vis.group.rotation.x, vis.targetTiltX, lerpK);
    }

    if (this.showcaseVisible) {
      this.particles.emitSteamAt(this.showcaseSteamPos, safeDt);
    } else {
      const steamingPiece = snap.pieces.find(
        (p) => p.location === 'rejilla' || (p.location === 'plato' && p.hasCompletedThermalCycle)
      );
      if (steamingPiece) {
        const vis = this.pieceVisuals.get(steamingPiece.id);
        if (vis && vis.group.visible) this.particles.emitSteamAt(vis.group.position, safeDt);
      }
    }

    // 4. Utensilios animados
    if (this.sprayBottleObj) {
      if (this.sprayAnimTimer > 0) {
        this.sprayAnimTimer = Math.max(0, this.sprayAnimTimer - safeDt);
        const s = Math.sin((this.sprayAnimTimer / 0.55) * Math.PI);
        this.sprayBottleObj.position.set(
          THREE.MathUtils.lerp(0.18, this.sprayTargetPos.x + 0.10, s),
          COUNTER_TOP_Y + 0.09 * s,
          THREE.MathUtils.lerp(-0.05, this.sprayTargetPos.z, s)
        );
        this.sprayBottleObj.rotation.z = 0.28 * s;
      } else {
        this.sprayBottleObj.position.lerp(new THREE.Vector3(0.18, COUNTER_TOP_Y, -0.05), lerpK);
        this.sprayBottleObj.rotation.z = THREE.MathUtils.lerp(this.sprayBottleObj.rotation.z, 0, lerpK);
      }
    }

    if (this.probeObj) {
      if (this.probeAnimTimer > 0) {
        this.probeAnimTimer = Math.max(0, this.probeAnimTimer - safeDt);
        const progress = 1 - this.probeAnimTimer / this.probeDuration;
        const p = this.probeTargetPos.clone().add(new THREE.Vector3(0.05, 0.035, 0.02));
        this.probeObj.position.lerp(p, lerpK * 1.6);
        this.probeObj.rotation.set(0.24, -0.15, -0.32);

        const curTemp = THREE.MathUtils.lerp(24.0, this.probeEndTempC, Math.min(1, progress * 1.15));
        const status =
          progress >= 0.92 ? (this.probeEndPassed ? 'ok' : 'low') : 'measuring';
        updateProbeLcd(this.lcdProbe, Number(curTemp.toFixed(1)), status);
      } else {
        this.probeObj.position.lerp(this.probeHomePos, lerpK);
        this.probeObj.rotation.x = THREE.MathUtils.lerp(this.probeObj.rotation.x, -Math.PI * 0.5, lerpK);
        this.probeObj.rotation.y = THREE.MathUtils.lerp(this.probeObj.rotation.y, 0, lerpK);
        this.probeObj.rotation.z = THREE.MathUtils.lerp(this.probeObj.rotation.z, Math.PI * 0.48, lerpK);
      }
    }

    if (this.knifeObj) {
      if (this.cutAnimTimer > 0) {
        this.cutAnimTimer = Math.max(0, this.cutAnimTimer - safeDt);
        const w = Math.sin(this.cutAnimTimer * 28) * 0.04;
        this.knifeObj.position.set(this.boardCenter.x + w, COUNTER_TOP_Y + 0.045, this.boardCenter.z);
      } else {
        this.knifeObj.position.lerp(new THREE.Vector3(-0.46, COUNTER_TOP_Y + 0.016, 0.27), lerpK);
      }
    }

    if (this.tongsObj) {
      const raised = snap.hygiene.utensilEquipped === 'pinzas';
      const ty = raised ? COUNTER_TOP_Y + 0.018 : COUNTER_TOP_Y;
      this.tongsObj.position.y = THREE.MathUtils.lerp(this.tongsObj.position.y, ty, lerpK);
    }

    // 5. Cliente animado Tripo
    if (this.customerMixer) this.customerMixer.update(safeDt);
    if (this.customerGroup && this.customerReactionTimer > 0) {
      this.customerReactionTimer = Math.max(0, this.customerReactionTimer - safeDt);
      const bob = Math.sin(this.customerReactionTimer * 8) * 0.025;
      this.customerGroup.position.y = this.customerBaseY + Math.max(0, bob);
    } else if (this.customerGroup) {
      this.customerGroup.position.y = THREE.MathUtils.lerp(this.customerGroup.position.y, this.customerBaseY, lerpK);
    }

    this.particles.update(safeDt);
  }
}
