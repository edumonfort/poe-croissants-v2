import * as THREE from 'three';

export interface LcdDisplay {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  material: THREE.MeshStandardMaterial;
  lastKey: string;
}

export function createLcdDisplay(width = 256, height = 64, bgColor = '#0c1614'): LcdDisplay {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = bgColor;
  ctx.fillRect(0, 0, width, height);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.flipY = false;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;

  const material = new THREE.MeshStandardMaterial({
    map: texture,
    emissiveMap: texture,
    emissive: new THREE.Color('#ffffff'),
    emissiveIntensity: 0.92,
    roughness: 0.18,
    metalness: 0.0,
    envMapIntensity: 0.4,
  });

  return { canvas, ctx, texture, material, lastKey: '' };
}

export function updateOvenLcd(
  lcd: LcdDisplay,
  title: string,
  mainText: string,
  subText: string,
  accent: '#5ce1e6' | '#7ef09a' | '#ffb74d' | '#ff5c5c' = '#7ef09a',
  active = false
): void {
  const key = `${title}|${mainText}|${subText}|${accent}|${active}`;
  if (lcd.lastKey === key) return;
  lcd.lastKey = key;

  const { ctx, canvas } = lcd;
  const w = canvas.width;
  const h = canvas.height;

  ctx.fillStyle = active ? '#101d19' : '#0b1012';
  ctx.fillRect(0, 0, w, h);

  // Sutil borde LCD
  ctx.strokeStyle = active ? accent : '#2b393c';
  ctx.lineWidth = 3;
  ctx.strokeRect(3, 3, w - 6, h - 6);

  ctx.textBaseline = 'middle';
  if (h >= 100) {
    // Pantalla grande (Horno rápido / sonda)
    ctx.fillStyle = '#a8c2c7';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(title, w * 0.5, h * 0.22);

    ctx.fillStyle = accent;
    ctx.font = '700 34px "JetBrains Mono", monospace';
    ctx.fillText(mainText, w * 0.5, h * 0.56);

    ctx.fillStyle = '#dce8ea';
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.fillText(subText, w * 0.5, h * 0.84);
  } else {
    // Pantalla horizontal compacta (Convección / Cámara fría)
    ctx.fillStyle = accent;
    ctx.font = '700 32px "JetBrains Mono", monospace';
    ctx.textAlign = 'left';
    ctx.fillText(mainText, 14, h * 0.54);

    ctx.fillStyle = '#cde2e0';
    ctx.font = '600 16px "JetBrains Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(subText, w - 12, h * 0.35);

    ctx.fillStyle = '#8fa9ab';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillText(title, w - 12, h * 0.72);
  }

  lcd.texture.needsUpdate = true;
}

export function updateProbeLcd(
  lcd: LcdDisplay,
  tempC: number | null,
  status: 'idle' | 'measuring' | 'ok' | 'low'
): void {
  const key = `${tempC?.toFixed(1) ?? 'idle'}|${status}`;
  if (lcd.lastKey === key) return;
  lcd.lastKey = key;

  const { ctx, canvas } = lcd;
  const w = canvas.width;
  const h = canvas.height;

  const bg = status === 'ok' ? '#95dc8a' : status === 'low' ? '#f6be78' : '#a9d3a0';
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  ctx.strokeStyle = '#334d30';
  ctx.lineWidth = 4;
  ctx.strokeRect(4, 4, w - 8, h - 8);

  // Texto rotado/vertical legible en pantalla vertical del termómetro (estilo concepto-2.png)
  ctx.save();
  ctx.translate(w * 0.5, h * 0.5);
  ctx.rotate(-Math.PI * 0.5);
  ctx.fillStyle = '#182b18';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 44px "JetBrains Mono", monospace';
  const label = tempC === null ? '--.-°C' : `${tempC.toFixed(1)}°C`;
  ctx.fillText(label, 0, -6);
  ctx.font = '700 18px "Nunito", sans-serif';
  const sub = status === 'ok' ? '>= 65°C ✓' : status === 'low' ? '< 65°C !' : 'SONDA';
  ctx.fillText(sub, 0, 28);
  ctx.restore();

  lcd.texture.needsUpdate = true;
}

export function createForbiddenMicrowaveTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 192;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#141518';
  ctx.fillRect(0, 0, 256, 192);

  // Círculo rojo de prohibición ⊘ (estilo concepto-3.png)
  const cx = 128;
  const cy = 84;
  const r = 54;
  ctx.strokeStyle = '#E53935';
  ctx.lineWidth = 14;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - r * 0.72, cy - r * 0.72);
  ctx.lineTo(cx + r * 0.72, cy + r * 0.72);
  ctx.stroke();

  ctx.fillStyle = '#FFCDD2';
  ctx.font = '800 22px "Nunito", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('PROHIBIDO', 128, 168);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.flipY = false;
  return tex;
}

export interface ParchmentOverlay {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  texture: THREE.CanvasTexture;
  lastKey: string;
}

export function createParchmentTexture(): ParchmentOverlay {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 384;
  const ctx = canvas.getContext('2d')!;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 4;
  const overlay: ParchmentOverlay = { canvas, ctx, texture, lastKey: '' };
  updateParchmentTexture(overlay, { dirty: false, showGuides: true, spacingOk: true, itemPositions: [] });
  return overlay;
}

export function updateParchmentTexture(
  overlay: ParchmentOverlay,
  opts: {
    dirty: boolean;
    showGuides: boolean;
    spacingOk: boolean;
    itemPositions: Array<{ u: number; v: number; ok: boolean }>;
  }
): void {
  const key = JSON.stringify(opts);
  if (overlay.lastKey === key) return;
  overlay.lastKey = key;

  const { ctx, canvas } = overlay;
  const w = canvas.width;
  const h = canvas.height;

  // Base papel encerado cálido crema (#F5ECDC)
  ctx.fillStyle = opts.dirty ? '#E7D4B6' : '#F4EBD8';
  ctx.fillRect(0, 0, w, h);

  // Grano sutil de papel encerado
  ctx.fillStyle = 'rgba(180, 150, 110, 0.08)';
  for (let i = 0; i < 180; i++) {
    const rx = ((i * 73) % w);
    const ry = ((i * 137) % h);
    ctx.fillRect(rx, ry, 3, 2);
  }

  // Borde suave interior
  ctx.strokeStyle = 'rgba(175, 145, 105, 0.35)';
  ctx.lineWidth = 4;
  ctx.strokeRect(10, 10, w - 20, h - 20);

  if (opts.dirty) {
    // Residuos quemados y halos grasos NOM-251
    const spots = [
      { x: 130, y: 120, r: 52, grease: true },
      { x: 350, y: 230, r: 64, grease: true },
      { x: 240, y: 185, r: 44, grease: true },
      { x: 155, y: 135, r: 22, grease: false },
      { x: 365, y: 215, r: 28, grease: false },
      { x: 260, y: 175, r: 16, grease: false },
      { x: 190, y: 270, r: 20, grease: false },
    ];
    for (const s of spots) {
      const grad = ctx.createRadialGradient(s.x, s.y, 2, s.x, s.y, s.r);
      if (s.grease) {
        grad.addColorStop(0, 'rgba(135, 92, 42, 0.42)');
        grad.addColorStop(1, 'rgba(135, 92, 42, 0)');
      } else {
        grad.addColorStop(0, 'rgba(42, 26, 16, 0.88)');
        grad.addColorStop(0.55, 'rgba(65, 38, 22, 0.55)');
        grad.addColorStop(1, 'rgba(65, 38, 22, 0)');
      }
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    // Etiqueta de alerta sobre papel sucio
    ctx.fillStyle = 'rgba(217, 56, 58, 0.88)';
    ctx.font = '800 22px "Nunito", sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('RESIDUOS / GRASA — RETIRAR', w * 0.5, h - 34);
  } else if (opts.showGuides) {
    // Guías discontinuas verdes (>= 3 cm) idénticas a concepto-1.png!
    const col = opts.spacingOk ? 'rgba(46, 160, 96, 0.72)' : 'rgba(217, 56, 58, 0.82)';
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 5;
    ctx.setLineDash([12, 9]);

    for (const gx of [w * 0.34, w * 0.66]) {
      ctx.beginPath();
      ctx.moveTo(gx, 28);
      ctx.lineTo(gx, h - 28);
      ctx.stroke();

      // Círculo indicador central como en concepto-1.png
      ctx.setLineDash([]);
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(gx, h * 0.5, 18, 0, Math.PI * 2);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(gx, h * 0.5, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.setLineDash([12, 9]);
    }
    ctx.setLineDash([]);

    // Halos bajo cada pieza colocada
    for (const pt of opts.itemPositions) {
      const px = pt.u * w;
      const py = (1 - pt.v) * h;
      ctx.strokeStyle = pt.ok ? 'rgba(46, 139, 87, 0.75)' : 'rgba(217, 56, 58, 0.9)';
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(px, py, 72, 46, 0, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.fillStyle = opts.spacingOk ? 'rgba(38, 128, 78, 0.86)' : 'rgba(217, 56, 58, 0.92)';
    ctx.font = '700 18px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(opts.spacingOk ? 'SEPARACIÓN >= 3 cm ✓' : 'GAP < 3 cm (MÍN. 3 cm)', w * 0.5, h - 22);
  }

  overlay.texture.needsUpdate = true;
}

/**
 * Crea un fondo soleado pintado proceduralmente de calle/cafetería europea matinal
 * para colocar detrás de la ventana de 4 paneles (como en concepto-1.png).
 */
export function createMorningWindowBackdrop(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 512;
  const ctx = canvas.getContext('2d')!;

  // Cielo matinal cálido dorado-crema
  const sky = ctx.createLinearGradient(0, 0, 0, 512);
  sky.addColorStop(0, '#FDF5DF');
  sky.addColorStop(0.45, '#FAE7C6');
  sky.addColorStop(0.75, '#EAD4B5');
  sky.addColorStop(1, '#D6C2A8');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 512, 512);

  // Fachadas europeas suaves desenfocadas al fondo
  ctx.fillStyle = 'rgba(244, 229, 206, 0.85)';
  ctx.fillRect(230, 80, 145, 310);
  ctx.fillStyle = 'rgba(235, 214, 186, 0.8)';
  ctx.fillRect(375, 110, 137, 290);
  ctx.fillStyle = 'rgba(242, 226, 200, 0.78)';
  ctx.fillRect(0, 130, 140, 260);

  // Ventanales suaves y toldo beige en fachada de enfrente
  ctx.fillStyle = 'rgba(196, 174, 148, 0.52)';
  for (let row = 0; row < 2; row++) {
    for (let col = 0; col < 3; col++) {
      ctx.fillRect(250 + col * 42, 120 + row * 85, 24, 52);
    }
  }
  // Toldo de cafetería de enfrente
  ctx.fillStyle = 'rgba(218, 198, 170, 0.82)';
  ctx.beginPath();
  ctx.moveTo(235, 295);
  ctx.lineTo(395, 295);
  ctx.lineTo(410, 330);
  ctx.lineTo(222, 330);
  ctx.closePath();
  ctx.fill();

  // Árbol urbano bañado en sol a la izquierda (igual que concepto-1.png)
  const leaves = [
    { x: 95, y: 120, r: 78, c: 'rgba(130, 165, 92, 0.55)' },
    { x: 160, y: 100, r: 65, c: 'rgba(155, 186, 108, 0.50)' },
    { x: 65, y: 185, r: 62, c: 'rgba(115, 152, 82, 0.50)' },
    { x: 140, y: 175, r: 56, c: 'rgba(176, 198, 118, 0.45)' },
    { x: 465, y: 145, r: 58, c: 'rgba(148, 178, 102, 0.40)' },
  ];
  // Tronco suave
  ctx.fillStyle = 'rgba(148, 122, 98, 0.55)';
  ctx.fillRect(108, 180, 18, 210);
  for (const lf of leaves) {
    const g = ctx.createRadialGradient(lf.x - 10, lf.y - 10, 6, lf.x, lf.y, lf.r);
    g.addColorStop(0, lf.c);
    g.addColorStop(1, 'rgba(140, 170, 95, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(lf.x, lf.y, lf.r, 0, Math.PI * 2);
    ctx.fill();
  }

  // Haz diagonal cálido de sol matinal
  const sun = ctx.createRadialGradient(110, 60, 10, 180, 160, 320);
  sun.addColorStop(0, 'rgba(255, 248, 222, 0.72)');
  sun.addColorStop(0.5, 'rgba(255, 232, 184, 0.25)');
  sun.addColorStop(1, 'rgba(255, 232, 184, 0)');
  ctx.fillStyle = sun;
  ctx.fillRect(0, 0, 512, 512);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}


/**
 * Genera textura + normal map de azulejos metro (subway tiles) crema vainilla brillantes
 * fieles al salpicadero de concepto-1.png (proporción horizontal 2.4:1, bisel suave).
 */
export function createSubwayTileTextures(): {
  map: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const w = 512;
  const h = 512;
  const alb = document.createElement('canvas');
  alb.width = w;
  alb.height = h;
  const ctx = alb.getContext('2d')!;

  const norm = document.createElement('canvas');
  norm.width = w;
  norm.height = h;
  const nctx = norm.getContext('2d')!;

  ctx.fillStyle = '#CFC0A8';
  ctx.fillRect(0, 0, w, h);

  nctx.fillStyle = 'rgb(128,128,255)';
  nctx.fillRect(0, 0, w, h);

  const rows = 8;
  const cols = 3;
  const tileH = h / rows;
  const tileW = w / cols;
  const grout = 4;

  for (let r = 0; r < rows; r++) {
    const offset = (r % 2) * (tileW * 0.5);
    for (let c = -1; c <= cols; c++) {
      const x = c * tileW + offset + grout * 0.5;
      const y = r * tileH + grout * 0.5;
      const tw = tileW - grout;
      const th = tileH - grout;

      const shade = ((r * 7 + c * 13) % 5) * 2 - 4;
      const rr = Math.min(255, 240 + shade);
      const gg = Math.min(255, 229 + shade);
      const bb = Math.min(255, 211 + shade);
      const grad = ctx.createLinearGradient(x, y, x, y + th);
      grad.addColorStop(0, `rgb(${Math.min(255, rr + 5)},${Math.min(255, gg + 5)},${Math.min(255, bb + 4)})`);
      grad.addColorStop(0.5, `rgb(${rr},${gg},${bb})`);
      grad.addColorStop(1, `rgb(${rr - 8},${gg - 8},${bb - 10})`);
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, tw, th);

      const bevel = 5;
      nctx.fillStyle = 'rgb(128,162,245)';
      nctx.fillRect(x, y, tw, bevel);
      nctx.fillStyle = 'rgb(128,94,245)';
      nctx.fillRect(x, y + th - bevel, tw, bevel);
      nctx.fillStyle = 'rgb(96,128,245)';
      nctx.fillRect(x, y, bevel, th);
      nctx.fillStyle = 'rgb(160,128,245)';
      nctx.fillRect(x + tw - bevel, y, bevel, th);
    }
  }

  const map = new THREE.CanvasTexture(alb);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1.35, 1.0);
  map.anisotropy = 4;

  const normalMap = new THREE.CanvasTexture(norm);
  normalMap.wrapS = THREE.RepeatWrapping;
  normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.set(1.35, 1.0);
  normalMap.anisotropy = 4;

  return { map, normalMap };
}

/**
 * Acero inoxidable cepillado fino y luminoso (#DCE1E6) sin juntas negras industriales.
 */
export function createBrushedSteelTexture(): THREE.CanvasTexture {
  const w = 256;
  const h = 256;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = '#DCE1E6';
  ctx.fillRect(0, 0, w, h);

  for (let y = 0; y < h; y++) {
    const v = 212 + Math.round(Math.sin(y * 1.7) * 6 + ((y * 37) % 9) - 4);
    ctx.fillStyle = `rgb(${v},${v + 3},${v + 6})`;
    ctx.fillRect(0, y, w, 1);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 4;
  return tex;
}
