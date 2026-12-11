import * as THREE from 'three';

export type CroissantVisualPreset =
  | 'frozen'
  | 'refrigerated'
  | 'fresh'
  | 'day_old'
  | 'golden'
  | 'burnt'
  | 'soggy';

export interface CroissantUniforms {
  uFrost: { value: number };
  uWetness: { value: number };
  uGold: { value: number };
  uBurnMask: { value: number };
  uSoggy: { value: number };
}

let cachedCrustNormal: THREE.CanvasTexture | null = null;
let cachedCrustAlbedo: THREE.CanvasTexture | null = null;
let cachedCrumbMap: THREE.CanvasTexture | null = null;
let cachedCrumbBump: THREE.CanvasTexture | null = null;

/**
 * Genera mapas procedurales de alta calidad (<= 512 px) para el hojaldre laminado
 * y la miga alveolada interior (#F5DFB0), sin dependencias externas.
 */
function ensurePastryTextures(): {
  crustAlbedo: THREE.CanvasTexture;
  crustNormal: THREE.CanvasTexture;
  crumbMap: THREE.CanvasTexture;
  crumbBump: THREE.CanvasTexture;
} {
  if (cachedCrustAlbedo && cachedCrustNormal && cachedCrumbMap && cachedCrumbBump) {
    return {
      crustAlbedo: cachedCrustAlbedo,
      crustNormal: cachedCrustNormal,
      crumbMap: cachedCrumbMap,
      crumbBump: cachedCrumbBump,
    };
  }

  // 1. Albedo & Normal laminar del hojaldre (512x512)
  const w = 512;
  const h = 512;
  const albCanvas = document.createElement('canvas');
  albCanvas.width = w;
  albCanvas.height = h;
  const actx = albCanvas.getContext('2d')!;

  const hCanvas = document.createElement('canvas');
  hCanvas.width = w;
  hCanvas.height = h;
  const hctx = hCanvas.getContext('2d')!;

  // Base dorada cálida con variación por capas U (7 pliegues x 2 = 14 bandas)
  const imgA = actx.createImageData(w, h);
  const heights = new Float32Array(w * h);

  const hash = (x: number, y: number): number => {
    const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
    return n - Math.floor(n);
  };

  for (let y = 0; y < h; y++) {
    const v = y / h;
    for (let x = 0; x < w; x++) {
      const u = x / w;
      // 7 pliegues principales + finas láminas de hojaldre paralelas
      const mainFold = Math.sin(u * Math.PI * 7.0);
      const fineLayers = Math.sin(u * Math.PI * 42.0 + Math.sin(v * Math.PI * 6.0) * 0.7);
      const microFlake = Math.sin(u * Math.PI * 95.0 + v * 14.0) * 0.5 + 0.5;
      const blister = hash(Math.floor(x / 5), Math.floor(y / 5));

      const foldCrest = Math.pow(Math.max(0, mainFold * 0.5 + 0.5), 0.75);
      const groove = Math.pow(Math.max(0, 1.0 - Math.abs(Math.sin(u * Math.PI * 3.5))), 3.0);

      // Altura laminar para derivar normal map
      const hVal =
        0.52 * foldCrest +
        0.22 * (fineLayers * 0.5 + 0.5) +
        0.14 * microFlake +
        0.12 * blister -
        0.25 * groove;
      heights[y * w + x] = hVal;

      // Color rico de corteza horneada fiel a concepto-1.png: crestas miel tostada (#DC8126), surcos caramelo profundo (#7A360D)
      const shade = 0.56 + 0.44 * foldCrest - 0.34 * groove + 0.09 * (fineLayers * 0.5) + 0.05 * (blister - 0.5);
      const r = Math.min(255, Math.max(0, Math.round(218 * shade + 24 * foldCrest)));
      const g = Math.min(255, Math.max(0, Math.round(124 * shade + 10 * foldCrest - 22 * groove)));
      const b = Math.min(255, Math.max(0, Math.round(42 * shade - 14 * groove)));

      const idx = (y * w + x) * 4;
      imgA.data[idx] = r;
      imgA.data[idx + 1] = g;
      imgA.data[idx + 2] = b;
      imgA.data[idx + 3] = 255;
    }
  }
  actx.putImageData(imgA, 0, 0);

  // Derivar Normal Map desde alturas
  const imgN = hctx.createImageData(w, h);
  const strength = 2.8;
  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;
      const dx = (heights[y * w + xp] - heights[y * w + xm]) * strength;
      const dy = (heights[yp * w + x] - heights[ym * w + x]) * strength;
      const invLen = 1.0 / Math.hypot(dx, dy, 1.0);
      const nx = -dx * invLen;
      const ny = -dy * invLen;
      const nz = invLen;
      const idx = (y * w + x) * 4;
      imgN.data[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      imgN.data[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      imgN.data[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      imgN.data[idx + 3] = 255;
    }
  }
  hctx.putImageData(imgN, 0, 0);

  // 2. Interior alveolado poroso (#F5DFB0) 256x256
  const cw = 256;
  const crumbCanvas = document.createElement('canvas');
  crumbCanvas.width = cw;
  crumbCanvas.height = cw;
  const cctx = crumbCanvas.getContext('2d')!;
  cctx.fillStyle = '#F5DFB0';
  cctx.fillRect(0, 0, cw, cw);

  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = cw;
  bumpCanvas.height = cw;
  const bctx = bumpCanvas.getContext('2d')!;
  bctx.fillStyle = '#d8d8d8';
  bctx.fillRect(0, 0, cw, cw);

  // Alveolos esponjosos de panadería artesanal
  for (let i = 0; i < 190; i++) {
    const px = hash(i, 1.3) * cw;
    const py = hash(i, 7.9) * cw;
    const rx = 3 + hash(i, 3.7) * 11;
    const ry = 2 + hash(i, 5.1) * 7;
    const rot = hash(i, 9.2) * Math.PI;

    cctx.save();
    cctx.translate(px, py);
    cctx.rotate(rot);
    const g = cctx.createRadialGradient(0, 0, 0.5, 0, 0, rx);
    g.addColorStop(0, '#C89E5C');
    g.addColorStop(0.65, '#DFBC7E');
    g.addColorStop(1, 'rgba(245, 223, 176, 0)');
    cctx.fillStyle = g;
    cctx.beginPath();
    cctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
    cctx.fill();
    cctx.restore();

    bctx.save();
    bctx.translate(px, py);
    bctx.rotate(rot);
    bctx.fillStyle = 'rgba(40, 40, 40, 0.72)';
    bctx.beginPath();
    bctx.ellipse(0, 0, rx * 0.85, ry * 0.85, 0, 0, Math.PI * 2);
    bctx.fill();
    bctx.restore();
  }

  cachedCrustAlbedo = new THREE.CanvasTexture(albCanvas);
  cachedCrustAlbedo.colorSpace = THREE.SRGBColorSpace;
  cachedCrustAlbedo.wrapS = THREE.RepeatWrapping;
  cachedCrustAlbedo.wrapT = THREE.RepeatWrapping;

  cachedCrustNormal = new THREE.CanvasTexture(hCanvas);
  cachedCrustNormal.wrapS = THREE.RepeatWrapping;
  cachedCrustNormal.wrapT = THREE.RepeatWrapping;

  cachedCrumbMap = new THREE.CanvasTexture(crumbCanvas);
  cachedCrumbMap.colorSpace = THREE.SRGBColorSpace;
  cachedCrumbMap.wrapS = THREE.RepeatWrapping;
  cachedCrumbMap.wrapT = THREE.RepeatWrapping;

  cachedCrumbBump = new THREE.CanvasTexture(bumpCanvas);
  cachedCrumbBump.wrapS = THREE.RepeatWrapping;
  cachedCrumbBump.wrapT = THREE.RepeatWrapping;

  return {
    crustAlbedo: cachedCrustAlbedo,
    crustNormal: cachedCrustNormal,
    crumbMap: cachedCrumbMap,
    crumbBump: cachedCrumbBump,
  };
}

/**
 * Mueve el atributo de color exportado por Blender (`color` / `COLOR_0`) a `aPastryMask`
 * para evitar que Three.js lo trate como tinte RGB estándar y garantizar compatibilidad WebGL2.
 */
export function prepareCroissantGeometry(geometry: THREE.BufferGeometry): void {
  if (geometry.getAttribute('aPastryMask')) return;
  const col = geometry.getAttribute('color');
  if (col) {
    const count = col.count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = col.getX(i);
      arr[i * 3 + 1] = col.getY(i);
      arr[i * 3 + 2] = col.getZ(i);
    }
    geometry.setAttribute('aPastryMask', new THREE.BufferAttribute(arr, 3));
    geometry.deleteAttribute('color');
  } else {
    const count = geometry.getAttribute('position').count;
    const arr = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      arr[i * 3] = 0.25;
      arr[i * 3 + 1] = 0.85;
      arr[i * 3 + 2] = 0.7;
    }
    geometry.setAttribute('aPastryMask', new THREE.BufferAttribute(arr, 3));
  }
}

export function createCroissantCrustMaterial(): {
  material: THREE.MeshStandardMaterial;
  uniforms: CroissantUniforms;
} {
  const { crustAlbedo, crustNormal } = ensurePastryTextures();
  const uniforms: CroissantUniforms = {
    uFrost: { value: 0.0 },
    uWetness: { value: 0.0 },
    uGold: { value: 0.5 },
    uBurnMask: { value: 0.0 },
    uSoggy: { value: 0.0 },
  };

  const material = new THREE.MeshStandardMaterial({
    map: crustAlbedo,
    normalMap: crustNormal,
    normalScale: new THREE.Vector2(1.05, 1.05),
    roughness: 0.52,
    metalness: 0.0,
    envMapIntensity: 0.85,
  });

  material.onBeforeCompile = (shader) => {
    shader.uniforms.uFrost = uniforms.uFrost;
    shader.uniforms.uWetness = uniforms.uWetness;
    shader.uniforms.uGold = uniforms.uGold;
    shader.uniforms.uBurnMask = uniforms.uBurnMask;
    shader.uniforms.uSoggy = uniforms.uSoggy;

    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
        attribute vec3 aPastryMask;
        varying vec3 vPastryMask;
        uniform float uSoggy;`
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        vPastryMask = aPastryMask;
        // Microondas: volumen desinflado (-12% escala Y)
        transformed.y *= (1.0 - 0.14 * uSoggy);`
      );

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec3 vPastryMask;
        uniform float uFrost;
        uniform float uWetness;
        uniform float uGold;
        uniform float uBurnMask;
        uniform float uSoggy;`
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        float tipBaseMask = vPastryMask.r;
        float creaseAO = mix(0.68, 1.08, vPastryMask.g);
        float topGlaze = vPastryMask.b;

        // 1. Base fresco/día anterior mate (#C9934B / #B5844A) vs Dorado crujiente (#D4822A + pliegues #8F4815)
        vec3 paleColor = vec3(0.91, 0.83, 0.66);
        vec3 goldenTint = mix(vec3(0.86, 0.72, 0.52), vec3(1.12, 0.88, 0.56), uGold);
        diffuseColor.rgb *= goldenTint * creaseAO;
        // Brillo mantequilloso cálido en crestas cuando está dorado óptimo
        diffuseColor.rgb += vec3(0.09, 0.045, 0.01) * topGlaze * uGold;

        // 2. Estado Pre-horneado / Congelado (#E8D4A8 + escarcha cristalina #EEF6FA)
        diffuseColor.rgb = mix(diffuseColor.rgb, paleColor * creaseAO, uFrost * 0.72);
        float frostEdge = smoothstep(0.35, 0.95, topGlaze + tipBaseMask * 0.45);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.93, 0.96, 0.98), uFrost * frostEdge * 0.42);

        // 3. Estado Quemado en puntas y base (#3A2318 / #1B120E)
        float burn = clamp(uBurnMask * (0.28 + 1.15 * tipBaseMask), 0.0, 1.0);
        vec3 charCol = mix(vec3(0.22, 0.13, 0.09), vec3(0.08, 0.05, 0.04), burn);
        diffuseColor.rgb = mix(diffuseColor.rgb, charCol, smoothstep(0.15, 0.85, burn));

        // 4. Estado Gomoso Microondas (#9E8464 / #7D6952 colapsado y apagado)
        vec3 soggyCol = mix(vec3(0.56, 0.47, 0.36), vec3(0.45, 0.38, 0.30), 1.0 - topGlaze);
        diffuseColor.rgb = mix(diffuseColor.rgb, soggyCol, uSoggy * 0.82);`
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Calibración roughness según style-guide:
        // Congelado 0.78 | Fresco/Día anterior 0.68-0.74 | Dorado 0.38-0.46 | Atomizado 0.42 | Quemado 0.88 | Gomoso 0.32
        float baseR = mix(0.72, 0.40, uGold);
        baseR = mix(baseR, 0.78, uFrost);
        baseR = mix(baseR, 0.40, uWetness * vPastryMask.b);
        baseR = mix(baseR, 0.90, clamp(uBurnMask * (0.3 + vPastryMask.r), 0.0, 1.0));
        baseR = mix(baseR, 0.32, uSoggy);
        roughnessFactor = clamp(baseR, 0.22, 0.95);`
      );
  };

  material.customProgramCacheKey = () => 'croissant-pastry-v1';
  return { material, uniforms };
}

export function createCrumbMaterial(): THREE.MeshStandardMaterial {
  const { crumbMap, crumbBump } = ensurePastryTextures();
  return new THREE.MeshStandardMaterial({
    map: crumbMap,
    bumpMap: crumbBump,
    bumpScale: 0.008,
    roughness: 0.86,
    metalness: 0.0,
    envMapIntensity: 0.45,
  });
}

export function applyCroissantPreset(
  uniforms: CroissantUniforms,
  preset: CroissantVisualPreset,
  wetness = 0
): void {
  uniforms.uWetness.value = wetness;
  switch (preset) {
    case 'frozen':
      uniforms.uFrost.value = 1.0;
      uniforms.uGold.value = 0.05;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'refrigerated':
      uniforms.uFrost.value = 0.55;
      uniforms.uGold.value = 0.15;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'fresh':
      uniforms.uFrost.value = 0.0;
      uniforms.uGold.value = 0.52;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'day_old':
      uniforms.uFrost.value = 0.0;
      uniforms.uGold.value = 0.25;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'golden':
      uniforms.uFrost.value = 0.0;
      uniforms.uGold.value = 1.0;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'burnt':
      uniforms.uFrost.value = 0.0;
      uniforms.uGold.value = 0.85;
      uniforms.uBurnMask.value = 1.0;
      uniforms.uSoggy.value = 0.0;
      break;
    case 'soggy':
      uniforms.uFrost.value = 0.0;
      uniforms.uGold.value = 0.15;
      uniforms.uBurnMask.value = 0.0;
      uniforms.uSoggy.value = 1.0;
      break;
  }
}
