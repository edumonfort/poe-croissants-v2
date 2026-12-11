import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const useGpuWindow =
  Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) &&
  process.env.PW_HEADLESS !== '1';

const GAME_DIR =
  '/home/emonfort/.openmausbot/task-workspaces/1c54a0a6-04c6-42c1-bc79-e6e195646101/47b4f093-0869-41e6-8365-8a30227a318a/poe-croissants-v2/game';
const ITER = process.argv[2] || '1';
const OUT_DIR = path.join(GAME_DIR, 'dream-loop', `iter-${ITER}`);
fs.mkdirSync(OUT_DIR, { recursive: true });

function findChromeExecutable() {
  const candidates = [
    path.join(process.env.HOME || '/home/emonfort', '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    path.join(process.env.HOME || '/home/emonfort', '.cache/ms-playwright/chromium-1255/chrome-linux/chrome'),
    '/usr/bin/chromium-browser',
    '/snap/bin/chromium',
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return undefined;
}

async function waitForServer(url, timeoutMs = 15000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Preview server did not respond at ${url}`);
}

async function auditLayout(page, label) {
  return page.evaluate((lbl) => {
    const topHud = document.querySelector('.hud-top .hud-progress-card')?.getBoundingClientRect() || null;
    const bottomHud = document.querySelector('.hud-bottom .order-dock')?.getBoundingClientRect() || null;

    const visibleBtns = Array.from(document.querySelectorAll('button')).filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });

    const smallButtons = visibleBtns
      .map((b) => {
        const r = b.getBoundingClientRect();
        return {
          text: (b.textContent || b.id || b.getAttribute('aria-label') || '').trim(),
          w: Math.round(r.width),
          h: Math.round(r.height),
        };
      })
      .filter((x) => x.w < 47 || x.h < 47);

    const badges = Array.from(document.querySelectorAll('.world-badge'));
    const badgeOverlaps = [];
    const overlap = (a, b) =>
      a && b && !(a.right <= b.left + 2 || a.left >= b.right - 2 || a.bottom <= b.top + 2 || a.top >= b.bottom - 2);

    const bubbleEl = document.querySelector('.customer-bubble');
    const bubble =
      bubbleEl && getComputedStyle(bubbleEl).display !== 'none' ? bubbleEl.getBoundingClientRect() : null;
    const toastEl = document.querySelector('.poe-toast');
    const toast = toastEl ? toastEl.getBoundingClientRect() : null;

    const bubbleOverlaps = [];
    if (bubble) {
      if (overlap(bubble, topHud)) bubbleOverlaps.push('hud-top');
      if (overlap(bubble, toast)) bubbleOverlaps.push('toast');
    }

    for (const bd of badges) {
      const r = bd.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (overlap(r, topHud)) badgeOverlaps.push({ badge: bd.textContent?.trim(), with: 'hud-top' });
      if (overlap(r, bottomHud)) badgeOverlaps.push({ badge: bd.textContent?.trim(), with: 'hud-bottom' });
      if (overlap(r, bubble)) badgeOverlaps.push({ badge: bd.textContent?.trim(), with: 'customer-bubble' });
    }

    const pop = document.querySelector('.micro-popover')?.getBoundingClientRect() || null;
    const popoverOverlap = pop
      ? {
          withTop: Boolean(overlap(pop, topHud)),
          withBottom: Boolean(overlap(pop, bottomHud)),
          outOfViewport: pop.left < 0 || pop.right > window.innerWidth || pop.top < 0 || pop.bottom > window.innerHeight,
        }
      : null;

    return {
      label: lbl,
      metrics: window.__GAME_METRICS__,
      visibleButtons: visibleBtns.length,
      smallButtons,
      badgeOverlaps,
      bubbleOverlaps,
      popoverOverlap,
      forbiddenBadgeVisible: window.__POE_DEBUG__?.isForbiddenBadgeVisible(),
    };
  }, label);
}

async function run() {
  const port = 4179;
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: GAME_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const consoleErrors = [];
  const networkErrors = [];
  const execPath = findChromeExecutable();

  let browser;
  try {
    await waitForServer(url);
    browser = await chromium.launch({
      headless: !useGpuWindow,
      executablePath: execPath,
      args: useGpuWindow
        ? ['--ignore-gpu-blocklist', '--no-sandbox']
        : [
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--ignore-gpu-blocklist',
            '--no-sandbox',
          ],
    });

    // =========================================================================
    // 1. ESCRITORIO 16:9 (1344x756) — E2E COMPLETO 3 ACTOS + 1000/1000
    // =========================================================================
    const ctx16 = await browser.newContext({ viewport: { width: 1344, height: 756 }, deviceScaleFactor: 1 });
    const page = await ctx16.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[16:9] ${msg.text()}`);
    });
    page.on('pageerror', (err) => consoleErrors.push(`[16:9] ${err.message}`));
    page.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`[16:9] ${res.status()} ${res.url()}`);
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
    await page.waitForTimeout(1400);

    // 01. Captura showcase limpio vs concepto-1.png
    await page.evaluate(() => {
      const ov = document.querySelector('.title-overlay');
      if (ov) ov.style.display = 'none';
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '01_16x9_showcase_vs_ref.png') });
    const showcaseAudit = await auditLayout(page, '16x9_showcase');

    // Restaurar título y comenzar
    await page.evaluate(() => {
      const ov = document.querySelector('.title-overlay');
      if (ov) ov.style.display = '';
    });
    await page.click('#btn-start-game');
    await page.evaluate(() => {
      window.__POE_DEBUG__.snapCamera();
      window.__POE_DEBUG__.tickSim(0.05);
    });
    await page.waitForTimeout(350);

    // Auditar UX v2 (0 barra Tocar/Pinzas/Sonda, 0 pestañas Frío/Encimera/Hornos, hitboxes desagrupadas, ForbiddenBadge oculto)
    const uxV2Audit = await page.evaluate(() => {
      const toolBtns = document.querySelectorAll('[data-tool]').length;
      const panBtns = document.querySelectorAll('[data-pan], .portrait-pan-bar').length;
      const topText = document.querySelector('.hud-top')?.textContent || '';
      const hasLegacyToolBar = topText.includes('Tocar') || topText.includes('Sonda');
      const hitBoxIds = window.__POE_DEBUG__.getHitBoxIds();
      const shelfIds = window.__POE_DEBUG__.getVitrineShelfIds();
      return {
        toolBtns,
        panBtns,
        hasLegacyToolBar,
        forbiddenBadgeVisibleOnLoad: window.__POE_DEBUG__.isForbiddenBadgeVisible(),
        hitBoxIds,
        shelfIds,
        hasUngroupedBowls:
          hitBoxIds.includes('cold_bowl_ham') &&
          hitBoxIds.includes('cold_bowl_cheese') &&
          hitBoxIds.includes('cold_bowl_salad'),
        hasUngroupedShelves:
          shelfIds.includes('vitrine_shelf_fresh') && shelfIds.includes('vitrine_shelf_old'),
      };
    });

    // 02. Acto 1: Higiene + micro-popover HygieneLocker
    await page.click('[data-testid="badge-locker"]', { timeout: 8000 });
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT_DIR, '02_16x9_acto1_higiene_popover.png') });
    console.error('[dream] captured 02');
    const act1HigieneAudit = await auditLayout(page, '16x9_acto1_higiene');

    // Completar casillero, lavado (simulando 2 s reales + lectura), pinzas y superficies
    await page.click('#pop-jewelry', { timeout: 8000 });
    await page.waitForTimeout(150);
    await page.click('#pop-ppe', { timeout: 8000 });
    console.error('[dream] locker completed');
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(14); // pausa humana lectura casillero + lavado 2s
      eng.scrubHands(100);
      eng.proceedToSurfacesForTongs();
      dbg.snapCamera();
      dbg.tickSim(10);
      eng.removeDirtyTray();
      eng.approveCleanSurfaces('ambas');
      eng.equipUtensil('pinzas');
      dbg.snapCamera();
      // En 1C: cerrar vitrina, volver a abrir para enseñar baldas y abrir popover cold_fridge
      eng.closeVitrine();
      eng.openVitrine();
      eng.setColdDrawerOpen('fridge', true);
      dbg.openPopover('cold_fridge');
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '03_16x9_acto1_almacen_peps.png') });
    const act1PepsAudit = await auditLayout(page, '16x9_acto1_almacen_peps');

    // Completar 1C (extracción desagrupada + PEPS) -> 1D (espaciado >= 3 cm + atomizado)
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.openPopover(null);
      dbg.tickSim(16); // pausa humana vitrina + PEPS
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('inferior_ayer');
      eng.extractFromColdStorage('LOTE_A', 2);
      eng.rotateFreezerLotToFridge('LOTE_C1');
      dbg.snapCamera();
      dbg.tickSim(10);
      const snap = eng.getSnapshot();
      const fresh2 = snap.pieces.filter((p) => p.taskId === 2 && p.origin === 'fresco')[1];
      const old1 = snap.pieces.find((p) => p.taskId === 2 && p.origin === 'dia_anterior');
      if (fresh2) eng.placeOnTray(fresh2.id, { x: 0.0, z: 0.002, rotationY: 1.45 });
      if (old1) eng.sprayPiece(old1.id);
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '04_16x9_acto1_charola_3cm.png') });

    // Acto 2: Convección Carga 1 + Reposo + Carga 2 Refrig + Reposo -> 2B Horno Rápido
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.proceedToAct2Ovens();
      dbg.tickSim(6);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 } });
      dbg.tickSim(14.5);
      dbg.tickSim(4);
      eng.moveToRestRack();
      dbg.tickSim(4.5);
      eng.serveCurrentStepPieces();
      dbg.tickSim(6);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 } });
      dbg.tickSim(22.5);
      dbg.tickSim(4);
      eng.moveToRestRack();
      dbg.tickSim(4.5);
      eng.serveCurrentStepPieces();
      dbg.snapCamera();
      dbg.openPopover('oven_rapid');
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '05_16x9_acto2_hornos_micro_hidden.png') });
    console.error('[dream] captured 05');
    const act2RapidAudit = await auditLayout(page, '16x9_acto2_hornos');
    const microHiddenIn2B = await page.evaluate(() => ({
      forbiddenBadgeVisible: window.__POE_DEBUG__.isForbiddenBadgeVisible(),
      trapBadgeText: document.querySelector('[data-testid="badge-microwave-trap"]')?.textContent?.trim() || null,
    }));

    // Completar 2B + 2C Tostador (Min 3 con ventana 4.8 s) + 2D Interrupción + 3A Corte/Horno -> 3A Montaje frío
    await page.click('[data-testid="preset-rapid_pan_40"]', { timeout: 8000 });
    await page.click('#pop-bake-rapid', { timeout: 8000 });
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(7.5);
      dbg.tickSim(4);
      eng.verifyRapidWarmCenter();
      dbg.tickSim(6);
      eng.startBake({ equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } });
      dbg.tickSim(12.2);
      eng.watchToaster();
      dbg.tickSim(5.0);
      dbg.tickSim(4);
      eng.serveCurrentStepPieces();
      // Interrupción NOM-251 (con pinzas: re-lavado 100 %)
      dbg.tickSim(10);
      eng.scrubHands(100);
      // Acto 3A: corte longitudinal sierra + hornear solo pan 2:30
      dbg.tickSim(8);
      const p6 = eng.getSnapshot().pieces.find((p) => p.taskId === 6);
      if (p6) eng.cutPiece(p6.id, 'cuchillo_sierra', 3);
      dbg.tickSim(6);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 } });
      dbg.tickSim(10.5);
      dbg.snapCamera();
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    // Pulsar los bowls desagrupados reales en DOM
    await page.click('[data-testid="badge-bowl-ham"]', { timeout: 8000 });
    await page.click('[data-testid="badge-bowl-cheese"]', { timeout: 8000 });
    await page.waitForTimeout(350);
    await page.screenshot({ path: path.join(OUT_DIR, '06_16x9_acto3_relleno_frio_bowls.png') });

    // Emplatar 3A -> 3B Relleno Fundente -> Hornear 165°C 4:30 -> Sonda >= 65°C
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(6);
      eng.serveCurrentStepPieces();
      dbg.tickSim(8);
      const p7 = eng.getSnapshot().pieces.find((p) => p.taskId === 7);
      if (p7) {
        eng.cutPiece(p7.id, 'cuchillo_sierra', 0);
        eng.addFilling(p7.id, 'queso_gratinar');
      }
      dbg.tickSim(6);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 } });
      dbg.tickSim(18.5);
      dbg.snapCamera();
      if (p7) eng.probePiece(p7.id);
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '07_16x9_acto3_sonda_calidad.png') });

    // Emplatar 3B -> Cierre QC & Merma (Pieza A + Pieza B + WasteBin)
    await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(6);
      eng.serveCurrentStepPieces();
      dbg.snapCamera();
      dbg.tickSim(6);
      eng.inspectAuditPiece('pieza_a');
      dbg.tickSim(0.5);
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '08_16x9_acto3_cierre_merma.png') });
    const act3CierreAudit = await auditLayout(page, '16x9_acto3_cierre');

    // Completar Cierre -> Resumen final 1000/1000
    const e2eFinal = await page.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(12); // lectura cierre + decisión merma (simulación humana real 4–6 min)
      eng.approveDisplayQuality('pieza_a');
      eng.placeAuditBInBin();
      eng.logOperationalWaste('pieza_b', 'Vida útil > 15 min');
      const snap = dbg.tickSim(1.5);
      return {
        step: snap.step,
        elapsedS: snap.elapsedS,
        score: snap.score,
        evaluation: snap.evaluation,
      };
    });
    await page.waitForTimeout(450);
    await page.screenshot({ path: path.join(OUT_DIR, '09_16x9_resumen_1000pts.png') });
    console.error('[dream] captured 09 (16:9 done)');
    await ctx16.close();

    // =========================================================================
    // 2. VERIFICACIÓN TRAMPA MICROONDAS (ForbiddenBadge false -> true)
    // =========================================================================
    const ctxMw = await browser.newContext({ viewport: { width: 1344, height: 756 }, deviceScaleFactor: 1 });
    const mwPage = await ctxMw.newPage();
    mwPage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[mw] ${msg.text()}`);
    });
    await mwPage.goto(url, { waitUntil: 'domcontentloaded' });
    await mwPage.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
    await mwPage.waitForTimeout(600);

    const mwTrapCheck = await mwPage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.skipTitle();
      eng.removeAllJewelry();
      eng.equipAllPPE();
      eng.scrubHands(100);
      eng.equipUtensil('guantes');
      eng.removeDirtyTray();
      eng.approveCleanSurfaces('ambas');
      eng.closeVitrine();
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('inferior_ayer');
      eng.extractFromColdStorage('LOTE_A', 2);
      eng.rotateFreezerLotToFridge('LOTE_C1');
      const f2 = eng.getSnapshot().pieces.filter((p) => p.taskId === 2 && p.origin === 'fresco')[1];
      const o1 = eng.getSnapshot().pieces.find((p) => p.taskId === 2 && p.origin === 'dia_anterior');
      if (f2) eng.placeOnTray(f2.id, { x: 0, z: 0.002, rotationY: 1.45 });
      if (o1) eng.sprayPiece(o1.id);
      eng.proceedToAct2Ovens();
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 } });
      dbg.tickSim(14.5);
      eng.moveToRestRack();
      dbg.tickSim(4.5);
      eng.serveCurrentStepPieces();
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 } });
      dbg.tickSim(22.5);
      eng.moveToRestRack();
      dbg.tickSim(4.5);
      eng.serveCurrentStepPieces();
      dbg.snapCamera();
      return { beforeVisible: dbg.isForbiddenBadgeVisible() };
    });
    await mwPage.waitForTimeout(300);
    await mwPage.click('[data-testid="badge-microwave-trap"]', { timeout: 8000 });
    const mwAfter = await mwPage.evaluate(() => {
      const snap = window.__POE_DEBUG__.tickSim(3.0);
      return {
        afterVisible: window.__POE_DEBUG__.isForbiddenBadgeVisible(),
        microwaveViolations: snap.microwaveViolations,
        soggyPiece: snap.pieces.some((p) => p.taskId === 4 && p.soggy),
      };
    });
    await mwPage.waitForTimeout(450);
    await mwPage.screenshot({ path: path.join(OUT_DIR, '10_16x9_microwave_trap_revealed.png') });
    console.error('[dream] captured 10 (mw trap done)');
    await ctxMw.close();

    // =========================================================================
    // 3. MÓVIL VERTICAL 9:16 (390x844) — LAS 8 CÁMARAS AUTOMÁTICAS + 0 PANEO MANUAL
    // =========================================================================
    const ctxMob = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      hasTouch: true,
      isMobile: true,
    });
    const mpage = await ctxMob.newPage();
    mpage.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(`[9:16] ${msg.text()}`);
    });
    mpage.on('pageerror', (err) => consoleErrors.push(`[9:16] ${err.message}`));
    mpage.on('response', (res) => {
      if (res.status() >= 400) networkErrors.push(`[9:16] ${res.status()} ${res.url()}`);
    });

    await mpage.goto(url, { waitUntil: 'domcontentloaded' });
    await mpage.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
    await mpage.waitForTimeout(900);

    await mpage.click('#btn-start-game');
    await mpage.evaluate(() => window.__POE_DEBUG__.snapCamera());
    await mpage.waitForTimeout(450);

    // Probar que arrastrar el fondo en 9:16 NO desplaza manualmente la cámara
    const camBeforeDrag = await mpage.evaluate(() => window.__GAME_METRICS__.cameraPos);
    await mpage.mouse.move(320, 420);
    await mpage.mouse.down();
    await mpage.mouse.move(70, 420, { steps: 10 });
    await mpage.mouse.up();
    await mpage.waitForTimeout(300);
    const camAfterDrag = await mpage.evaluate(() => window.__GAME_METRICS__.cameraPos);
    const manualPanDelta = Math.hypot(
      camAfterDrag[0] - camBeforeDrag[0],
      camAfterDrag[1] - camBeforeDrag[1],
      camAfterDrag[2] - camBeforeDrag[2]
    );

    const mobileAudits = [];

    // 11. Móvil Acto 1 — higiene
    await mpage.screenshot({ path: path.join(OUT_DIR, '11_9x16_mobile_acto1_higiene.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_higiene'));

    // 12. Móvil Acto 1 — almacen_peps (vitrina abierta mostrando baldas + cold_unit)
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.removeAllJewelry();
      eng.equipAllPPE();
      eng.scrubHands(100);
      eng.equipUtensil('guantes');
      eng.removeDirtyTray();
      eng.approveCleanSurfaces('ambas');
      eng.closeVitrine();
      eng.openVitrine();
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '12_9x16_mobile_acto1_almacen_peps.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_almacen_peps'));

    // 13. Móvil Acto 1 — preparacion (charola >= 3 cm + atomizador)
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('superior_fresco');
      eng.extractFromVitrine('inferior_ayer');
      eng.extractFromColdStorage('LOTE_A', 2);
      eng.rotateFreezerLotToFridge('LOTE_C1');
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '13_9x16_mobile_acto1_charola.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_preparacion'));

    // 14. Móvil Acto 2 — hornos (2B con microondas sin ForbiddenBadge)
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      const f2 = eng.getSnapshot().pieces.filter((p) => p.taskId === 2 && p.origin === 'fresco')[1];
      const o1 = eng.getSnapshot().pieces.find((p) => p.taskId === 2 && p.origin === 'dia_anterior');
      if (f2) eng.placeOnTray(f2.id, { x: 0, z: 0.002, rotationY: 1.45 });
      if (o1) eng.sprayPiece(o1.id);
      eng.proceedToAct2Ovens();
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 210 } });
      dbg.tickSim(14.5);
      dbg.snapCamera();
    });
    await mpage.waitForTimeout(450);
    // 15. Móvil Acto 2 — reposo (capturamos reposo primero y luego avanzamos a 2B hornos)
    await mpage.evaluate(() => {
      window.__POE_ENGINE__.moveToRestRack();
      window.__POE_DEBUG__.tickSim(1.5);
    });
    await mpage.waitForTimeout(350);
    await mpage.screenshot({ path: path.join(OUT_DIR, '15_9x16_mobile_acto2_reposo.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_reposo'));

    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      dbg.tickSim(3.5);
      eng.serveCurrentStepPieces();
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 } });
      dbg.tickSim(22.5);
      eng.moveToRestRack();
      dbg.tickSim(4.5);
      eng.serveCurrentStepPieces();
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '14_9x16_mobile_acto2_hornos.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_hornos'));

    // 16. Móvil Acto 3 — encimera_rellenos (3A montaje frío con 3 ColdBowls independientes)
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.startBake({
        equipment: 'horno_rapido',
        params: { presetPanaderia: true, temperatureC: 180, microwavePct: 20, hotAirPct: 60, poeDurationS: 40 },
      });
      dbg.tickSim(7.5);
      eng.verifyRapidWarmCenter();
      eng.startBake({ equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } });
      dbg.tickSim(12.2);
      eng.watchToaster();
      dbg.tickSim(5.0);
      eng.serveCurrentStepPieces();
      eng.discardUsedGloves();
      eng.scrubHands(100);
      eng.equipUtensil('guantes');
      const p6 = eng.getSnapshot().pieces.find((p) => p.taskId === 6);
      if (p6) eng.cutPiece(p6.id, 'cuchillo_sierra', 0);
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 150 } });
      dbg.tickSim(10.5);
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '16_9x16_mobile_acto3_rellenos.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_encimera_rellenos'));

    // 17. Móvil Acto 3 — sonda_calidad
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      const p6 = eng.getSnapshot().pieces.find((p) => p.taskId === 6);
      if (p6) {
        eng.addColdIngredient(p6.id, 'ham');
        eng.addColdIngredient(p6.id, 'cheese');
      }
      eng.serveCurrentStepPieces();
      const p7 = eng.getSnapshot().pieces.find((p) => p.taskId === 7);
      if (p7) eng.addFilling(p7.id, 'queso_gratinar');
      eng.startBake({ equipment: 'conveccion', params: { temperatureC: 165, ventilation: 'media_baja', poeDurationS: 270 } });
      dbg.tickSim(18.5);
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '17_9x16_mobile_acto3_sonda.png') });
    mobileAudits.push(await auditLayout(mpage, '9x16_sonda_calidad'));

    // 18. Móvil Acto 3 — cierre_merma
    await mpage.evaluate(() => {
      const eng = window.__POE_ENGINE__;
      const dbg = window.__POE_DEBUG__;
      eng.probePiece();
      eng.serveCurrentStepPieces();
      dbg.snapCamera();
      dbg.tickSim(0.2);
    });
    await mpage.waitForTimeout(450);
    await mpage.screenshot({ path: path.join(OUT_DIR, '18_9x16_mobile_acto3_cierre_merma.png') });
    console.error('[dream] captured 18 (mobile done)');
    mobileAudits.push(await auditLayout(mpage, '9x16_cierre_merma'));

    await ctxMob.close();

    const report = {
      iteration: ITER,
      useGpuWindow,
      consoleErrors,
      networkErrors,
      uxV2Audit,
      showcaseAudit,
      act1HigieneAudit,
      act1PepsAudit,
      act2RapidAudit,
      act3CierreAudit,
      microHiddenIn2B,
      mwTrapVerification: { ...mwTrapCheck, ...mwAfter },
      e2eFinal,
      manualPanDelta: Number(manualPanDelta.toFixed(4)),
      mobileAudits,
      outputDir: OUT_DIR,
    };

    fs.writeFileSync(path.join(OUT_DIR, 'report.json'), JSON.stringify(report, null, 2));
    console.log(JSON.stringify(report, null, 2));

    const allAudits = [
      showcaseAudit,
      act1HigieneAudit,
      act1PepsAudit,
      act2RapidAudit,
      act3CierreAudit,
      ...mobileAudits,
    ];
    const maxDrawCalls = Math.max(...allAudits.map((a) => a.metrics.drawCalls));
    const maxTris = Math.max(...allAudits.map((a) => a.metrics.triangles));
    const totalSmallBtns = allAudits.reduce((acc, a) => acc + a.smallButtons.length, 0);
    const totalBadgeOverlaps = allAudits.reduce((acc, a) => acc + a.badgeOverlaps.length, 0);
    const totalBubbleOverlaps = allAudits.reduce((acc, a) => acc + a.bubbleOverlaps.length, 0);

    if (
      consoleErrors.length > 0 ||
      networkErrors.length > 0 ||
      uxV2Audit.toolBtns > 0 ||
      uxV2Audit.panBtns > 0 ||
      !uxV2Audit.hasUngroupedBowls ||
      !uxV2Audit.hasUngroupedShelves ||
      uxV2Audit.forbiddenBadgeVisibleOnLoad ||
      mwTrapCheck.beforeVisible ||
      !mwAfter.afterVisible ||
      e2eFinal.score.total !== 1000 ||
      e2eFinal.evaluation.stars !== 3 ||
      manualPanDelta > 0.001 ||
      maxDrawCalls > 60 ||
      maxTris > 90000 ||
      totalSmallBtns > 0 ||
      totalBadgeOverlaps > 0 ||
      totalBubbleOverlaps > 0
    ) {
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('[dream] FATAL ERROR:', err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill('SIGKILL');
    process.exit(process.exitCode ?? 0);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
