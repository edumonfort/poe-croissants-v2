import * as THREE from 'three';

type ParticleKind = 'steam' | 'spray' | 'sparkle' | 'bubble' | 'glow';

interface ParticleSlot {
  active: boolean;
  kind: ParticleKind;
  age: number;
  life: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  baseScale: number;
  endScale: number;
  maxOpacity: number;
  color: THREE.Color;
  additive: boolean;
}

const VERT_SHADER = /* glsl */ `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  varying float vAlpha;
  varying vec3 vColor;
  uniform float uPixelRatio;

  void main() {
    vAlpha = aAlpha;
    vColor = aColor;
    vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
    float dist = max(0.35, -mvPos.z);
    gl_PointSize = clamp((aSize * 540.0 * uPixelRatio) / dist, 0.0, 140.0);
    gl_Position = projectionMatrix * mvPos;
  }
`;

const FRAG_SHADER = /* glsl */ `
  varying float vAlpha;
  varying vec3 vColor;

  void main() {
    if (vAlpha <= 0.005) discard;
    vec2 p = gl_PointCoord - vec2(0.5);
    float d = length(p) * 2.0;
    if (d > 1.0) discard;
    float soft = smoothstep(1.0, 0.08, d);
    float alpha = soft * soft * vAlpha;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

interface PointBucket {
  points: THREE.Points;
  posAttr: THREE.BufferAttribute;
  sizeAttr: THREE.BufferAttribute;
  alphaAttr: THREE.BufferAttribute;
  colorAttr: THREE.BufferAttribute;
  material: THREE.ShaderMaterial;
}

function createPointBucket(maxCount: number, additive: boolean, name: string): PointBucket {
  const geo = new THREE.BufferGeometry();
  const posAttr = new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3);
  const sizeAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const alphaAttr = new THREE.BufferAttribute(new Float32Array(maxCount), 1);
  const colorAttr = new THREE.BufferAttribute(new Float32Array(maxCount * 3), 3);
  posAttr.setUsage(THREE.DynamicDrawUsage);
  sizeAttr.setUsage(THREE.DynamicDrawUsage);
  alphaAttr.setUsage(THREE.DynamicDrawUsage);
  colorAttr.setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posAttr);
  geo.setAttribute('aSize', sizeAttr);
  geo.setAttribute('aAlpha', alphaAttr);
  geo.setAttribute('aColor', colorAttr);
  geo.setDrawRange(0, 0);

  const material = new THREE.ShaderMaterial({
    vertexShader: VERT_SHADER,
    fragmentShader: FRAG_SHADER,
    uniforms: {
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 1.75) },
    },
    transparent: true,
    depthWrite: false,
    blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, material);
  points.name = name;
  points.frustumCulled = false;
  points.visible = false;
  return { points, posAttr, sizeAttr, alphaAttr, colorAttr, material };
}

/**
 * Pool ligero de partículas 3D renderizado en <= 2 draw calls (THREE.Points):
 * - 1 draw call para vapor suave (NormalBlending)
 * - 1 draw call para spray, destellos, burbujas y brillo tostador (AdditiveBlending)
 * Cero sprites individuales, cero EffectComposer / Bloom (objetivo 60 FPS móvil).
 */
export class ParticleFX {
  readonly group = new THREE.Group();
  private readonly slots: ParticleSlot[] = [];
  private readonly steamBucket: PointBucket;
  private readonly additiveBucket: PointBucket;
  private steamTimer = 0;

  constructor(maxParticles = 24) {
    this.group.name = 'ParticleFX';
    this.steamBucket = createPointBucket(maxParticles, false, 'ParticlesSteam');
    this.additiveBucket = createPointBucket(maxParticles, true, 'ParticlesAdditive');
    this.group.add(this.steamBucket.points, this.additiveBucket.points);

    for (let i = 0; i < maxParticles; i++) {
      this.slots.push({
        active: false,
        kind: 'steam',
        age: 0,
        life: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        baseScale: 0.05,
        endScale: 0.14,
        maxOpacity: 0.5,
        color: new THREE.Color('#fffaf0'),
        additive: false,
      });
    }
  }

  private acquire(): ParticleSlot {
    for (const s of this.slots) {
      if (!s.active) return s;
    }
    let oldest = this.slots[0];
    for (const s of this.slots) {
      if (s.age / s.life > oldest.age / oldest.life) oldest = s;
    }
    return oldest;
  }

  private spawn(
    kind: ParticleKind,
    pos: THREE.Vector3,
    vel: THREE.Vector3,
    life: number,
    baseScale: number,
    endScale: number,
    maxOpacity: number,
    colorHex: string,
    additive = true
  ): void {
    const slot = this.acquire();
    slot.active = true;
    slot.kind = kind;
    slot.age = 0;
    slot.life = life;
    slot.pos.copy(pos);
    slot.vel.copy(vel);
    slot.baseScale = baseScale;
    slot.endScale = endScale;
    slot.maxOpacity = maxOpacity;
    slot.color.set(colorHex);
    slot.additive = additive;
  }

  emitSteamAt(worldPos: THREE.Vector3, dt: number): void {
    this.steamTimer += dt;
    if (this.steamTimer < 0.34) return;
    this.steamTimer = 0;
    const p = worldPos.clone();
    p.x += (Math.random() - 0.5) * 0.05;
    p.z += (Math.random() - 0.5) * 0.03;
    p.y += 0.035;
    this.spawn(
      'steam',
      p,
      new THREE.Vector3((Math.random() - 0.5) * 0.015, 0.075 + Math.random() * 0.02, (Math.random() - 0.5) * 0.012),
      1.65,
      0.06,
      0.18,
      0.34,
      '#fff8ec',
      false
    );
  }

  burstSpray(targetPos: THREE.Vector3): void {
    for (let i = 0; i < 8; i++) {
      const p = targetPos.clone();
      p.y += 0.07 + Math.random() * 0.03;
      p.x += (Math.random() - 0.5) * 0.03;
      p.z += (Math.random() - 0.5) * 0.03;
      const v = new THREE.Vector3(
        (Math.random() - 0.5) * 0.16,
        -0.06 - Math.random() * 0.05,
        (Math.random() - 0.5) * 0.14
      );
      this.spawn('spray', p, v, 0.48 + Math.random() * 0.18, 0.02, 0.048, 0.72, '#cfefff', true);
    }
  }

  burstSparkles(pos: THREE.Vector3, count = 6): void {
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2;
      const p = pos.clone();
      p.y += 0.05;
      const v = new THREE.Vector3(Math.cos(ang) * 0.08, 0.12 + Math.random() * 0.06, Math.sin(ang) * 0.08);
      this.spawn('sparkle', p, v, 0.75, 0.034, 0.012, 0.9, '#ffd778', true);
    }
  }

  emitSoapBubbles(sinkPos: THREE.Vector3): void {
    for (let i = 0; i < 3; i++) {
      const p = sinkPos.clone();
      p.x += (Math.random() - 0.5) * 0.08;
      p.z += (Math.random() - 0.5) * 0.06;
      p.y += 0.03;
      this.spawn('bubble', p, new THREE.Vector3(0, 0.08 + Math.random() * 0.04, 0), 0.7, 0.022, 0.038, 0.65, '#b8f5e6', true);
    }
  }

  emitToasterGlow(toasterPos: THREE.Vector3): void {
    const p = toasterPos.clone();
    p.y += 0.18;
    p.z += 0.05;
    this.spawn('glow', p, new THREE.Vector3(0, 0.01, 0.01), 0.35, 0.12, 0.18, 0.55, '#ff7d36', true);
  }

  update(dt: number): void {
    let steamCount = 0;
    let addCount = 0;

    for (const s of this.slots) {
      if (!s.active) continue;
      s.age += dt;
      if (s.age >= s.life) {
        s.active = false;
        continue;
      }
      const t = s.age / s.life;
      s.pos.addScaledVector(s.vel, dt);
      if (s.kind === 'steam') {
        s.pos.x += Math.sin(s.age * 3.5) * 0.008 * dt;
      }
      const scale = THREE.MathUtils.lerp(s.baseScale, s.endScale, t);
      const fadeIn = Math.min(1, t * 4);
      const fadeOut = 1 - Math.max(0, (t - 0.45) / 0.55);
      const alpha = s.maxOpacity * fadeIn * fadeOut;

      const bucket = s.additive ? this.additiveBucket : this.steamBucket;
      const idx = s.additive ? addCount++ : steamCount++;
      bucket.posAttr.setXYZ(idx, s.pos.x, s.pos.y, s.pos.z);
      bucket.sizeAttr.setX(idx, scale);
      bucket.alphaAttr.setX(idx, alpha);
      bucket.colorAttr.setXYZ(idx, s.color.r, s.color.g, s.color.b);
    }

    this.flushBucket(this.steamBucket, steamCount);
    this.flushBucket(this.additiveBucket, addCount);
  }

  private flushBucket(bucket: PointBucket, count: number): void {
    bucket.points.visible = count > 0;
    bucket.points.geometry.setDrawRange(0, count);
    if (count > 0) {
      bucket.posAttr.needsUpdate = true;
      bucket.sizeAttr.needsUpdate = true;
      bucket.alphaAttr.needsUpdate = true;
      bucket.colorAttr.needsUpdate = true;
    }
  }
}
