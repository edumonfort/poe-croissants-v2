import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright-core';

const GAME_DIR = path.resolve(import.meta.dirname, '..', '..');
const OUT_DIR = path.join(GAME_DIR, 'dream-loop', 'qa-v002');
fs.mkdirSync(OUT_DIR, { recursive: true });

const useGpuWindow =
  Boolean(process.env.WAYLAND_DISPLAY || process.env.DISPLAY) && process.env.PW_HEADLESS !== '1';

function findChromeExecutable() {
  const candidates = [
    path.join(os.homedir(), '.cache/ms-playwright/chromium-1255/chrome-linux64/chrome'),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ];
  return candidates.find((p) => fs.existsSync(p));
}

async function waitForServer(url, timeoutMs = 20000) {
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
  throw new Error(`Timeout waiting for ${url}`);
}

async function runQaSuiteForViewport(browser, url, vpName, viewport, isMobile) {
  const consoleErrors = [];
  const networkErrors = [];

  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: isMobile ? 2 : 1,
    hasTouch: isMobile,
    isMobile,
  });
  const page = await ctx.newPage();
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(`[${vpName}] ${msg.text()}`);
  });
  page.on('pageerror', (err) => consoleErrors.push(`[${vpName}] ${err.message}`));
  page.on('response', (res) => {
    if (res.status() >= 400) networkErrors.push(`[${vpName}] ${res.status()} ${res.url()}`);
  });

  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__GAME_METRICS__ && window.__POE_DEBUG__), { timeout: 25000 });
  await page.waitForTimeout(700);
  await page.click('#btn-start-game');
  await page.evaluate(() => window.__POE_DEBUG__.snapCamera());
  await page.waitForTimeout(300);

  // -----------------------------------------------------------------------
  // CHECK A: 1B_superficies texto dinámico (deja de pedir retirar charola sucia) + chip NOM-251 en 390px
  // -----------------------------------------------------------------------
  const check1BAndHud = await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    eng.removeAllJewelry();
    eng.equipAllPPE();
    eng.scrubHands(100);
    eng.equipUtensil('guantes');
    dbg.snapCamera();
    dbg.tickSim(0.1);
    const hintBefore = document.querySelector('.order-step-hint')?.textContent?.trim() || '';
    eng.removeDirtyTray();
    dbg.tickSim(0.1);
    const hintAfter = document.querySelector('.order-step-hint')?.textContent?.trim() || '';

    const cardRect = document.querySelector('[data-testid="hud-progress"]')?.getBoundingClientRect();
    const clockRect = document.querySelector('[data-testid="shift-clock"]')?.getBoundingClientRect();
    const pillRect = document.querySelector('.status-pill')?.getBoundingClientRect();
    const muteRect = document.querySelector('#btn-mute')?.getBoundingClientRect();

    return {
      hintBefore,
      hintAfter,
      mentionsDirtyBefore: hintBefore.toLowerCase().includes('sucia'),
      mentionsDirtyAfter: hintAfter.toLowerCase().includes('sucia'),
      hudOverflow: Boolean(cardRect && muteRect && cardRect.right >= muteRect.left - 2),
      clockInsideCard: Boolean(cardRect && clockRect && clockRect.right <= cardRect.right + 1),
      pillInsideCard: Boolean(cardRect && pillRect && pillRect.right <= cardRect.right + 1),
    };
  });

  // -----------------------------------------------------------------------
  // CHECK B: PEPS popovers estilo neutro (sin botón primary pre-destacado)
  // -----------------------------------------------------------------------
  await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    eng.approveCleanSurfaces('ambas');
    eng.closeVitrine();
    dbg.snapCamera();
    dbg.openPopover('cold_fridge');
    dbg.tickSim(0.1);
  });
  await page.waitForTimeout(250);
  const pepsFridgeAudit = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('[data-testid="popover-cold_fridge"] .btn-poe'));
    return {
      count: btns.length,
      primaryCount: btns.filter((b) => b.classList.contains('primary')).length,
    };
  });
  if (isMobile) {
    await page.screenshot({ path: path.join(OUT_DIR, '02_mobile_390_peps_neutral.png') });
  }
  await page.evaluate(() => {
    window.__POE_DEBUG__.openPopover('cold_freezer');
    window.__POE_DEBUG__.tickSim(0.1);
  });
  await page.waitForTimeout(150);
  const pepsFreezerAudit = await page.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('[data-testid="popover-cold_freezer"] .btn-poe'));
    return {
      count: btns.length,
      primaryCount: btns.filter((b) => b.classList.contains('primary')).length,
    };
  });

  // -----------------------------------------------------------------------
  // CHECK C: Arrastre corto 10 px en charola NO deja croissant flotando + snap magnético >= 3 cm
  // -----------------------------------------------------------------------
  const trayInfo = await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    dbg.openPopover(null);
    eng.openVitrine();
    eng.extractFromVitrine('superior_fresco');
    eng.extractFromVitrine('superior_fresco');
    eng.extractFromVitrine('inferior_ayer');
    eng.extractFromColdStorage('LOTE_A', 2);
    eng.rotateFreezerLotToFridge('LOTE_C1');
    dbg.snapCamera();
    dbg.tickSim(0.2);
    const snap = eng.getSnapshot();
    const fresh2 = snap.pieces.filter((p) => p.taskId === 2 && p.origin === 'fresco')[1];
    const scr = fresh2 ? dbg.getPieceScreenPos(fresh2.id) : null;
    const wpos = fresh2 ? dbg.getPieceWorldPos(fresh2.id) : null;
    const rayHit = scr ? dbg.raycastAt(scr.x, scr.y) : null;
    return { pieceId: fresh2?.id || null, scr, wpos, rayHit };
  });
  await page.waitForTimeout(300);

  // Ejecutar arrastre corto exacto de 10 px (8 < 10 <= 12 px) sobre el croissant
  const pScr = trayInfo.scr;
  if (!pScr || !trayInfo.pieceId) throw new Error(`[${vpName}] Could not locate tray croissant on screen`);
  await page.mouse.move(pScr.x, pScr.y);
  await page.mouse.down();
  await page.mouse.move(pScr.x + 10, pScr.y, { steps: 4 });
  const duringShortDragId = await page.evaluate(() => window.__POE_DEBUG__.getDraggingPieceId());
  await page.mouse.up();
  await page.waitForTimeout(500);
  const afterShortDrag = await page.evaluate((pid) => ({
    draggingPieceId: window.__POE_DEBUG__.getDraggingPieceId(),
    worldPos: window.__POE_DEBUG__.getPieceWorldPos(pid),
  }), trayInfo.pieceId);

  // Ejecutar arrastre real hacia el centro de la charola para validar snap magnético >= 3 cm
  await page.mouse.move(pScr.x, pScr.y);
  await page.mouse.down();
  await page.mouse.move(pScr.x + (isMobile ? 28 : 54), pScr.y, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(350);
  const afterMagneticDrop = await page.evaluate(() => {
    const snap = window.__POE_ENGINE__.getSnapshot();
    return {
      draggingPieceId: window.__POE_DEBUG__.getDraggingPieceId(),
      spacingValid: snap.traySpacing.valid,
      spacingMsg: snap.traySpacing.message,
    };
  });

  // -----------------------------------------------------------------------
  // CHECK D: Popover compacto de Convección sin respuesta preseleccionada y sin tapar hornos
  // -----------------------------------------------------------------------
  await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    const snap = eng.getSnapshot();
    const fresh2 = snap.pieces.filter((p) => p.taskId === 2 && p.origin === 'fresco')[1];
    const old1 = snap.pieces.find((p) => p.taskId === 2 && p.origin === 'dia_anterior');
    if (!snap.traySpacing.valid && fresh2) eng.placeOnTray(fresh2.id, { x: 0.0, z: 0.0, rotationY: 1.45 });
    if (old1 && old1.atomizerSprays === 0) eng.sprayPiece(old1.id);
    eng.proceedToAct2Ovens();
    dbg.snapCamera();
    dbg.openPopover('oven_convection');
    dbg.tickSim(0.2);
  });
  await page.waitForTimeout(350);
  await page.screenshot({
    path: path.join(OUT_DIR, isMobile ? '01_mobile_390_conv_popover.png' : '04_desktop_1344_conv_popover.png'),
  });
  const convPopoverAudit = await page.evaluate(() => {
    const pop = document.querySelector('[data-testid="popover-oven_convection"]');
    const rect = pop?.getBoundingClientRect();
    const presets = Array.from(document.querySelectorAll('[data-conv-preset]'));
    const selectedBefore = presets.filter((b) => b.classList.contains('selected')).length;
    const bakeBtn = document.querySelector('#pop-bake-conv');
    const bottomHud = document.querySelector('.order-dock')?.getBoundingClientRect();
    const topHud = document.querySelector('.hud-progress-card')?.getBoundingClientRect();
    const overlap2D = (a, b) =>
      Boolean(a && b && !(a.right <= b.left + 2 || a.left >= b.right - 2 || a.bottom <= b.top + 2 || a.top >= b.bottom - 2));
    return {
      presetCount: presets.length,
      selectedBefore,
      bakeDisabledBefore: Boolean(bakeBtn?.hasAttribute('disabled')),
      rect: rect
        ? {
            top: Math.round(rect.top),
            bottom: Math.round(rect.bottom),
            height: Math.round(rect.height),
          }
        : null,
      overlapsBottomHud: overlap2D(rect, bottomHud),
      overlapsTopHud: overlap2D(rect, topHud),
      smallButtons: Array.from(pop?.querySelectorAll('button') || [])
        .map((b) => {
          const r = b.getBoundingClientRect();
          return { text: b.textContent?.trim(), w: Math.round(r.width), h: Math.round(r.height) };
        })
        .filter((x) => x.w < 47 || x.h < 47),
    };
  });

  // Elegir preset 170°C 03:30 y comprobar que se habilita y arranca
  await page.click('[data-testid="preset-conv_330"]');
  const convAfterSelect = await page.evaluate(() => ({
    selectedCount: document.querySelectorAll('[data-conv-preset].selected').length,
    bakeDisabledAfter: Boolean(document.querySelector('#pop-bake-conv')?.hasAttribute('disabled')),
  }));
  await page.click('#pop-bake-conv');

  // -----------------------------------------------------------------------
  // CHECK E: Tostador Min 3 con ventana >= 4 s reales (4.8 s) + sin "⚠ ⚠" duplicado
  // -----------------------------------------------------------------------
  const toasterMin3Audit = await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    dbg.tickSim(14.5);
    eng.moveToRestRack();
    dbg.tickSim(4.5);
    eng.serveCurrentStepPieces();
    eng.startBake({ equipment: 'conveccion', params: { temperatureC: 170, ventilation: 'media_baja', poeDurationS: 330 } });
    dbg.tickSim(22.5);
    eng.moveToRestRack();
    dbg.tickSim(4.5);
    eng.serveCurrentStepPieces();
    eng.startBake({
      equipment: 'horno_rapido',
      params: { presetPanaderia: true, temperatureC: 180, microwavePct: 20, hotAirPct: 60, poeDurationS: 40 },
    });
    dbg.tickSim(7.5);
    eng.verifyRapidWarmCenter();

    // Arrancar tostador 160°C 3:30 y avanzar a 12.1 s (dispara alerta Min 3)
    eng.startBake({ equipment: 'tostador', params: { temperatureC: 160, poeDurationS: 210 } });
    dbg.snapCamera();
    const sAt12 = dbg.tickSim(12.1);
    const toastAt12 = document.querySelector('.poe-toast')?.textContent?.trim() || '';
    const slotAt12 = sAt12.ovenSlots.find((s) => s.equipment === 'tostador');

    // Avanzar +4.1 s adicionales (total 16.2 s, es decir 4.2 s tras inicio de alerta -> DEBE seguir activa!)
    const sAt16 = dbg.tickSim(4.1);
    const slotAt16 = sAt16.ovenSlots.find((s) => s.equipment === 'tostador');
    return {
      triggeredAt12: Boolean(slotAt12?.min3AlertTriggered && !slotAt12?.completed),
      stillActiveAfter4_2s: Boolean(slotAt16?.min3AlertTriggered && !slotAt16?.completed),
      targetRealS: slotAt16?.targetRealS ?? null,
      toastText: toastAt12,
      hasDoubleWarn: toastAt12.includes('⚠ ⚠'),
    };
  });
  await page.waitForTimeout(250);
  if (isMobile) {
    await page.screenshot({ path: path.join(OUT_DIR, '05_mobile_390_toaster_min3.png') });
  }
  // Vigilar a los 16.2 s (dentro de la ventana de 4.8 s) y confirmar que NO se quema
  const toasterWatchedOk = await page.evaluate(() => {
    const eng = window.__POE_ENGINE__;
    const dbg = window.__POE_DEBUG__;
    const res = eng.watchToaster();
    const snapDone = dbg.tickSim(1.0);
    const p5 = snapDone.pieces.find((p) => p.taskId === 5);
    return { watchOk: res.ok, burntTips: Boolean(p5?.burntTips), qualityState: p5?.qualityState };
  });

  // -----------------------------------------------------------------------
  // CHECK F: Prórroga (overtimeActive) -> contador +MM:SS y toast claro
  // -----------------------------------------------------------------------
  const overtimeAudit = await page.evaluate(() => {
    const dbg = window.__POE_DEBUG__;
    const cur = window.__POE_ENGINE__.getSnapshot().elapsedS;
    const deltaTo366 = Math.max(1, 366 - cur);
    const snap = dbg.tickSim(deltaTo366);
    const clockText = document.querySelector('[data-testid="shift-clock"]')?.textContent?.trim() || '';
    const toastText = document.querySelector('.poe-toast')?.textContent?.trim() || '';
    return {
      overtimeActive: snap.overtimeActive,
      clockText,
      startsWithPlus: /^\+\d{2}:\d{2}$/.test(clockText),
      toastText,
      hasOvertimeMsg: toastText.includes('Tiempo cumplido: termina el servicio (Ritmo 50/100)'),
      hasDoubleWarn: toastText.includes('⚠ ⚠'),
    };
  });
  await page.waitForTimeout(250);
  if (isMobile) {
    await page.screenshot({ path: path.join(OUT_DIR, '03_mobile_390_overtime_clock.png') });
  }

  await ctx.close();

  return {
    viewport: vpName,
    consoleErrors,
    networkErrors,
    check1BAndHud,
    pepsFridgeAudit,
    pepsFreezerAudit,
    shortDragCheck: {
      duringShortDragId,
      afterShortDrag,
      isFloating: Boolean(afterShortDrag.draggingPieceId !== null || (afterShortDrag.worldPos && afterShortDrag.worldPos[1] > 0.92)),
    },
    afterMagneticDrop,
    convPopoverAudit,
    convAfterSelect,
    toasterMin3Audit,
    toasterWatchedOk,
    overtimeAudit,
  };
}

async function main() {
  const port = 4181;
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn('npx', ['vite', 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: GAME_DIR,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let browser;
  try {
    await waitForServer(url);
    browser = await chromium.launch({
      headless: !useGpuWindow,
      executablePath: findChromeExecutable(),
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

    const mobile = await runQaSuiteForViewport(browser, url, '390x844', { width: 390, height: 844 }, true);
    const desktop = await runQaSuiteForViewport(browser, url, '1344x756', { width: 1344, height: 756 }, false);

    const summary = { useGpuWindow, mobile, desktop, outDir: OUT_DIR };
    fs.writeFileSync(path.join(OUT_DIR, 'qa_v002_report.json'), JSON.stringify(summary, null, 2));
    console.log(JSON.stringify(summary, null, 2));

    const checks = [mobile, desktop];
    for (const r of checks) {
      if (
        r.consoleErrors.length > 0 ||
        r.networkErrors.length > 0 ||
        !r.check1BAndHud.mentionsDirtyBefore ||
        r.check1BAndHud.mentionsDirtyAfter ||
        r.check1BAndHud.hudOverflow ||
        !r.check1BAndHud.clockInsideCard ||
        !r.check1BAndHud.pillInsideCard ||
        r.pepsFridgeAudit.primaryCount !== 0 ||
        r.pepsFreezerAudit.primaryCount !== 0 ||
        !r.shortDragCheck.duringShortDragId ||
        r.shortDragCheck.isFloating ||
        !r.afterMagneticDrop.spacingValid ||
        r.convPopoverAudit.selectedBefore !== 0 ||
        !r.convPopoverAudit.bakeDisabledBefore ||
        r.convPopoverAudit.presetCount > 4 ||
        r.convPopoverAudit.overlapsBottomHud ||
        r.convPopoverAudit.overlapsTopHud ||
        r.convPopoverAudit.smallButtons.length > 0 ||
        r.convAfterSelect.selectedCount !== 1 ||
        r.convAfterSelect.bakeDisabledAfter ||
        !r.toasterMin3Audit.triggeredAt12 ||
        !r.toasterMin3Audit.stillActiveAfter4_2s ||
        r.toasterMin3Audit.hasDoubleWarn ||
        !r.toasterWatchedOk.watchOk ||
        r.toasterWatchedOk.burntTips ||
        !r.overtimeAudit.overtimeActive ||
        !r.overtimeAudit.startsWithPlus ||
        !r.overtimeAudit.hasOvertimeMsg ||
        r.overtimeAudit.hasDoubleWarn
      ) {
        process.exitCode = 1;
      }
    }
    // En 390x844 verificar explícitamente que el popover de hornos queda por debajo de los hornos (top >= 490)
    if (!mobile.convPopoverAudit.rect || mobile.convPopoverAudit.rect.top < 490) {
      console.error('[qa-v002] Mobile convection popover overlaps oven band:', mobile.convPopoverAudit.rect);
      process.exitCode = 1;
    }
  } catch (err) {
    console.error('[qa-v002] FATAL:', err);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    server.kill('SIGKILL');
    process.exit(process.exitCode ?? 0);
  }
}

main();
