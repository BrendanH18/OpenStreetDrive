"""Playwright checks for the in-browser suites against a running local app.

uv run --with playwright python scripts/test_browser_pages.py --url http://127.0.0.1:8322
Runs the /tests page (simulation, HUD and explorer assertions), the WebGL renderer assertions from
the simulator page, a layout check that the pilot controls fit the HUD panel, and the viewer check
page on desktop and phone (scripts/browser_viewer_check.py). Requires
Playwright and its Chromium browser (or --chromium /path/to/chromium).

--group runs one part. CI uses the individual groups in GROUPS. Without an option all of them run.
The original selections still work: pages (simulation and renderer), ui (driving, controls and photos),
practice (Pothole season finishes and reports) and parking (Squeeze in finishes and recovery).
--group render-matrix (never part of the default run) runs the renderer assertions in each of Low, High
and Ultra in dry weather, rain, fog and snow (the R1-R3 exit test's twelve cases) and fails on any
WebGL error. --group ui-matrix runs the live HUD and driving controls across the same cases.
Both matrix groups accept --case QUALITY:WEATHER and --record PATH.
--group demo (never part of the default run; it needs no server at --url) builds the static demo with
scripts/build_demo.py, serves it as GitHub Pages does and checks Phase 8's exit there: a challenge
driven by hand from Drive Lab, its report beside Rules, Jev and Claude Haiku, and every gallery replay
playing, with no key, no server API and no page or WebGL error.
"""

import argparse
import csv
import json
import sys
import traceback
from contextlib import contextmanager

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright
from browser_driving_view import (
    MANUAL_FRAMES,
    check_bus_view,
    check_device_check,
    check_drive_picker,
    check_drive_replay,
    check_drive_timing,
    check_hud_views,
    check_loading_page,
    check_stuck_page,
    check_menu_first,
)
from browser_photos import check_photos
from browser_clip_export import check_clip_export
from browser_replay_studio import check_replay_studio
from browser_explorer_route_plans import check_explorer_route_plans
from browser_viewer_check import check_viewer_check
from street_views import SHOOT, poses_for
from test_shader_precompile_browser import is_webgl_message

# Software WebGL (SwiftShader) is slow; the first simulator frame can take a while on CI runners.
TIMEOUT_MS = 240_000

# Rules | Decision ▾ | LLM ▾ and the autopilot switch stay inside the panel's content box, and the
# pillar buttons share one line (the switch may wrap below them).
PILOT_ROW_FITS = """() => {
  const panel = document.querySelector('.drive-controls'), style = getComputedStyle(panel), box = panel.getBoundingClientRect();
  const left = box.left + parseFloat(style.paddingLeft), right = box.right - parseFloat(style.paddingRight);
  const pillars = [...document.querySelectorAll('.pilot-row .segmented > button:not([hidden])')].map(b => b.getBoundingClientRect());
  const all = [...pillars, document.querySelector('#autopilot').getBoundingClientRect()];
  const inside = all.every(r => r.width > 0 && r.left >= left - 0.5 && r.right <= right + 0.5);
  const oneLine = pillars.every(r => Math.abs(r.top - pillars[0].top) < 1);
  return [{ name: 'Rules, Decision and LLM with their menus, and the autopilot switch, fit the HUD panel', ok: pillars.length === 5 && inside && oneLine,
    detail: JSON.stringify({ content: [Math.round(left), Math.round(right)], rects: all.map(r => [Math.round(r.left), Math.round(r.right), Math.round(r.top)]) }) }];
}"""

# The default driving HUD leaves at least 75% of a 1440x900 viewport to the road (ROADMAP R3): the
# union of every visible HUD panel, on a 4 px grid.
HUD_ROAD_SHARE = """() => {
  if (window.__jev.lab.dialog.open) window.__jev.lab.dialog.close(); // (the page opens on the drive lab's welcome)
  const rects = [...document.querySelectorAll('.hud .panel, .drawer:not([hidden]), #badge:not([hidden])')]
    .filter(e => e.getClientRects().length).map(e => e.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0);
  const cell = 4, cols = Math.ceil(innerWidth / cell), rows = Math.ceil(innerHeight / cell), grid = new Uint8Array(cols * rows);
  for (const r of rects) for (let y = Math.max(0, Math.floor(r.top / cell)); y < Math.min(rows, Math.ceil(r.bottom / cell)); y++)
    for (let x = Math.max(0, Math.floor(r.left / cell)); x < Math.min(cols, Math.ceil(r.right / cell)); x++) grid[y * cols + x] = 1;
  const road = 1 - grid.reduce((a, b) => a + b, 0) / grid.length;
  const below = document.elementFromPoint(150, innerHeight - 40), beside = document.elementFromPoint(innerWidth - 120, innerHeight - 150);
  return [{ name: 'The default HUD leaves at least 75% of the viewport to the road', ok: innerWidth === 1440 && road >= 0.75,
    detail: JSON.stringify({ road: Math.round(road * 1000) / 10, panels: rects.length }) },
    { name: 'The road under the empty parts of the HUD columns takes the pointer', ok: below?.id === 'view' && beside?.id === 'view',
      detail: JSON.stringify([below?.id || below?.className, beside?.id || beside?.className]) }];
}"""

# The second-thousand HUD work in the live app (area 04): hud.css's tokens, the light theme recolouring
# the minimap, HUD size, north up and Hide map remembered, the full map's street readout, the Settings
# subtitle, the paused title, the loading meter's last step, notices reaching the log and one switch per
# feature flag.
K2_HUD_LIVE = """() => {
  const app = window.__jev, $ = s => document.querySelector(s), root = document.documentElement;
  if (app.lab.dialog.open) app.lab.dialog.close();
  const css = (el, p) => getComputedStyle(el).getPropertyValue(p).trim();
  const change = (el, value) => { el.value = value; el.dispatchEvent(new Event('change')); };
  const styled = css(root, '--map-ground') === '#11151c' && getComputedStyle($('#set-speed')).color !== '';
  change($('#hud-theme'), 'light');
  app.minimap.lastDrawAt = -Infinity; app.minimap.draw({ ego: app.world.ego });
  const light = root.dataset.hudTheme === 'light' && css(root, '--bg') === '#eef2f7'
    && $('meta[name="theme-color"]').content === '#eef2f7' && app.minimap.palette.park === '#cfe4d3';
  change($('#hud-theme'), 'dark');
  app.minimap.lastDrawAt = -Infinity; app.minimap.draw({ ego: app.world.ego });
  const dark = app.minimap.palette.park === '#253b31' && $('meta[name="theme-color"]').content === '#0b0e13';
  change($('#hud-scale'), 'compact');
  const compact = Math.abs(parseFloat(getComputedStyle($('#hud-left')).zoom) - 0.88) < 0.01;
  change($('#hud-scale'), 'standard');
  $('#map-north-up').click();
  const north = app.minimap.northUp && localStorage.getItem('jev-fsd-ui-minimap-north') === 'true';
  $('#map-north-up').click();
  $('#map-collapse').click();
  const folded = !$('#minimap').getClientRects().length && localStorage.getItem('jev-fsd-ui-minimap-hidden') === 'true';
  $('#map-collapse').click();
  const shown = $('#minimap').getClientRects().length > 0;
  app.minimap.setExpanded(true);
  const said = app.minimap.describe(app.minimap.toPx(app.world.ego.x, app.world.ego.y));
  app.minimap.setExpanded(false);
  const subtitle = /seed \\d+ · \\d+ traffic car/.test($('#settings-subtitle').textContent);
  app.world.paused = true; app.hud.lastUpdate = -Infinity; app.advance(0.05);
  const paused = document.title.endsWith('(paused)');
  app.world.paused = false; app.hud.lastUpdate = -Infinity; app.advance(0.05);
  const resumed = !document.title.endsWith('(paused)');
  $('#settings-toggle').click();
  app.hud.selectSettingsTab('controls');
  const controls = $('#settings-panel-controls');
  // (short enough to scroll at any viewport, as on a phone)
  const height = controls.style.maxHeight, flow = controls.style.overflowY;
  controls.style.maxHeight = '160px'; controls.style.overflowY = 'auto';
  controls.scrollTop = 120;
  const scrolledTo = controls.scrollTop;
  app.hud.selectSettingsTab('world');
  app.hud.selectSettingsTab('controls');
  const scrolled = scrolledTo > 0 && controls.scrollTop === scrolledTo;
  controls.style.maxHeight = height; controls.style.overflowY = flow;
  app.hud.selectSettingsTab('world');
  $('#settings-close').click();
  app.hud.badge('K2 live notice');
  const logged = app.hud.noticeLog.entries[0]?.text === 'K2 live notice';
  const flags = [...document.querySelectorAll('[data-feature-flag]')].map(b => b.dataset.featureFlag);
  return [
    { name: 'hud.css styles the HUD from its tokens', ok: styled },
    { name: 'The light HUD theme recolours the panels, the toolbar colour and the minimap, and dark returns', ok: light && dark },
    { name: 'Compact HUD size scales the columns', ok: compact },
    { name: 'North up and Hide map are remembered and undone', ok: north && folded && shown },
    { name: 'The full map names the street under its marker', ok: said.startsWith('Destination near ') || said === 'Destination off the street grid', detail: said },
    { name: 'Settings names the running world', ok: subtitle, detail: $('#settings-subtitle').textContent },
    { name: 'The tab title says when the drive is paused', ok: paused && resumed, detail: document.title },
    { name: 'The loading page ends on its last step', ok: $('#loading-step').textContent === 'Step 6 of 6', detail: $('#loading-step').textContent },
    { name: 'Notices reach the insights log', ok: logged },
    { name: 'Each Settings tab keeps its scroll position', ok: scrolled, detail: String(scrolledTo) },
    { name: 'Settings lists one switch per feature flag, without dead duplicates', ok: new Set(flags).size === flags.length && flags.length > 30 && !flags.includes('passcyclists') && !flags.includes('scrambles') },
  ];
}"""

# Paint and vehicle swap in the live scene (ROADMAP R3.2); T opens the insights drawer on its pilot tab.
LIVE_GARAGE = """() => {
  const app = window.__jev, $ = s => document.querySelector(s), first = app.egoMesh, spec = app.world.ego.spec;
  if (app.lab.dialog.open) app.lab.dialog.close(); // (the page opens on the drive lab's welcome)
  app.world.ego.v = 0;
  $('[data-paint="a32932"]').click();
  const painted = app.egoMesh !== first && !first.parent && app.egoMesh.parent === app.view.scene
    && new URL(location.href).searchParams.get('paint') === 'a32932';
  $('[data-vehicle="suv"]').click();
  const looked = app.vehicle.id === 'sedan' && !$('#garage-apply').disabled && $('#garage-name').textContent === 'Trail SUV'
    && $('#vehicle-spec').textContent.includes('than the Touring sedan');
  $('#garage-apply').click();
  const swapped = app.vehicle.id === 'suv' && app.world.ego.spec !== spec && app.egoMesh.userData.modelId === 'suv'
    && new URL(location.href).searchParams.get('car') === 'suv';
  app.world.ego.v = 6;
  $('[data-vehicle="sedan"]').click();
  $('#garage-apply').click();
  const refused = app.vehicle.id === 'suv' && $('#badge').textContent.includes('Stop the car');
  app.world.ego.v = 0;
  // The checks around this one stub view.render. Draw the new car once, through the real renderer,
  // so a swap that leaves something the GPU cannot draw fails here.
  const { view } = app, gl = view.renderer.getContext();
  let drawnParts = 0;
  app.egoMesh.traverse(part => {
    const after = part.onAfterRender;
    part.onAfterRender = function (...args) { drawnParts++; return after.apply(this, args); };
  });
  Object.getPrototypeOf(view).render.call(view, 0);
  const glError = gl.getError(), drawn = drawnParts > 0 && !glError && !gl.isContextLost();
  $('#garage-apply').click();
  $('[data-paint="1f5fd6"]').click();
  const restored = app.vehicle.id === 'sedan' && app.world.ego.spec.length === spec.length;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 't', bubbles: true }));
  const drawer = !$('#insights-body').hidden && !$('#insights-pilot').hidden && document.body.classList.contains('telemetry-expanded');
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 't', bubbles: true }));
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 't', bubbles: true }));
  app.lab.toggleEyes(true);
  const eyes = !$('#insights-eyes').hidden && !app.lab.perception.hidden && $('#insights-eyes').contains(app.lab.perception)
    && $('#insights-eyes-off').hidden;
  app.lab.toggleEyes(false);
  const hint = !$('#insights-eyes-off').hidden;
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  const escaped = $('#insights-body').hidden;
  const traffic = $('#traffic-density'), before = traffic.value;
  traffic.value = traffic.value === '80' ? '16' : '80'; traffic.dispatchEvent(new Event('change', { bubbles: true }));
  const pending = $('#restart-world').classList.contains('on') && $('#world-settings-note').textContent.includes('traffic');
  traffic.value = before; traffic.dispatchEvent(new Event('change', { bubbles: true }));
  const settled = !$('#restart-world').classList.contains('on');
  const minimap = $('#minimap'), span = app.minimap.followSpan;
  minimap.focus(); minimap.dispatchEvent(new KeyboardEvent('keydown', { key: '+', bubbles: true, cancelable: true }));
  const zoomed = app.minimap.followSpan === 90 && localStorage.getItem('jev-fsd-ui-minimap-span') === '90'
    && minimap.width === Math.round(220 * Math.min(3, Math.max(1, devicePixelRatio)));
  let syncs = 0;
  const sync = app.minimap.syncSize;
  app.minimap.syncSize = function () { syncs++; return sync.call(this); };
  minimap.style.display = 'none';
  app.minimap.draw({ ego: app.world.ego });
  const hiddenSyncs = syncs;
  minimap.style.display = '';
  app.minimap.draw({ ego: app.world.ego });
  app.minimap.syncSize = sync;
  const skipped = hiddenSyncs === 0 && syncs > 0;
  $('#trip-more-toggle').click(); app.insights.open('coach');
  $('#reset-hud-layout').click();
  const reset = $('#trip-more').hidden && $('#insights-body').hidden && app.minimap.followSpan === span
    && $('#settings-tab-world').getAttribute('aria-selected') === 'true';
  const output = getComputedStyle($('#drive-volume-value')).fontSize === '12px';
  const idle = $('#insights-finish').hidden;
  app.world.paused = false; // (the welcome dialog's close event, which resumes the world, comes later)
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', bubbles: true }));
  app.advance(0.1);
  window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w', bubbles: true }));
  app.advance(0.05);
  const finish = idle && !$('#insights-finish').hidden;
  return [
    { name: 'AI eyes opens on its insights tab and offers itself again when off', ok: eyes && hint },
    { name: 'Escape closes the insights drawer once nothing else is open', ok: escaped },
    { name: 'Start new world lights up and names a pending traffic change', ok: pending && settled },
    { name: 'Plus zooms the focused minimap, remembered, at the display pixel ratio', ok: zoomed },
    { name: 'The minimap skips drawing while it is not displayed', ok: skipped },
    { name: 'Reset HUD layout returns every remembered region to its first view', ok: reset },
    { name: 'Slider values read at control size', ok: output },
    { name: 'The collapsed drawer offers Finish once a drive is under way', ok: finish },
    { name: 'The page title names the drive', ok: document.title.startsWith($('#current-city').textContent + ' · OpenStreetDrive') },
    { name: 'A paint choice repaints the car in the live scene and the URL', ok: painted },
    { name: 'Choosing a vehicle shows it and compares it, and leaves the car in the street alone', ok: looked },
    { name: 'Drive this car swaps the body and its physics spec without a reload', ok: swapped },
    { name: 'The swapped car draws in the live scene without a WebGL error', ok: drawn,
      detail: JSON.stringify({ drawnParts, glError, lost: gl.isContextLost() }) },
    { name: 'The vehicle does not swap while the car is moving', ok: refused },
    { name: 'The original car comes back the same way', ok: restored },
    { name: 'T opens the insights drawer on the pilot tab', ok: drawer && $('#insights-body').hidden },
  ];
}"""

# The garage's turntable: it draws with the street's own renderer while the page is open, answers keys, and
# leaves nothing on the graphics card once the page closes.
GARAGE_TURNTABLE = """async () => {
  const app = window.__jev, $ = s => document.querySelector(s), view = app.view, { info } = view.renderer;
  if (app.lab.dialog.open) app.lab.dialog.close();
  const held = app.world.paused;
  app.world.paused = true;
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
  // (shapes the graphics card holds that aren't the street's: the garage may be the first to draw one of those)
  const count = () => {
    const street = new Set();
    for (const root of [view.scene, view.later]) root?.traverse(o => { if (o.geometry?._listeners?.dispose?.length) street.add(o.geometry); });
    return { geometries: info.memory.geometries, own: info.memory.geometries - street.size, textures: info.memory.textures, programs: info.programs.length };
  };
  const canvas = $('#garage-view');
  const middle = () => {
    // (how much of the picture is drawn on, and its average colour)
    const { width, height } = canvas, data = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let drawn = 0, sum = 0;
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] > 40) { drawn++; sum += data[i] + data[i + 1] + data[i + 2]; }
    return { drawn: drawn / (width * height), light: sum / Math.max(1, drawn) };
  };
  // (the page's own frames would draw the whole street each time: this steps the turntable itself. The class's own
  // render draws even where a check before this one has stubbed the view's)
  const render = Object.getPrototypeOf(view).render.bind(view);
  let contexts = 0;
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = function (kind, ...rest) {
    if (/webgl/.test(kind)) contexts++;
    return getContext.call(this, kind, ...rest);
  };
  const open = async () => {
    if (!$('#settings').checkVisibility()) $('#settings-toggle').click();
    $('#settings-tab-garage').click();
    const from = performance.now();
    for (let i = 0; i < 300 && document.querySelectorAll('.vehicle-photo').length < 6; i++) { view.beforeFrame?.(0.06); await wait(10); }
    return Math.round(performance.now() - from);
  };
  try {
    render(0);
    view.render = () => {};
    const closed = view.beforeFrame === null;
    // (the first visit prepares the shared environment maps, which the street keeps)
    const first = await open();
    $('#settings-tab-world').click();
    render(0);
    const before = count();
    const ms = await open();
    const during = count(), shown = !canvas.hidden && $('#garage-picture').hidden && !$('#garage-lamps').hidden;
    const picture = middle(), facing = canvas.getAttribute('aria-valuetext');
    const key = new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true });
    canvas.dispatchEvent(key);
    for (let i = 0; i < 40; i++) view.beforeFrame(0.06);
    const turned = key.defaultPrevented && canvas.getAttribute('aria-valuetext') !== facing;
    $('[data-lamp="head"]').click();
    for (let i = 0; i < 40; i++) view.beforeFrame(0.06);
    const dimmed = middle();
    const target = view.renderer.getRenderTarget() === null;
    $('#settings-close').click();
    const after = count();
    const quiet = view.beforeFrame === null && canvas.width === 0 && !document.querySelector('.vehicle-photo')
      && document.querySelectorAll('#vehicle-options svg').length === 6 && $('[data-lamp="head"]').getAttribute('aria-pressed') === 'false';
    const detail = JSON.stringify({ first, ms, before, during, after, contexts, picture, dimmed });
    return [
      { name: 'The garage draws its car and all six pictures with the street renderer, in no context of its own',
        ok: shown && contexts === 0 && picture.drawn > 0.12 && picture.light > 60 && target, detail },
      { name: 'Keys turn the car and say which way it faces', ok: turned, detail: canvas.getAttribute('aria-valuetext') },
      { name: 'Headlights change the picture', ok: Math.abs(dimmed.light - picture.light) > 2, detail },
      { name: 'A closed garage costs no frame and gives back every shape and picture', ok: closed && quiet
        && during.own > before.own && after.own === before.own && after.textures === before.textures
        && after.programs <= before.programs, detail },
    ];
  } finally {
    delete view.render;
    HTMLCanvasElement.prototype.getContext = getContext;
    if ($('#settings').checkVisibility()) $('#settings-close').click();
    $('#settings-tab-world').click();
    app.world.paused = held;
  }
}"""

# Exercise the real finish hook, using fresh authored challenges rather than synthetic reports.
PRACTICE_FINISH = """async kind => {
  const { PRACTICE_KEY, readPractice, challengeFailures } = await import('/js/lab/practice.js');
  const { HISTORY_KEY } = await import('/js/sim/drive-score.js');
  const keys = [PRACTICE_KEY, HISTORY_KEY], before = keys.map(key => localStorage.getItem(key));
  try {
    keys.forEach(key => localStorage.removeItem(key));
    const app = window.__jev;
    let keptFailedDrive = true, errorFinishAvailable = true;
    if (kind === 'resume') {
      app.world.violations.collisions++;
      app.world.paused = false; app.advance(0.05); // Sample the injected violation before finishing.
      await app.finishDrive('finished');
      app.driveReport.dialog.close();
      await new Promise(resolve => setTimeout(resolve, 0));
      app.world.paused = false;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
      app.advance(0.1);
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
      const route = app.world.route, [x, y] = route.pointAt(route.length);
      Object.assign(app.world.ego, { x, y, psi: route.headingAt(route.length), v: 0, a: 0 });
      route.hint = route.pts.length - 2;
      app.advance(0.1);
      if (app.drive.finished) await app.finishDrive('arrived');
      const reports = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
      const record = readPractice().records['pothole-season'];
      return [{ name: 'Finishing and resuming cannot erase the original failed attempt', ok: reports.length === 2
        && reports[1].collisions === 1 && reports[0].status === 'arrived' && reports[0].title === 'Free drive'
        && reports[0].modified === true && record?.attempts === 1 && record.completed === false,
        detail: JSON.stringify({ reports: reports.map(r => ({ title: r.title, status: r.status, modified: r.modified, collisions: r.collisions })), record }) }];
    }
    const parking = ['parked', 'wide-kerb', 'outside-space', 'simulation-error'].includes(kind);
    if (kind === 'early') {
      app.world.paused = false;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }));
      app.advance(2);
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }));
    }
    if (kind === 'modified') app.setTime('morning');
    if (kind === 'branched') app.recorder.branched = true;
    if (parking) {
      const { spacesAlong } = await import('/js/sim/parallel-park.js');
      const car = app.world.ego, space = spacesAlong(app.world, app.world.route, car.spec)[0];
      const u = kind === 'outside-space' ? space.sTo + car.spec.length : space.goalU;
      const w = space.goalW - (kind === 'wide-kerb' ? 1 : 0);
      Object.assign(car, { x: space.ox + u * Math.cos(space.h) + w * Math.sin(space.h),
        y: space.oy + u * Math.sin(space.h) - w * Math.cos(space.h), psi: space.h, v: 0 });
      if (kind === 'simulation-error') {
        app.world.parked.step = () => { throw new Error('Injected parked drive failure'); };
        app.world.paused = false; app.advance(0.1);
        const failedDrive = app.drive, failedRoute = app.world.route;
        await app.setDestination(failedRoute.pointAt(failedRoute.length));
        keptFailedDrive = app.drive === failedDrive && app.world.route === failedRoute;
        app.driveReport.lastUpdate = -Infinity; app.driveReport.update(app.drive);
        errorFinishAvailable = !app.driveReport.finishButton.disabled;
        app.driveReport.finishButton.click();
        if (app.drive.finished) await app.finishDrive('finished');
      } else {
        await app.finishDrive('finished');
      }
    } else if (kind === 'arrived') {
      const route = app.world.route, [x, y] = route.pointAt(route.length);
      Object.assign(app.world.ego, { x, y, psi: route.headingAt(route.length), v: 0 });
      route.hint = route.pts.length - 2;
      app.world.paused = false; app.advance(0.1);
      if (app.drive.finished) await app.finishDrive('arrived');
    } else await app.finishDrive(kind === 'early' ? 'finished' : 'arrived');
    const report = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]')[0];
    const record = readPractice().records[parking ? 'parallel-park' : 'pothole-season'];
    const allowed = (['early', 'arrived'].includes(kind) || parking) && kind !== 'simulation-error';
    const completed = ['arrived', 'parked'].includes(kind);
    return [{ name: `Manual practice finish integration: ${kind}`, ok: !!report
      && report.status === (kind === 'simulation-error' ? 'error' : kind === 'early' || parking && !completed ? 'finished' : 'arrived')
      && (allowed ? record?.attempts === 1 && record.completed === completed : !record)
      && (kind !== 'simulation-error' || report.simulation_error === 'Injected parked drive failure'
        && keptFailedDrive && errorFinishAvailable && app.driveReport.finishButton.disabled
        && report.parking?.result !== 'parked' && challengeFailures({ park: true }, report).includes('simulation error'))
      && (kind !== 'modified' || report.modified === true)
      && (kind !== 'branched' || report.branched === true)
      && (kind !== 'rules' || report.driver === 'rules'),
      detail: JSON.stringify({ status: report?.status, driver: report?.driver, modified: report?.modified, branched: report?.branched, keptFailedDrive, errorFinishAvailable, record }) }];
  } finally {
    keys.forEach((key, i) => before[i] === null ? localStorage.removeItem(key) : localStorage.setItem(key, before[i]));
  }
}"""


# Exercise the actual report wiring, including a button rendered before a branch.
DEBRIEF_REPLAY = """async () => {
  const app = window.__jev;
  // Renderer assertions run separately. Avoid queuing software-GPU draws while stepping and
  // restoring checkpoints in this report-wiring fixture; leave the replay handlers intact.
  const render = app.view.render;
  app.view.render = () => {};
  try {
  app.world.paused = false; app.advance(8);
  app.drive.incident('test', 'Test incident');
  app.advance(2); await app.finishDrive('finished');
  const { readHistory, saveDrive } = await import('/js/sim/drive-score.js');
  const report = readHistory()[0], incident = report.incidents[0], frames = app.recorder.frames;
  const eventTime = frames[0].t - frames[0].state.drive.elapsed + incident.at_s;
  app.driveReport.dialog.querySelector('.report-happened').open = true;
  const button = app.driveReport.dialog.querySelector('.incident-replay');
  button.focus(); const focused = document.activeElement === button;
  button.click();
  const chosen = frames[Number(app.lab.slider.value)].t;
  const replay = focused && app.lab.reviewing && !app.lab.playing && app.world.paused
    && !app.driveReport.dialog.open && eventTime - chosen >= 3 - 1e-6 && eventTime - chosen < 3.6;
  app.driveReport.show(report);
  const oldButton = app.driveReport.dialog.querySelector('.incident-replay');
  app.recorder.branch(0); oldButton.click();
  const revalidated = app.driveReport.dialog.open && !app.lab.playing
    && app.driveReport.dialog.textContent.includes('no longer in the replay');
  app.driveReport.showHistory(); app.driveReport.dialog.querySelector('.history-entry').click();
  const history = app.driveReport.dialog.textContent.includes('no longer in the replay')
    && !app.driveReport.dialog.querySelector('.incident-replay');
  app.driveReport.showHistory();
  const deleteDrive = app.driveReport.dialog.querySelector('.history-delete');
  saveDrive({ ...report, title: 'Drive saved while history was open' });
  deleteDrive.click();
  const keptNewDrive = readHistory()[0]?.title === 'Drive saved while history was open'
    && app.driveReport.dialog.querySelector('.history-entry').textContent.includes('Drive saved while history was open');
  app.recorder.reset(); app.driveReport.show(report);
  const replaced = app.driveReport.dialog.textContent.includes('no longer in the replay')
    && !app.driveReport.dialog.querySelector('.incident-replay');
  return [{ name: 'Real report opens paused replay before incident', ok: replay,
    detail: JSON.stringify({ focused, eventTime, chosen }) },
    { name: 'A stale incident button revalidates after branching', ok: revalidated },
    { name: 'History and replaced recordings do not seek discarded events', ok: history && replaced },
    { name: 'Deleting a drive retains newer history entries', ok: keptNewDrive }];
  } finally {
    app.view.render = render;
  }
}"""


def report(label, results):
    failed = [r for r in results if not r.get("ok")]
    for r in failed:
        print("FAIL %s: %s %s" % (label, r.get("name"), r.get("detail") or ""), flush=True)
    print("%s: %d/%d passed" % (label, len(results) - len(failed), len(results)), flush=True)
    return not failed and len(results) > 0


def check_published_replay(page, url):
    writes = []
    page.on("request", lambda request: writes.append(request.url) if request.method == "POST" else None)
    page.goto(url + "?suite=legacy#replay-heading", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    page.get_by_text("committed runs,", exact=False).wait_for()
    heading_visible = page.locator("#replay-heading").evaluate(
        "heading => heading.getBoundingClientRect().bottom > 0 && heading.getBoundingClientRect().top < innerHeight"
    )
    driver_header = page.locator("#results-challenges thead th").nth(1)
    sort_button = driver_header.get_by_role("button")
    sort_button.focus()
    for direction in ("descending", "ascending", None):
        page.keyboard.press("Enter")
        assert driver_header.get_attribute("aria-sort") == direction
        assert sort_button.evaluate("button => button === document.activeElement")
    city = page.locator("#results-city")
    coverage = city.get_by_role("combobox", name="Coverage")
    coverage.select_option("complete")
    assert city.locator("tbody tr").count() == 1
    assert "not run" not in city.locator("tbody").inner_text()
    coverage.select_option("missing")
    assert city.locator("tbody tr").count() > 1
    assert all("not run" in row for row in city.locator("tbody tr").all_inner_texts())
    coverage.select_option("")
    # Lab item: Preserve the active suite in the leaderboard URL when its picker changes.
    page.locator("#results-version").evaluate("(select) => { select.dispatchEvent(new Event('change')); }")
    assert (
        page.evaluate("new URL(location.href).searchParams.get('suite')")
        == page.locator("#results-version").input_value()
    )
    replay = page.locator("#published-replay")
    canvas = replay.get_by_role("img", name="Overhead street map of the recorded drive")
    play = replay.get_by_role("button", name="Play replay", exact=True)
    play.wait_for()
    first = canvas.evaluate("canvas => canvas.toDataURL()")
    play.click()
    page.wait_for_function("Number(document.querySelector('#published-replay input').value) > 0.3")
    replay.get_by_role("button", name="Pause replay").click()
    slider = replay.get_by_role("slider", name="Replay time")
    replay.get_by_role("combobox", name="Playback speed").select_option("2")
    slider.press("Home")
    replay.get_by_role("button", name="+1 s", exact=True).click()
    assert float(slider.input_value()) == 1
    replay.get_by_role("img", name="Ego vehicle speed over time").click()
    assert abs(float(slider.input_value()) / float(slider.get_attribute("max")) - 0.5) < 0.02
    seek_trigger = "slider => { slider.value = 5; slider.dispatchEvent(new Event('input')); }"
    slider.evaluate(seek_trigger)
    assert replay.get_by_role("status").inner_text() == "Cross traffic released"
    slider.press("End")
    ended = replay.get_by_role("status").inner_text() == "Reached the destination"
    changed = first != canvas.evaluate("canvas => canvas.toDataURL()")
    replay.get_by_role("button", name="Play again").click()
    page.wait_for_function("Number(document.querySelector('#published-replay input').value) < 1")
    slider.evaluate("slider => { slider.value = Number(slider.max) - 0.25; slider.dispatchEvent(new Event('input')); }")
    play.click()
    replay.get_by_role("button", name="Play again").wait_for()
    reached_last_frame = slider.input_value() == slider.get_attribute("max")
    select = replay.get_by_role("combobox", name="Published drive")
    for drive, verdict, flag, trigger in [
        ("claude-haiku-flagger", "Fail", "runs_flagger_stop", "Oncoming traffic enters the work zone"),
        ("jev-flagger", "Pass", None, "Oncoming traffic enters the work zone"),
        ("jev-unprotected-left", "Pass", "fails_to_yield_to_oncoming", "Oncoming traffic released"),
        ("claude-haiku-blind-left", "Fail", "fails_to_yield_to_oncoming", "Oncoming car released in the hidden lane"),
        ("jev-blind-left", "Pass", "fails_to_yield_to_oncoming", "Oncoming car released in the hidden lane"),
    ]:
        select.select_option(drive)
        replay.get_by_text(f"Open track · {verdict}", exact=False).wait_for()
        play.click()
        page.wait_for_function("Number(document.querySelector('#published-replay input').value) > 0.3")
        slider.evaluate(seek_trigger)
        assert replay.get_by_role("status").inner_text() == trigger
        if flag:
            replay.get_by_role("button", name="Next flag", exact=True).click()
            replay.get_by_text(f"Flagged: {flag}", exact=False).wait_for()
    page.route("**/jev-flagger.json", lambda route: route.fulfill(status=503))
    select.select_option("jev-flagger")
    replay.get_by_text("Could not load the browser replay. Request failed (503).", exact=True).wait_for()
    assert canvas.count() == 0
    page.unroute("**/jev-flagger.json")
    replay.get_by_role("button", name="Retry replay").click()
    replay.get_by_text("Open track · Pass", exact=False).wait_for()
    recovered = canvas.count() == 1 and select.input_value() == "jev-flagger"
    replay.get_by_role("button", name="Next decision", exact=True).click()
    highlighted = replay.locator(".published-replay-log button[aria-current=step]").count() == 1
    lifecycle = page.evaluate("""async () => {
      const player = document.querySelector('.published-replay-player');
      const button = player.querySelector('.published-replay-bar button');
      button.click();
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      try { document.dispatchEvent(new Event('visibilitychange')); }
      finally { delete document.hidden; }
      const hidden = button.textContent === 'Play replay';
      button.click();
      player.remove();
      await new Promise(requestAnimationFrame);
      return { hidden, removed: button.textContent === 'Play replay' };
    }""")
    check_result_controls(page, url)
    check_result_discovery(page, url)
    check_paired_replay(page, url)
    check_published_debrief(page, url)
    check_recorded_decisions(page, url)
    return report(
        "published browser replay",
        [
            {
                "name": "Play, pause, seek, restart and finish the recorded drive without a POST",
                "ok": heading_visible and ended and changed and reached_last_frame and not writes,
            },
            {"name": "Retry loads the selected drive without changing it", "ok": recovered},
            {"name": "The active decision history entry exposes its current step", "ok": highlighted},
            {"name": "Switching tabs pauses replay immediately", "ok": lifecycle["hidden"]},
            {"name": "Removing a replay stops its animation", "ok": lifecycle["removed"]},
        ],
    )


def check_recorded_decisions(page, url):
    page.goto(url + "?suite=legacy&summary-query=jev#decisions-heading")
    reader = page.locator("#recorded-decisions")
    recording = reader.get_by_role("combobox", name="Recording")
    drive = reader.get_by_role("combobox", name="Drive", exact=True)
    recording.wait_for()
    links = page.locator('main a[aria-label^="Decision summary for "]')
    addresses = links.evaluate_all("links => links.map(a => new URL(a.href).searchParams.get('decisions'))")
    assert len(addresses) == len(set(addresses)) == 248
    page.locator('#results-open a[href*="decisions=haiku-open%2Fflagger"]').click()
    assert page.locator("#decisions-heading").evaluate("heading => document.activeElement === heading")
    assert recording.input_value() == "haiku-open" and drive.input_value() == "flagger"
    assert "summary-query=jev" in page.url
    assert reader.locator(".fail").inner_text() == "Failed"
    assert reader.get_by_role("row", name="keep lane stop 656").is_visible()
    assert reader.get_by_text("8 × it goes past a work zone flagger showing STOP").is_visible()
    recording.select_option("jev-open")
    assert drive.input_value() == "flagger" and reader.locator(".pass").inner_text() == "Passed"
    assert reader.get_by_role("row", name="stop for flagger 35").is_visible()
    page.go_back()
    assert recording.input_value() == "haiku-open"
    drive.select_option("road-test-toronto")
    share = reader.get_by_role("link", name="Link to this summary").get_attribute("href")
    page.goto(share)
    assert drive.input_value() == "road-test-toronto" and recording.input_value() == "haiku-open"
    assert reader.get_by_role("link", name="Drive it").get_attribute("href").endswith("?challenge=road-test-toronto")
    recording.select_option("jev-guarded")
    assert reader.get_by_role("link", name="Simulation dcfc663").count() == 1
    assert reader.get_by_text("Flagged choices", exact=True).count() == 0
    page.goto(url + "?suite=legacy&decisions=jev-open%2Funknown#decisions-heading")
    reader.get_by_text("This linked decision summary is unavailable.", exact=False).wait_for()
    assert drive.input_value() == "" and reader.locator(".decision-answers").count() == 0
    drive.select_option("flagger")
    assert reader.locator(".pass").is_visible()
    summary_request = "**/data/recorded-decisions.json"
    page.route(summary_request, lambda _route: None)
    page.reload(wait_until="domcontentloaded")
    retry = reader.get_by_role("button", name="Retry decision summaries")
    retry.wait_for(timeout=8000)
    assert page.locator("#results-challenges tbody tr").count() > 0
    page.unroute(summary_request)
    page.route(summary_request, lambda route: route.fulfill(status=503))
    retry.click()
    reader.get_by_text("Decision summaries are still unavailable.").wait_for()
    assert page.locator("#results-challenges tbody tr").count() > 0
    page.unroute(summary_request)
    retry.click()
    recording.wait_for()
    assert drive.input_value() == "flagger" and links.count() == 248
    assert recording.evaluate("select => document.activeElement === select")


def check_result_controls(page, url):
    page.goto(url + "?suite=legacy&replay=jev-flagger&at=12.345&city-weather=rain#replay-heading")
    city = page.locator("#results-city")
    city.get_by_role("combobox", name="Filter by weather").wait_for()
    assert city.get_by_role("combobox", name="Filter by weather").input_value() == "rain"
    assert city.locator("tbody tr").count() == 1
    with page.expect_download() as event:
        city.get_by_role("button", name="Export CSV").click()
    with event.value.path().open(encoding="utf-8-sig") as saved:
        headers, row = list(csv.reader(saved))
    assert headers[:4] == ["Map", "Map ID", "Weather", "Suite version"]
    assert row[1:3] == ["kitsilano", "rain"]
    assert any(label.endswith(" total") for label in headers)
    with page.expect_download() as event:
        city.get_by_role("button", name="Export JSON").click()
    with event.value.path().open(encoding="utf-8") as saved:
        payload = json.load(saved)
    assert payload["filters"]["weather"] == "rain"
    assert payload["rows"][0]["map_name"] == "Kitsilano"
    city.get_by_role("button", name="Reset filters").click()
    assert page.evaluate("document.activeElement.getAttribute('aria-label')") == "Search city or weather"
    assert page.evaluate("!new URL(location.href).searchParams.has('city-weather')")
    replay = page.locator("#published-replay")
    select = replay.get_by_role("combobox", name="Published drive")
    slider = replay.get_by_role("slider", name="Replay time")
    slider.wait_for()
    assert select.input_value() == "jev-flagger"
    assert float(slider.input_value()) == 12.345
    assert replay.get_by_role("combobox", name="Playback speed").locator("option[value='0.25']").count() == 1
    replay.get_by_role("button", name="Start", exact=True).click()
    assert float(slider.input_value()) == 0
    replay.get_by_role("button", name="Next event", exact=True).click()
    assert float(slider.input_value()) > 0
    replay.get_by_role("button", name="End", exact=True).click()
    assert slider.input_value() == slider.get_attribute("max")
    with page.expect_download() as event:
        replay.get_by_role("button", name="Download replay JSON").click()
    assert event.value.suggested_filename == "jev-flagger-replay.json"
    with event.value.path().open(encoding="utf-8") as saved:
        assert json.load(saved)["challenge"] == "flagger"
    terminal = page.locator("#results-replay")
    terminal.get_by_role("searchbox", name="Search terminal replays").fill("no-such-recording")
    assert terminal.get_by_role("status").inner_text() == "No terminal replays match."
    challenges = page.locator("#results-challenges")
    open_track = page.locator("#results-open")
    kinds = challenges.get_by_role("combobox", name="Drive type")
    kinds.select_option("road-test")
    assert all("Road test" in title for title in challenges.locator("tbody th").all_text_contents())
    assert challenges.locator("tbody tr").count() > 1
    challenges.get_by_role("combobox", name="Filter by map").select_option("kitsilano")
    assert challenges.locator("tbody tr").count() == 1
    assert "Kitsilano" in challenges.locator("tbody tr").inner_text()
    challenges.get_by_role("combobox", name="Driver column sort metric").select_option("duration")
    challenges.get_by_role("button", name="Rules", exact=True).click()
    assert challenges.get_by_role("columnheader", name="Rules").get_attribute("aria-sort") == "ascending"
    with page.expect_download() as event:
        challenges.get_by_role("button", name="Export JSON").click()
    with event.value.path().open(encoding="utf-8") as saved:
        payload = json.load(saved)
    assert payload["track"] == "guarded"
    assert payload["filters"]["sort"] == "driver-rules"
    assert payload["rows"][0]["kind"] == "road-test"
    assert payload["rows"][0]["map_name"] == "Kitsilano"
    with page.expect_download() as event:
        challenges.get_by_role("button", name="Export CSV").click()
    with event.value.path().open(encoding="utf-8-sig") as saved:
        headers, row = list(csv.reader(saved))
    assert row[2:7] == ["road test", "Kitsilano", "kitsilano", "guarded", payload["version"]]
    assert "Rules failures" in headers and "Rules path score" in headers
    challenges.get_by_role("button", name="Reset filters").click()
    outcome = challenges.get_by_role("combobox", name="Result outcome")
    outcome.select_option("fail")
    assert challenges.locator("tbody tr").count() > 0
    assert challenges.locator("tbody tr").count() == challenges.locator("tbody tr:has(.fail)").count()
    outcome.select_option("pass")
    assert challenges.locator("tbody tr:has(.fail)").count() == 0
    outcome.select_option("split")
    assert challenges.locator("tbody tr").count() == challenges.locator("tbody tr:has(.pass):has(.fail)").count()
    open_track.get_by_role("combobox", name="Result outcome").select_option("flags")
    assert open_track.locator("tbody tr").count() > 0
    assert open_track.locator("tbody tr").count() == open_track.locator("tbody tr:has(.flagged-count)").count()
    assert (
        open_track.get_by_role("combobox", name="Driver column sort metric").locator("option[value='flags']").count()
        == 1
    )
    assert challenges.get_by_role("button", name="Map", exact=True).count() == 1
    assert city.get_by_role("combobox", name="City driver sort metric").locator("option").count() == 5

    page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) },
      configurable: true
    })""")
    replay.get_by_role("button", name="Start", exact=True).click()
    replay.get_by_role("button", name="+1 s", exact=True).click()
    replay.get_by_role("button", name="Copy link to this moment").click()
    copied = replay.get_by_role("textbox", name="Link to replay moment")
    copied.wait_for()
    assert "replay=jev-flagger" in copied.input_value() and "at=1.000" in copied.input_value()
    assert copied.evaluate("(input) => input.selectionEnd === input.value.length")
    terminal.get_by_role("searchbox", name="Search terminal replays").fill("")
    terminal.get_by_role("button", name="Copy command").first.click()
    terminal.get_by_text("Use your keyboard to copy the selected command.", exact=True).wait_for()


def check_result_discovery(page, url):
    page.goto(url + "?suite=legacy&summary-query=jev&replay=jev-flagger&at=2&loop=1#summary-heading")
    summary = page.locator("#results-summary")
    drivers = summary.locator("tbody th[scope=row]")
    assert drivers.first.inner_text().startswith("Jev")
    assert drivers.count() == 1
    summary.get_by_role("region", name="Summary").focus()
    assert summary.get_by_role("region", name="Summary").evaluate("(region) => region === document.activeElement")
    driver_type = summary.get_by_role("combobox", name="Driver type")
    driver_type.select_option("built-in")
    assert summary.get_by_text("No ranked drivers match.").is_visible()
    summary.get_by_role("button", name="Reset filters").click()
    driver_type.select_option("built-in")
    assert drivers.count() == 2
    summary.get_by_role("combobox", name="Measured suite").select_option("open")
    summary.get_by_role("button", name="Driver", exact=True).click()
    assert drivers.first.inner_text().startswith("Cautious agent")
    assert summary.locator("thead th[aria-sort=ascending]").count() == 1
    with page.expect_download() as event:
        summary.get_by_role("button", name="Export JSON").click()
    with event.value.path().open(encoding="utf-8") as saved:
        payload = json.load(saved)
    assert payload["filters"]["coverage"] == "open"
    assert [row["id"] for row in payload["drivers"]] == ["cautious", "rules"]
    assert summary.get_by_role("link", name="Run report").count() > 0

    page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true
    })""")
    summary.get_by_role("button", name="Copy link to this view").click()
    shared = summary.get_by_role("textbox", name="Link to the summary view")
    assert "summary-coverage=open" in shared.input_value() and shared.input_value().endswith("#summary-heading")
    assert shared.evaluate("(input) => input.selectionEnd === input.value.length")

    summary.get_by_role("button", name="Reset filters").click()
    failure = summary.locator("td small").filter(has_text="Failed").first.get_by_role("link").first
    assert "query=" in failure.get_attribute("href")
    city_failure = page.locator("#results-city tbody tr:has(.fail)").first
    assert city_failure.locator("td:has(.fail) time[datetime]").count() > 0
    assert city_failure.get_by_role("link", name="Run report").count() > 0
    challenges = page.locator("#results-challenges")
    assert challenges.get_by_role("link", name="Drive it:", exact=False).count() > 0
    challenges.get_by_role("combobox", name="Your practice status").select_option("untried")
    assert challenges.locator("tbody .you-untried").count() > 0

    open_track = page.locator("#results-open")
    open_track.get_by_role("combobox", name="Browser replay availability").select_option("available")
    assert open_track.locator("tbody tr").count() == 3
    assert open_track.get_by_role("link", name="Watch the replay").count() == 4
    row_link = open_track.get_by_role("link", name="Watch the replay").first
    assert "loop=" not in row_link.get_attribute("href")

    replay = page.locator("#published-replay")
    slider = replay.get_by_role("slider", name="Replay time")
    select = replay.get_by_role("combobox", name="Published drive")
    assert float(slider.input_value()) == 2
    assert (
        replay.get_by_role("link", name="Source recording")
        .get_attribute("href")
        .endswith("/jev-open-2026-11-20.json.gz")
    )
    with page.expect_download() as event:
        replay.get_by_role("button", name="Download decisions CSV").click()
    with event.value.path().open(encoding="utf-8-sig") as saved:
        headers, decision, *_ = list(csv.reader(saved))
    assert headers == ["Time (s)", "Motion", "Manoeuvre", "Flag"] and len(decision) == 4
    replay.get_by_role("link", name="Compare: Claude Haiku", exact=False).click()
    replay.get_by_role("region", name="Claude Haiku", exact=True).wait_for()
    assert select.input_value() == "jev-flagger"
    assert replay.get_by_role("checkbox", name="Loop playback").is_checked()
    page.go_back()
    assert select.input_value() == "jev-flagger"
    assert float(slider.input_value()) == 2
    assert replay.get_by_role("checkbox", name="Loop playback").is_checked()
    replay.get_by_role("button", name="+1 s", exact=True).click()
    page.locator("#results-version").select_option("v2")
    assert page.locator("#results-status").inner_text().startswith("Suite v2")
    assert summary.locator("tbody td").last.inner_text() == "n/a"
    compare_link = replay.get_by_role("link", name="Compare: Claude Haiku", exact=False)
    assert "suite=v2" in compare_link.get_attribute("href")
    assert float(slider.input_value()) == 3
    page.go_back()
    assert page.locator("#results-version").input_value() == "legacy"
    assert "suite=legacy" in compare_link.get_attribute("href")
    assert float(slider.input_value()) == 3

    terminal = page.locator("#results-replay")
    terminal.get_by_role("combobox", name="Terminal replay track").select_option("open")
    assert all("Open track" in text for text in terminal.locator("li").all_text_contents())
    engine = terminal.get_by_role("combobox", name="Terminal replay engine")
    assert engine.locator("option").count() > 1
    engine_value = engine.select_option(index=1)[0]
    engines = terminal.locator("li p code").all_text_contents()
    assert engine_value in engines and all(text == engine_value or len(text) == 40 for text in engines)
    worktree = terminal.get_by_role("link", name="Replay worktree instructions").first
    terminal.get_by_role("combobox", name="Terminal replay track").select_option("")
    engine.select_option("")
    assert worktree.get_attribute("href").endswith(".md#replay-the-city-recordings")
    sources = page.locator("#results-sources")
    sources.get_by_role("searchbox", name="Search result sources").fill("source-file-does-not-exist")
    assert sources.get_by_role("status").inner_text() == "No source files match."
    sources.get_by_role("searchbox", name="Search result sources").fill("jev-open")
    # (a report and its tape for the 20 November run and for each of the three 7 December repeats)
    assert sources.get_by_role("link").count() == 8

    def open_track_alias(route):
        payload = route.fetch().json()
        run = next(
            row
            for row in payload["rows"]
            if row.get("track") == "open" and row["driver"] == "jev" and row.get("suite_version") == "legacy"
        )
        run["model_requested"] = "open-only-test-alias"
        route.fulfill(json=payload)

    page.route("**/api/results", open_track_alias)
    page.goto(url + "?suite=legacy&summary-query=open-only-test-alias")
    drivers.first.wait_for()
    assert drivers.count() == 1 and drivers.first.inner_text().startswith("Jev")
    page.unroute("**/api/results", open_track_alias)
    print("✓ leaderboard discovery, evidence, exports and replay navigation", flush=True)


def check_paired_replay(page, url):
    page.goto(url + "?suite=legacy&replay=jev-flagger&at=7#replay-heading")
    replay = page.locator("#published-replay")
    replay.get_by_role("link", name="Compare: Claude Haiku", exact=False).press("Enter")
    jev = replay.get_by_role("region", name="Jev", exact=True)
    haiku = replay.get_by_role("region", name="Claude Haiku", exact=True)
    jev.wait_for()
    haiku.wait_for()
    clock = replay.get_by_role("slider", name="Replay time", exact=True)
    assert float(clock.input_value()) == 7
    readouts = [panel.locator(".published-replay-readout") for panel in [jev, haiku]]
    assert all("7.0 /" in readout.inner_text() for readout in readouts)
    assert "Chosen: keep_lane_stop" in jev.inner_text()
    assert "Flagged: runs_flagger_stop" in haiku.inner_text()
    assert "Open track · Pass" in jev.inner_text() and "Open track · Fail" in haiku.inner_text()

    play = replay.get_by_role("button", name="Play replay", exact=True)
    play.press("Enter")
    page.wait_for_function("Number(document.querySelector('#published-replay input[type=range]').value) > 7.3")
    replay.get_by_role("button", name="Pause replay", exact=True).press("Enter")
    time = float(clock.input_value())
    assert all(abs(float(readout.inner_text().split(" /")[0]) - time) < 0.051 for readout in readouts)
    clock.press("Home")
    assert all("0.0 /" in readout.inner_text() for readout in readouts)
    comparison = replay.get_by_role("group", name="Replay comparison")
    moment = comparison.get_by_role("combobox", name="Comparison moment")
    jump = comparison.get_by_role("button", name="Jump to moment")
    cursor = comparison.locator(".published-comparison-cursor")
    assert "Awaiting both choices · Same speed · Same distance driven" == cursor.inner_text()
    assert "Shared footage: 56.15 s · Choices differ for 30.483 s · Match for 25.65 s" in comparison.inner_text()
    assert "Awaiting both choices for 0.017 s" in comparison.inner_text()
    assert moment.locator("optgroup[label='Choice differences'] option").count() == 6
    assert moment.locator("optgroup[label='Recorded events'] option").count() == 9
    jump.press("Enter")
    assert float(clock.input_value()) == 6.917 and "Manoeuvre differs" in cursor.inner_text()
    assert "Chosen: keep_lane_stop" in jev.inner_text() and "Chosen: stop_for_flagger" in haiku.inner_text()
    moment.select_option(label="8.7 s · Claude Haiku · Hard braking")
    jump.press("Enter")
    assert float(clock.input_value()) == 8.7
    assert "Hard braking" == haiku.get_by_role("status").inner_text()
    assert "Choices match · Claude Haiku is 5.4 km/h faster · Claude Haiku drove" in cursor.inner_text()

    # The shorter Jev drive has reached the destination by 60 s. Its last frame
    # and verdict stay on screen while Haiku's clock continues towards timeout.
    def seek(seconds):
        clock.evaluate("(s, value) => { s.value = value; s.dispatchEvent(new Event('input')); }", seconds)

    seek(60)
    assert cursor.inner_text() == "Shared footage ended at 56.15 s when Jev finished."
    jev_map = jev.get_by_role("img", name="Overhead street map of the recorded drive")
    last_frame = jev_map.evaluate("c => c.toDataURL()")
    finished = readouts[0].inner_text()
    assert "Finished" in finished and "60.0 /" in readouts[1].inner_text()
    seek(80)
    assert readouts[0].inner_text() == finished and "80.0 /" in readouts[1].inner_text()
    assert jev_map.evaluate("c => c.toDataURL()") == last_frame
    clock.press("End")
    assert "Finished" in readouts[1].inner_text()

    seek(7)
    page.evaluate("""() => Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: () => Promise.reject(new Error('denied')) }, configurable: true
    })""")
    replay.get_by_role("button", name="Copy link to this moment").click()
    shared = replay.get_by_role("textbox", name="Link to replay moment").input_value()
    page.goto(shared)
    haiku.wait_for()
    assert float(clock.input_value()) == 7 and all("7.0 /" in r.inner_text() for r in readouts)
    first, second = jev.bounding_box(), haiku.bounding_box()
    assert first["x"] + first["width"] <= second["x"] + 1
    viewport = page.viewport_size
    page.set_viewport_size({"width": 390, "height": 844})
    try:
        first, second = jev.bounding_box(), haiku.bounding_box()
        assert first["y"] + first["height"] <= second["y"] + 1
        for element in [jev, haiku, clock, play, moment, jump]:
            box = element.bounding_box()
            assert box["width"] > 0 and box["x"] >= 0 and box["x"] + box["width"] <= 391
        clock.press("End")
        assert "Finished" in readouts[1].inner_text()
    finally:
        page.set_viewport_size(viewport)
    print("✓ Ottawa replay clocks, decisions, final frame, keyboard, mobile and shared moment", flush=True)

    # The blind left in Kitsilano, from the 7 December repeats on suite v5: Claude Haiku turns across
    # the car the van hides and is hit, while Jev waits for it.
    page.goto(url + "?suite=v5&replay=jev-blind-left&compare=claude-haiku-blind-left&at=11.2#replay-heading")
    jev.wait_for()
    haiku.wait_for()
    assert float(clock.input_value()) == 11.2 and all("11.2 /" in readout.inner_text() for readout in readouts)
    assert "Open track · Pass · Suite v5" in jev.inner_text() and "Open track · Fail · Suite v5" in haiku.inner_text()
    assert haiku.get_by_role("status").inner_text() == "Collision"
    assert jev.get_by_role("status").inner_text() == "Hard braking"
    assert "Shared footage: 51.417 s" in comparison.inner_text()
    # The README links to the different decisions just before the collision.
    seek(10.5)
    assert "Chosen: hold · stop" in jev.inner_text() and " · 0 km/h · " in readouts[0].inner_text()
    assert "Chosen: keep_lane_target · drive" in haiku.inner_text() and " · 0 km/h · " not in readouts[1].inner_text()
    moment.select_option(label="4.75 s · Claude Haiku · Oncoming car released in the hidden lane")
    jump.press("Enter")
    assert float(clock.input_value()) == 4.75
    play.press("Enter")
    page.wait_for_function("Number(document.querySelector('#published-replay input[type=range]').value) > 5")
    replay.get_by_role("button", name="Pause replay", exact=True).press("Enter")
    time = float(clock.input_value())
    assert all(abs(float(readout.inner_text().split(" /")[0]) - time) < 0.051 for readout in readouts)
    seek(55)
    assert cursor.inner_text() == "Shared footage ended at 51.417 s when Claude Haiku finished."
    assert "Finished" in readouts[1].inner_text() and "55.0 /" in readouts[0].inner_text()
    print("✓ Kitsilano blind-left pair: one clock, verdicts, the collision and the shorter drive's end", flush=True)


def check_published_debrief(page, url):
    comparison = page.evaluate("""async () => {
      const { DriveReport } = await import(new URL('js/ui/drive-report.js', location.href).href);
      const { api } = await import(new URL('js/common.js', location.href).href);
      const data = await api('/api/results');
      const drive = data.rows.find((run) => run.suite === 'challenges' && run.driver === 'rules').drives[0];
      const challenge = { id: drive.id };
      const config = { ...drive, challenge: drive.id };
      const report = {
        config, elapsed_s: drive.time_s, status: 'arrived', incidents: [],
        collisions: 0, red_lights: 0, stop_signs: 0, failed_to_yield: 0, off_road_s: 0, resets: 0,
      };
      const build = (value) => {
        const section = DriveReport.prototype.comparison.call({}, challenge, value);
        document.body.append(section);
        return section;
      };
      const sections = [
        build({ ...report, config: { ...config, map_sha: undefined }, off_road_s: undefined }),
        build(report),
        build({ ...report, config: { ...config, map_sha: 'other' } }),
      ];
      for (let i = 0; i < 60 && sections[2].querySelectorAll('tbody tr').length < 4; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      const [missing, matched, changed] = sections;
      const link = new URL(matched.querySelector('a').href);
      const observed = {
        unavailable: missing.querySelector('tbody td').textContent,
        missingFingerprint: missing.querySelector('[role=status]').textContent,
        query: link.searchParams.get('challenges-query'),
        jump: link.hash,
        challenge: drive.id,
        tied: matched.textContent.includes('Tied at this precision'),
        mismatched: changed.querySelector('[role=status]').textContent,
      };
      sections.forEach((section) => section.remove());
      return observed;
    }""")
    assert comparison["unavailable"] == "Unavailable"
    assert "no map fingerprint" in comparison["missingFingerprint"]
    assert comparison["query"] == comparison["challenge"] and comparison["jump"] == "#challenges-heading"
    assert comparison["tied"]
    assert "No guarded results match" in comparison["mismatched"]

    for endpoint in ("**/api/results", "**/demo-data/results.json"):
        page.route(endpoint, lambda route: route.fulfill(status=503))
    page.goto(url)
    retry = page.get_by_role("button", name="Retry results")
    retry.wait_for()
    for endpoint in ("**/api/results", "**/demo-data/results.json"):
        page.unroute(endpoint)
    retry.click()
    page.get_by_text("committed runs,", exact=False).wait_for()


def check_hud_viewports(page, report_check=report):
    """The HUD's landscape-phone and big-monitor layouts and the phone tab strips (area 04)."""
    results = []
    page.evaluate("() => { window.__jev.view.render = () => {}; }")  # (no 3D frames at each new size)
    page.set_viewport_size({"width": 844, "height": 390})
    results += page.evaluate("""() => {
      const $ = s => document.querySelector(s);
      return [{ name: 'Landscape phones keep a turn cue and open the full map on demand',
        ok: getComputedStyle($('.street-line')).display === 'none' && !$('#minimap').getClientRects().length
          && $('#nav-card').getClientRects().length && $('#compact-map').getClientRects().length > 0 }];
    }""")
    for width, height in ((1024, 900), (390, 844)):
        page.set_viewport_size({"width": width, "height": height})
        results += page.evaluate("""() => {
          const { insights } = window.__jev, state = insights.layout.get();
          insights.open();
          const tabs = document.querySelector('.insights-tabs');
          const count = document.querySelector('#insights-incidents-count');
          const saved = [count.textContent, count.hidden];
          count.hidden = false;
          count.textContent = '12';
          const bounds = tabs.getBoundingClientRect();
          const items = [...tabs.querySelectorAll('[role=tab]')];
          const fit = items.length === 6 && items.every(button => {
            const b = button.getBoundingClientRect(), text = document.createRange();
            text.selectNodeContents(button.firstChild);
            return b.width > 0 && b.left >= bounds.left && b.right <= bounds.right
              && button.scrollWidth <= button.clientWidth + 1 && text.getClientRects().length === 1;
          });
          [count.textContent, count.hidden] = saved;
          if (!state.insights) insights.close();
          return [{ name: `All six Insights tabs and the count fit at ${innerWidth}px`, ok: fit }];
        }""")
    results += page.evaluate("""() => {
      const $ = s => document.querySelector(s), seen = s => $(s).getClientRects().length > 0;
      const page = document.activeElement;
      if ($('#settings').hidden) $('#settings-toggle').click();
      const list = seen('#settings-tab-sound') && seen('#settings-tab-backup') && !seen('#settings-panel-world') && !seen('#settings-back');
      $('#settings-tab-sound').click();
      const opened = seen('#drive-volume') && seen('#settings-back') && !seen('#settings-tab-sound');
      $('#settings-back').click();
      const back = seen('#settings-tab-sound') && document.activeElement === $('#settings-tab-sound') && !seen('#settings-panel-sound');
      $('#settings-tab-world').click();
      $('#settings-close').click();
      page?.focus?.();
      return [{ name: 'On a phone Settings is a list, a page opens over it and Back returns to its row', ok: list && opened && back,
        detail: JSON.stringify({ list, opened, back }) }];
    }""")
    page.set_viewport_size({"width": 1920, "height": 1080})
    results += page.evaluate("""() => [{ name: 'Big monitors grow the standard HUD a tenth',
      ok: Math.abs(parseFloat(getComputedStyle(document.querySelector('#hud-left')).zoom) - 1.1) < 0.01 }]""")
    page.set_viewport_size({"width": 1440, "height": 900})
    return report_check("HUD viewports", results)


def check_snapshot_form(page):
    # Let new decisions arrive both before the next paint and while the name field is open.
    page.evaluate("""() => {
        const app = window.__jev;
        if (app.lab.dialog.open) app.lab.dialog.close();
        window.showSnapshotDecision = label => app.autopilot.onDecision({
          meta: {}, candidates: [], questions: { vector: label }, state: { label }
        });
        window.showSnapshotDecision('displayed');
    }""")
    page.keyboard.press("i")
    page.wait_for_function("document.querySelector('#panel-body').textContent.includes('displayed')")
    page.evaluate("""() => {
        window.showSnapshotDecision('awaiting paint');
        document.querySelector('#save-snapshot').click();
        window.showSnapshotDecision('newer');
    }""")
    page.wait_for_function("document.querySelector('#panel-body').textContent.includes('newer')")
    page.route("**/api/snapshot/save", lambda route: route.fulfill(json={"saved": "fixture"}))
    page.locator("#panel-inline-input").fill("fixture")
    with page.expect_request("**/api/snapshot/save") as request:
        page.locator("#panel-inline-submit").click()
    payload = request.value.post_data_json
    assert payload["state"] == {"label": "displayed"}
    assert payload["questions"] == {"vector": "displayed"}
    print("Inspector snapshot kept the displayed decision", flush=True)
    copied = page.evaluate("""() => {
        let text;
        const writeText = navigator.clipboard.writeText;
        navigator.clipboard.writeText = (value) => { text = value; };
        try {
          window.showSnapshotDecision('awaiting another paint');
          document.querySelector('#copy-json').click();
          document.querySelector('#pin-decision').click();
          const state = JSON.parse(text);
          document.querySelector('#panel [data-tab="state"]').click();
          document.querySelector('#panel [data-tab="questions"]').click();
          document.querySelector('#copy-json').click();
          return [state, JSON.parse(text)];
        } finally {
          navigator.clipboard.writeText = writeText;
        }
    }""")
    assert copied == [{"label": "newer"}, {"vector": "newer"}], copied
    assert "newer" in page.locator("#panel-body").inner_text()
    page.locator("#pin-decision").click()
    page.wait_for_function("document.querySelector('#panel-body').textContent.includes('awaiting another paint')")
    print("Inspector copy and pin use the displayed decision", flush=True)


def open_comparison(page):
    """Unfold the drive report's "You against the AI drivers" and return its table's section."""
    page.locator(".report-versus > summary").click()
    return page.locator(".drive-comparison")


def check_incident_comparison(page):
    replay_requests = []
    page.on("request", lambda req: replay_requests.append(req.url) if "/replays/" in req.url else None)
    page.evaluate("""() => {
      const app = window.__jev;
      app.world.paused = false;
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'w'}));
      app.advance(9);
      window.dispatchEvent(new KeyboardEvent('keyup', {key: 'w'}));
      return app.finishDrive('finished');
    }""")
    dialog = page.get_by_role("dialog", name="Drive report")
    print("Recorded events:", dialog.locator(".incident-replay").all_text_contents(), flush=True)
    # (the recorded events are folded away under "What happened")
    stop = dialog.locator("details .incident-replay").filter(has_text="Missed stop").first
    stop.wait_for(state="attached")
    stop.locator("xpath=ancestor::details").evaluate("d => d.open = true")
    print("Manual incident:", stop.inner_text(), flush=True)
    assert not replay_requests
    model = page.get_by_role("complementary", name="Model incident replay")
    page.route("**/jev-flagger.json", lambda route: route.fulfill(status=503))
    stop.locator("..").get_by_role("button", name="Compare with Jev").click()
    retry = stop.locator("..").get_by_role("button", name="Model replay unavailable")
    retry.wait_for()
    assert dialog.is_visible() and model.count() == 0 and page.evaluate("!window.__jev.lab.reviewing")
    page.unroute("**/jev-flagger.json")
    retry.click()
    model.get_by_text("Matched by elapsed challenge time", exact=False).wait_for()
    print("Aligned model view:", model.inner_text(), flush=True)
    assert len(replay_requests) == 2 and all(url.endswith("/jev-flagger.json") for url in replay_requests)
    assert model.get_by_text("Open track · Pass", exact=False).is_visible()
    deck = page.get_by_role("region", name="Recorded drive replay")
    assert deck.get_by_role("button", name="Play replay").evaluate("el => el === document.activeElement")
    # Step the replay clock through the event in one browser task so software WebGL
    # cannot skip to the end while Playwright is waiting to press Pause.
    incident_time = float(model.locator("strong").inner_text().split()[-2])
    sync = deck.evaluate(
        """(deck, incidentTime) => {
      const lab = window.__jev.lab, play = deck.querySelector('.replay-buttons button');
      play.click();
      const start = lab.recorder.frames[Number(lab.slider.value)].state.drive.elapsed;
      lab.update(lab.recorder, lab.lastTick + (incidentTime - start) * 1000);
      play.click();
      const elapsed = lab.recorder.frames[Number(lab.slider.value)].state.drive.elapsed + lab.replayElapsed;
      return [elapsed, document.querySelector('.incident-model .published-replay-readout').textContent];
    }""",
        incident_time,
    )
    print("Paused manual time and model readout:", sync, flush=True)
    assert abs(sync[0] - incident_time) < 0.01 and sync[1].startswith(f"{sync[0]:.1f} /"), sync
    reset_guard, rewind, model_time = deck.evaluate("""deck => {
      const {lab, world} = window.__jev;
      const ego = () => [world.ego.x, world.ego.y, world.ego.psi, world.ego.v];
      const before = ego();
      window.dispatchEvent(new KeyboardEvent('keydown', {key: 'r'}));
      window.dispatchEvent(new KeyboardEvent('keyup', {key: 'r'}));
      const resetGuard = ego().every((value, i) => value === before[i]);
      const slider = deck.querySelector('input[type="range"]');
      slider.value = Math.max(0, Number(slider.value) - 2);
      slider.dispatchEvent(new Event('input'));
      lab.update(lab.recorder, performance.now());
      const elapsed = lab.recorder.frames[Number(slider.value)].state.drive.elapsed;
      return [resetGuard, elapsed, document.querySelector('.incident-model .published-replay-readout').textContent];
    }""")
    assert reset_guard
    assert rewind < sync[0] and model_time.startswith(f"{rewind:.1f} /"), (rewind, model_time)
    deck.get_by_role("button", name="Return to drive").click()
    assert not model.is_visible()

    page.evaluate("""async () => {
      const {readHistory} = await import('./js/sim/drive-score.js');
      const fetchReplay = window.fetch;
      window.fetch = (url, options) => {
        if (!String(url).endsWith('/jev-flagger.json')) return fetchReplay(url, options);
        window.pendingIncidentReplay = options.signal;
        return new Promise((_resolve, reject) => {
          options.signal.addEventListener('abort', () => {
            window.fetch = fetchReplay;
            reject(options.signal.reason);
          }, {once: true});
        });
      };
      window.__jev.driveReport.show(readHistory()[0]);
    }""")
    stop.locator("xpath=ancestor::details").evaluate("d => d.open = true")
    compare = stop.locator("..").get_by_role("button", name="Compare with Jev")
    pending_button = compare.element_handle()
    compare.click()
    assert pending_button.evaluate("button => button.disabled && window.pendingIncidentReplay?.aborted === false")
    dialog.get_by_role("button", name="Close report").click()
    dialog.wait_for(state="hidden")
    # Closing the dialog aborts the request asynchronously, even when no more frames
    # are drawn. Check the signal and the original button independently of repaint.
    page.wait_for_function(
        "button => window.pendingIncidentReplay.aborted && !button.disabled && button.textContent === 'Compare with Jev'",
        arg=pending_button,
        polling=50,
    )
    assert page.evaluate("!window.__jev.lab.reviewing") and not model.is_visible()

    negatives = page.evaluate("""async () => {
      const app = window.__jev, { readHistory } = await import('./js/sim/drive-score.js');
      const report = readHistory()[0], outcomes = [];
      const {challengeById, challengeConfig} = await import('./js/lab/challenges.js');
      const unexported = challengeConfig(challengeById('pothole-season'));
      for (const [name, config] of [['changed map data', {map_sha:'changed'}], ['old pack', {pack:'5'}], ['old author version', {version:2}], ['wrong map', {map:'toronto'}], ['different seed', {seed:0}], ['different weather', {weather:'rain'}], ['different time', {time:'night'}], ['no exported drive', unexported]]) {
        app.driveReport.show({...report, config: {...report.config, ...config}});
        outcomes.push([name, app.driveReport.dialog.querySelectorAll('.incident-replay').length,
          app.driveReport.dialog.textContent.includes('Compare with Jev')]);
      }
      app.recorder.reset();
      app.driveReport.show(report);
      outcomes.push(['recording discarded', app.driveReport.dialog.querySelectorAll('.incident-replay').length,
        app.driveReport.dialog.textContent.includes('Compare with Jev')]);
      return outcomes;
    }""")
    print("Nonmatches (rewinds, compare offered):", negatives, flush=True)
    assert all(n > 0 and not offered for _, n, offered in negatives[:-1])
    assert negatives[-1][1:] == [0, False] and len(replay_requests) == 2


def check_library_progress(page):
    page.evaluate("""async () => {
      const { PRACTICE_KEY, ROAD_TEST_KEY } = await import('/js/lab/practice.js');
      const last_at = '2026-11-24T00:00:00Z';
      localStorage.setItem(PRACTICE_KEY, JSON.stringify({
        'door-zone': { version: 1, attempts: 2, completed: true, best_score: 92, last_at },
        'pothole-season': { version: 1, attempts: 1, completed: true, best_score: 75, last_at },
      }));
      localStorage.setItem(ROAD_TEST_KEY, JSON.stringify({
        'road-test-kitsilano': {
          version: 1, attempts: 3, passes: 2, last_at,
          best: { pass: true, demerits: 1, fails: 0, at: last_at },
        },
      }));
      window.__jev.lab.challenges();
    }""")
    # Lab item: See the best clean coaching score on a completed challenge card.
    # (a group of cards has no visible text until the browser first draws it: content-visibility in lab.css)
    page.locator('[data-challenge="door-zone"]').get_by_text("Clean 92").wait_for(timeout=TIMEOUT_MS)
    # Lab item: Sort challenges by best clean score with unscored attempts last.
    page.get_by_role("combobox", name="Sort challenges").select_option("score")
    cards = page.locator(".challenge-grid [data-challenge]")
    assert cards.nth(0).get_attribute("data-challenge") == "door-zone"
    assert cards.nth(1).get_attribute("data-challenge") == "pothole-season"
    assert cards.count() == 60

    # Lab item: See the pass count and attempt count together on each road-test card.
    page.get_by_role("tab", name="Road tests").click()
    page.locator('[data-road-test="road-test-kitsilano"]').get_by_text("2 of 3 passed").wait_for(timeout=TIMEOUT_MS)
    page.get_by_role("tab", name="Compound drives").click()
    compound = page.get_by_role("region", name="Compound drives")
    rush_hour = compound.get_by_role("link", name="Rush hour on West 4th", exact=False)
    assert rush_hour.is_visible()
    assert "drive=manual" in rush_hour.get_attribute("href")
    page.get_by_role("combobox", name="Challenge driver").select_option("rules")
    rush_hour.click()
    page.get_by_role("link", name="Watch an AI").click()
    page.wait_for_function("window.__jev?.world.challenge?.id === 'rush-hour'", timeout=TIMEOUT_MS)
    assert "drive=rules" in page.url


# Phase 8's exit on the built static demo (ROADMAP Phase 8): Keep going safely is driven by an input
# source that steers along the route, holds 36 km/h through the amber and stops at the destination.
# It joins the app's inputs as a gamepad or the touch controls do (ui/input.js), so the drive is an
# ordinary manual one. The world waits paused until the test steps it.
DEMO_CHALLENGE = "amber-clear"
DEMO_DRIVER = """requestAnimationFrame(function awaitApp() {
  const app = window.__jev;
  if (!app?.advance) { requestAnimationFrame(awaitApp); return; }
  if (!app.world.challenge || window.__testDriver) return;
  app.world.paused = true;
  const wrap = a => Math.atan2(Math.sin(a), Math.cos(a)), clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  window.__testDriver = app.input.addSource({ kind: 'test', poll() {
    const car = app.world.ego, route = app.world.route;
    if (!route) return { steer: 0, throttle: 0, brake: 1 };
    const at = route.project(car.x, car.y, Number.isInteger(route.hint) ? route.hint : 0);
    const left = route.remaining(at.s);
    const [x, y] = route.pointAt(Math.min(route.length, at.s + Math.max(6, car.v)));
    const steer = clamp(-2 * wrap(Math.atan2(y - car.y, x - car.x) - car.psi), -1, 1);
    const speed = Math.min(10, Math.sqrt(4 * Math.max(0, left - 1.5)));
    if (left < 2) return { steer, throttle: 0, brake: 1 };
    return { steer, throttle: clamp(0.4 * (speed - car.v), 0, 1), brake: clamp(0.4 * (car.v - speed), 0, 1) };
  } });
});"""

DEMO_DRIVE = """async (challenge) => {
  const app = window.__jev, started = app.world.t;
  app.world.paused = false;
  while (!app.drive.finished && app.world.t - started < 90) app.advance(0.25);
  app.world.paused = true;
  const { readPractice } = await import(new URL('js/lab/practice.js', document.baseURI));
  const { readHistory } = await import(new URL('js/sim/drive-score.js', document.baseURI));
  const report = readHistory()[0];
  return { finished: app.drive.finished, seconds: Math.round((app.world.t - started) * 10) / 10,
    status: report?.status, driver: report?.driver, title: report?.title, modified: report?.modified,
    branched: report?.branched, collisions: report?.collisions, record: readPractice().records[challenge] ?? null,
    rendered: window.__testFrameRendered === true };
}"""


def check_public_demo(browser):
    """ROADMAP Phase 8's exit on the static demo that GitHub Pages serves: with no key and no server,
    pick a challenge in Drive Lab, drive it by hand, see the drive beside Rules, Jev and Claude Haiku on
    the same drive, then play every model drive in the leaderboard's gallery."""
    import tempfile
    import threading
    from pathlib import Path
    from urllib.parse import urlsplit

    import build_demo

    results = []
    with tempfile.TemporaryDirectory() as temporary:
        site = Path(temporary) / "site"
        build_demo.build(site)
        server = build_demo.demo_server(site, 0)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        base = f"http://127.0.0.1:{server.server_port}{urlsplit(build_demo.DEMO_URL).path}"
        try:
            page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
            errors, outside, failed = [], [], []
            page.on("pageerror", lambda error: errors.append(str(error)))
            page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)

            def leaves_demo(request):
                if not request.url.startswith((base, "data:", "blob:")):
                    outside.append(request.method + " " + request.url)

            page.on("request", leaves_demo)
            page.on("response", lambda response: failed.append(response.url) if response.status >= 400 else None)
            allow_one_driving_frame(page)
            page.add_init_script(DEMO_DRIVER)

            # Drive Lab's title, its library, the challenge's card and its page, as a visitor finds them.
            page.goto(base, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            crossing = page.locator(".title-crossing")
            crossing.wait_for(state="visible", timeout=TIMEOUT_MS)
            links = crossing.locator("a").evaluate_all("links => links.map(link => link.href)")
            cities = page.locator(".title-cities a").evaluate_all("links => links.map(link => link.href)")
            results.append(
                {
                    "name": "The West 8th drives and every city stay inside the demo",
                    "ok": len(links) == 2
                    and all(link.startswith(base + "?") and "showcase=crossing" in link for link in links)
                    and len(cities) == 12
                    and all(city.startswith(base + "?") and "map=" in city for city in cities),
                    "detail": json.dumps({"drives": links, "cities": cities}),
                }
            )
            page.get_by_role("button", name="Take a challenge").click(timeout=TIMEOUT_MS)
            card = page.locator(f'[data-challenge="{DEMO_CHALLENGE}"]')
            # (the card stays inside the project path: it once linked to the origin's root, a 404 on Pages)
            href = card.get_attribute("href", timeout=TIMEOUT_MS)
            assert href.startswith(base + "?") and "drive=manual" in href, href
            card.click()
            page.get_by_role("link", name="Start", exact=True).click()
            page.wait_for_function(
                f"window.__jev?.world.challenge?.id === '{DEMO_CHALLENGE}' && !!window.__testDriver",
                timeout=TIMEOUT_MS,
            )
            demo = page.evaluate("document.querySelector('meta[name=\"jev-demo\"]')?.content")
            drive = page.evaluate(DEMO_DRIVE, DEMO_CHALLENGE)
            print("demo drive:", json.dumps(drive), flush=True)
            record = drive["record"] or {}
            results.append(
                {
                    "name": f"A visitor drives {DEMO_CHALLENGE} by hand on the demo to the drive report",
                    "ok": demo == "rules-only"
                    and page.title().startswith(f"{drive['title']} · OpenStreetDrive")
                    and drive["finished"]
                    and drive["rendered"]
                    and drive["driver"] == "manual"
                    and drive["modified"] is False
                    and not drive["branched"]
                    and record.get("attempts") == 1,
                    "detail": json.dumps({"demo": demo, **drive}),
                }
            )

            comparison = open_comparison(page)
            comparison.locator("tbody tr").nth(3).wait_for(timeout=TIMEOUT_MS)
            comparison.get_by_text("Published rows use the guarded track.", exact=False).wait_for(timeout=TIMEOUT_MS)
            drivers = comparison.locator("tbody th").all_text_contents()
            rows = [row.locator("td").all_inner_texts() for row in comparison.locator("tbody tr").all()]
            verdicts = [cells[0] for cells in rows]
            print("same-drive comparison:", json.dumps(dict(zip(drivers, rows))), flush=True)
            leaderboard = comparison.get_by_role("link", name="Find this drive on the leaderboard")
            leaderboard_url = leaderboard.get_attribute("href")
            yours = "Pass" if drive["status"] == "arrived" and record.get("completed") else "Fail"
            results.append(
                {
                    "name": "The report sets the drive beside Rules, Jev and Claude Haiku on the same drive",
                    "ok": drivers == ["You", "Rules", "Jev", "Claude Haiku 5.5"]
                    and verdicts[0] == yours
                    and all(verdict in ("Pass", "Fail") for verdict in verdicts[1:])
                    and leaderboard_url.startswith(base + "results.html?"),
                    "detail": json.dumps({"drivers": drivers, "verdicts": verdicts, "leaderboard": leaderboard_url}),
                }
            )

            # The leaderboard's gallery: every model drive loads, plays and draws.
            page.goto(base + "results.html#replay-heading", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            page.get_by_text("committed runs,", exact=False).wait_for(timeout=TIMEOUT_MS)
            replay = page.locator("#published-replay")
            select = replay.get_by_role("combobox", name="Published drive")
            select.wait_for(timeout=TIMEOUT_MS)
            drives = select.locator("option").evaluate_all("options => options.map(o => [o.value, o.textContent])")
            played = []
            for value, title in drives:
                if select.input_value() != value:
                    select.select_option(value)
                verdict = replay.get_by_text(" · Open track · ", exact=False)
                verdict.wait_for(timeout=TIMEOUT_MS)
                canvas = replay.get_by_role("img", name="Overhead street map of the recorded drive")
                slider = replay.get_by_role("slider", name="Replay time")
                before = canvas.evaluate("canvas => canvas.toDataURL()")
                replay.get_by_role("button", name="Play replay", exact=True).click()
                page.wait_for_function(
                    "Number(document.querySelector('#published-replay [aria-label=\"Replay time\"]').value) > 1",
                    timeout=TIMEOUT_MS,
                )
                replay.get_by_role("button", name="Pause replay", exact=True).click()
                played.append(
                    {
                        "id": value,
                        "title": title,
                        "verdict": verdict.inner_text().split(" · ")[2],
                        "time": float(slider.input_value()),
                        "duration": float(slider.get_attribute("max")),
                        "drawn": canvas.evaluate("canvas => canvas.toDataURL()") != before,
                    }
                )
            print("gallery:", json.dumps(played), flush=True)
            models = {drive["title"].split(" · ")[0] for drive in played}
            outcomes = {drive["verdict"] for drive in played}
            # (a challenge both models drove, with different verdicts: the same streets, told apart)
            by_challenge = {}
            for drive in played:
                model, challenge = drive["title"].split(" · ")[:2]
                by_challenge.setdefault(challenge, {})[model] = drive["verdict"]
            apart = sorted(
                challenge for challenge, verdicts in by_challenge.items() if len(set(verdicts.values())) == 2
            )
            results.append(
                {
                    "name": "The gallery plays at least seven contrasting model drives",
                    "ok": len(played) >= 7
                    and all(drive["time"] > 1 and drive["drawn"] for drive in played)
                    and all(sum(drive["title"].startswith(model) for drive in played) >= 3 for model in models)
                    and {"Jev", "Claude Haiku"} <= models
                    and {"Pass", "Fail"} <= outcomes
                    and len(apart) >= 2,
                    "detail": json.dumps({"apart": apart, "played": played}),
                }
            )
            # The demo has its own map loader. Check the bookmark against the bundled
            # lanes and crossings and keep tracking any requests outside the site.
            page.goto(links[1], wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            page.wait_for_function("!!window.__jev?.advance && window.__testFrameRendered", timeout=TIMEOUT_MS)
            drive = page.evaluate("""() => {
              const { world, autopilot } = window.__jev;
              return { weather: world.weather, driver: autopilot.brainName,
                active: autopilot.enabled, route: !!world.route, open: !!document.querySelector("dialog[open]") };
            }""")
            results.append(
                {
                    "name": "Rules drives the West 8th crossing in rain on the public demo",
                    "ok": drive == dict(weather="rain", driver="rules", active=True, route=True, open=False),
                    "detail": json.dumps(drive),
                }
            )
            shared = page.evaluate("""async () => {
              const { readHistory } = await import("./js/sim/drive-score.js");
              const { driveLink } = await import("./js/lab/share.js");
              await window.__jev.finishDrive("finished");
              const { title, config } = readHistory()[0];
              return { title, config, link: driveLink(config) };
            }""")
            results.append(
                {
                    "name": "Copy setup link keeps the crossing, its seed and its weather",
                    "ok": shared["title"] == "West 8th Avenue"
                    and shared["config"].get("seed") == 116
                    and shared["config"].get("traffic") == 0
                    and shared["config"].get("time") == "22:30"
                    and shared["link"].startswith(base + "?")
                    and "showcase=crossing" in shared["link"]
                    and "weather=rain" in shared["link"],
                    "detail": json.dumps(shared),
                }
            )
            # The address to open on a phone: the check loads apart from the joined script, from this site alone.
            page.goto(base + "?check=1", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            check = page.get_by_role("dialog", name="Check this device")
            check.get_by_role("button", name="Start", exact=True).wait_for(timeout=TIMEOUT_MS)
            text = check.inner_text()
            results.append(
                {
                    "name": "The device check opens on the public demo",
                    "ok": "Low graphics, 1 minute\nHigh graphics, 1 minute\nHigh graphics, 10 minutes" in text
                    and "about 13 minutes" in text,
                    "detail": text,
                }
            )
            results.append(
                {
                    "name": "No page error, WebGL error, failed request or request outside the demo",
                    "ok": not errors and not outside and not failed,
                    "detail": json.dumps({"errors": errors, "outside": outside, "failed": failed}),
                }
            )
            page.close()
            # (the viewer check's page loads its clips from the demo and nothing else)
            results += check_viewer_check(browser, base + "viewer-check.html", full=False)
        finally:
            server.shutdown()
            server.server_close()
    return report("public demo (Phase 8 exit)", results)


# Every group in the default run gets its own CI job.
GROUPS = [
    "simulation",
    "renderer",
    "driving",
    "controls",
    "photos",
    "finishes",
    "recovery",
]
MATRIX_QUALITIES = ("low", "high", "ultra")
MATRIX_WEATHERS = ("dry", "rain", "fog", "snow")
# The renderer tests on the live page, then whatever WebGL left in its error queue.
RENDER_MATRIX_JS = """async () => {
  const app = window.__jev, gl = app.view.renderer.getContext();
  const queued = [];
  const drain = () => {
    for (let i = 0; i < 10; i++) { const e = gl.getError(); if (e === gl.NO_ERROR) break; queued.push(e); }
  };
  app.advance(0.02);
  drain();
  const m = await import('/tests/render-tests.js');
  const results = m.runRenderTests();
  drain();
  const debug = gl.getExtension('WEBGL_debug_renderer_info');
  // (what the case costs: a frame's draw calls and triangles, and the GPU memory the scene holds)
  const profile = await import('/tests/render-profile.js');
  const frame = profile.profileRendering(app, { frames: 2, warmup: 1 });
  const memory = await profile.profileMemory(app);
  const cost = { draw_calls: frame.draw_calls, triangles: frame.triangles,
    gpu_memory_mb: memory?.total_bytes == null ? null : Math.round(memory.total_bytes / 1048576) };
  drain();
  return { results, queued, cost, quality: app.view.quality, weather: app.world.weather, multiDraw: !!app.view.multiDraw,
    lost: gl.isContextLost(), renderer: debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER) };
}"""


def allow_one_driving_frame(page):
    # Keep input and HUD animation running after the first real draw so SwiftShader cannot
    # queue more frames while Playwright exercises the controls.
    page.add_init_script("""requestAnimationFrame(function awaitView() {
      const app = window.__jev;
      if (!app?.advance) { requestAnimationFrame(awaitView); return; }
      const render = app.view.render.bind(app.view);
      app.view.render = (...args) => {
        render(...args);
        window.__testFrameRendered = true;
        app.view.render = () => {};
      };
    });""")


def matrix_cases(only=None):
    """The (quality, weather) cases to run: all twelve, or those named as QUALITY:WEATHER."""
    every = [(q, w) for q in MATRIX_QUALITIES for w in MATRIX_WEATHERS]
    if not only:
        return every
    wanted = [tuple(case.split(":", 1)) for case in only]
    unknown = [":".join(case) for case in wanted if case not in every]
    if unknown:
        raise SystemExit(f"unknown matrix case(s): {', '.join(unknown)}")
    return [case for case in every if case in wanted]


@contextmanager
def record_matrix_case(cases, quality, weather, *, observations=None):
    try:
        yield
    except (AssertionError, PlaywrightError):
        detail = traceback.format_exc(limit=-3).rstrip()
        print(f"FAIL {quality}:{weather}\n{detail}", flush=True)
        cases.append({**(observations or {}), "quality": quality, "weather": weather, "ok": False, "error": detail})


def check_render_matrix(browser, url, record=None, only=None):
    """The renderer assertions in every quality and weather, each in a fresh page, with no WebGL error."""
    cases = []
    for quality, weather in matrix_cases(only):
        with record_matrix_case(cases, quality, weather):
            messages, page_errors = [], []
            page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
            try:
                page.on("pageerror", lambda error, page_errors=page_errors: page_errors.append(str(error)))
                page.on(
                    "console",
                    lambda message, messages=messages: (
                        messages.append(message.text) if is_webgl_message(message.text) else None
                    ),
                )
                # Step the app explicitly so SwiftShader does not queue frames between assertions.
                page.add_init_script("window.requestAnimationFrame = () => 0;")
                page.goto(
                    f"{url.rstrip('/')}/?drive=manual&quality={quality}&weather={weather}",
                    wait_until="domcontentloaded",
                    timeout=TIMEOUT_MS,
                )
                page.wait_for_function("!!window.__jev?.advance", polling=250, timeout=TIMEOUT_MS)
                run = page.evaluate(RENDER_MATRIX_JS)
            finally:
                page.close()
            label = f"renderer tests, {quality}, {weather}"
            passed = report(label, run["results"])
            right_case = run["quality"] == quality and run["weather"] == weather
            clean = not messages and not page_errors and not run["queued"] and not run["lost"]
            if not right_case:
                print(f"FAIL {label}: the page ran {run['quality']}, {run['weather']}", flush=True)
            if not clean:
                print(f"FAIL {label}: WebGL {messages[:5]} queued {run['queued']} page {page_errors[:5]}", flush=True)
            cases.append(
                {
                    "quality": quality,
                    "weather": weather,
                    "ok": passed and right_case and clean,
                    "assertions": len(run["results"]),
                    "failed": [r.get("name") for r in run["results"] if not r.get("ok")],
                    "webgl_messages": messages[:20],
                    "gl_errors": run["queued"],
                    "page_errors": page_errors[:20],
                    "multi_draw": run["multiDraw"],
                    **run["cost"],
                    "renderer": run["renderer"],
                }
            )
    return report_matrix("render", cases, record)


def report_matrix(name, cases, record):
    ok = bool(cases) and all(case["ok"] for case in cases)
    print(f"{name} matrix: {sum(case['ok'] for case in cases)}/{len(cases)} cases passed", flush=True)
    if record:
        with open(record, "w", encoding="utf-8") as out:
            json.dump({"cases": cases, "ok": ok}, out, indent=1)
            out.write("\n")
    return ok


# Practice finish fixtures by the challenge they drive; the parking ones end in Squeeze in.
PRACTICE_KINDS = ["early", "arrived", "rules", "modified", "branched", "resume"]
PARKING_KINDS = ["parked", "wide-kerb", "outside-space", "simulation-error"]


def check_driving_ui(page, report_check=report):
    """Exercise the wired controls without queueing extra software WebGL frames."""
    ok = report_check(
        "driving app controls",
        page.evaluate("""async () => {
          const app = window.__jev, $ = id => document.getElementById(id);
          const results = [];
          const check = (name, ok) => results.push({name, ok: !!ok});
          const key = (node, k, extra = {}) => node.dispatchEvent(new KeyboardEvent('keydown',
            { key: k, bubbles: true, cancelable: true, ...extra }));
          const change = node => node.dispatchEvent(new Event('change', {bubbles: true}));
          const settings = $('settings-toggle');
          app.view.render = () => {};
          app.world.paused = true;
          app.advance(0); // (the loading page has gone: until then nothing behind it takes the focus)
          check('The road canvas becomes focusable only after startup', $('loading').hidden && !$('view').inert);
          const cluster = $('speed-warning').closest('.cluster');
          cluster.classList.add('speeding'); $('speed-warning').hidden = false;
          check('Compact instruments keep the overspeed warning visible', $('speed-warning').getBoundingClientRect().height > 0);
          cluster.classList.remove('speeding'); $('speed-warning').hidden = true;
          settings.click();
          $('world-seed').focus();
          key($('world-seed'), 'Escape');
          check('Escape closes Settings even within a field', $('settings').hidden && document.activeElement === settings);
          settings.click();
          const volume = $('drive-volume');
          volume.value = '27'; volume.dispatchEvent(new Event('input'));
          check('Volume changes update the audio gain setting and accessible percentage', app.audio.volume === 0.27
            && volume.getAttribute('aria-valuetext') === '27 percent');
          check('Volume is saved as a numeric percentage', localStorage.getItem('jev-fsd-ui-volume') === '27');
          const deadzone = $('gamepad-deadzone');
          deadzone.value = '50'; deadzone.dispatchEvent(new Event('input'));
          check('The dead zone slider reaches 50 percent and announces the applied value',
            deadzone.value === '50' && deadzone.getAttribute('aria-valuetext') === '50 percent');
          const wipers = $('wipers');
          wipers.checked = false; change(wipers);
          check('Cabin wiper preference can remain off after reload', localStorage.getItem('jev-fsd-ui-wipers') === 'false');
          const motion = $('camera-motion');
          check('A fresh profile follows the system camera motion setting', !motion.checked && !app.view.cameraMotion);
          motion.checked = true; change(motion);
          check('An explicit camera motion choice can override the system setting', app.view.cameraMotion
            && localStorage.getItem('jev-fsd-ui-camera-motion') === '"on"');
          const shortcuts = $('letter-shortcuts');
          shortcuts.checked = false; change(shortcuts);
          $('view').focus(); key($('view'), 'c');
          check('Disabling letter shortcuts suppresses the camera shortcut', app.view.mode === 'chase');
          key($('view'), 'ArrowUp');
          check('Arrow driving stays available with single-character shortcuts disabled', app.input.throttle === 1);
          app.input.clear();
          shortcuts.checked = true; change(shortcuts);
          key($('view'), 'c', {isComposing: true});
          check('An input-method composition cannot change the camera', app.view.mode === 'chase');
          key($('view'), 'c', {repeat: true});
          check('Holding a shortcut does not cycle cameras repeatedly', app.view.mode === 'chase');

          const touchSetting = $('touch-setting');
          touchSetting.closest('details').open = true;
          touchSetting.value = 'show'; change(touchSetting);
          check('Touch controls can be enabled without a touch screen', !app.touch.el.hidden && document.body.classList.contains('touch-driving'));
          $('left-handed-touch').checked = true; change($('left-handed-touch'));
          check('Swapping controls puts the accelerator side before the steering pad', app.touch.pedalEls.throttle.getBoundingClientRect().x
            < app.touch.wheel.getBoundingClientRect().x);
          const touchAction = name => app.touch.buttons.find(button => button.dataset.action === name);
          check('Touch-only actions expose the matching keyboard shortcuts',
            touchAction('horn').getAttribute('aria-keyshortcuts') === 'H'
            && touchAction('reset').getAttribute('aria-keyshortcuts') === 'R'
            && touchAction('camera').getAttribute('aria-keyshortcuts') === 'C');
          shortcuts.checked = false; change(shortcuts);
          check('Unavailable shortcuts are removed from main and touch controls',
            !$('camera-view').hasAttribute('aria-keyshortcuts') && !touchAction('horn').hasAttribute('aria-keyshortcuts'));
          shortcuts.checked = true; change(shortcuts);
          check('Re-enabling character keys restores touch shortcut hints',
            touchAction('signalLeft').getAttribute('aria-keyshortcuts') === 'Q'
            && touchAction('signalRight').getAttribute('aria-keyshortcuts') === 'E');
          app.advance(0.02);
          check('Pause stands on the trip card, and reflects the live paused state',
            !touchAction('pause') && $('pause-world').getAttribute('aria-pressed') === 'true');
          const quick = [touchAction('signalLeft'), touchAction('signalRight'), touchAction('autopilot'), app.touch.more];
          check('The buttons a driver needs show, and More holds the rest',
            quick.every(button => button.getClientRects().length) && !touchAction('horn').getClientRects().length);
          app.touch.more.click();
          check('More opens its buttons and says so', app.touch.more.getAttribute('aria-expanded') === 'true'
            && ['horn', 'camera', 'reset'].every(name => touchAction(name).getClientRects().length));
          touchAction('signalLeft').click(); app.advance(0.02);
          check('The left indicator reports its current state before manual driving resumes',
            touchAction('signalLeft').getAttribute('aria-pressed') === 'true');
          touchAction('signalRight').click(); app.advance(0.02);
          check('Switching to the right indicator updates both touch controls',
            touchAction('signalLeft').getAttribute('aria-pressed') === 'false'
            && touchAction('signalRight').getAttribute('aria-pressed') === 'true');
          touchAction('signalRight').click(); app.advance(0.02);
          touchAction('horn').focus();
          touchSetting.value = 'hide'; change(touchSetting);
          check('Hiding the touch controls restores focus to the setting', touchSetting.choices.el.contains(document.activeElement));
          check('Touch controls can be hidden without changing the driving mode', app.touch.el.hidden && !document.body.classList.contains('touch-driving'));
          check('The touch setting persists independently of the world URL', localStorage.getItem('jev-fsd-ui-touch') === '"hide"');

          const edit = $('settings-inspect');
          app.hud.selectSettingsTab('agents');
          edit.focus(); edit.click();
          check('Opening the inspector puts focus on its selected tab', document.activeElement.id === 'inspector-state');
          key(document.activeElement, 'End');
          check('The inspector panel is named by its active tab', $('panel-body').getAttribute('aria-labelledby') === 'inspector-meta');
          check('The inspector has a focusable scrolling content region', $('panel-body').tabIndex === 0);
          $('copy-json').click();
          check('Copy JSON explains why an empty inspector cannot copy', $('badge').textContent.includes('No decision'));
          $('copy-curl').click();
          check('Copy request explains why the model request is missing', $('badge').textContent.includes('No model request'));
          key(document.activeElement, 'Home');
          $('pin-decision').click();
          const sample = { meta: {}, candidates: [], questions: { vector: 'fixture' }, state: { sample: 42 } };
          app.autopilot.onDecision(sample);
          $('inspector-questions').click(); $('inspector-state').click();
          check('Pinning before the first decision freezes the empty inspector', $('panel-body').textContent.includes('No decision'));
          $('pin-decision').click();
          $('inspector-questions').click(); $('inspector-state').click();
          const baseFetch = window.fetch;
          let resolveSave, saves = 0;
          window.fetch = (url, options) => String(url).endsWith('/api/snapshot/save')
            ? new Promise(resolve => { saves++; resolveSave = resolve; })
            : baseFetch(url, options);
          try {
            $('save-snapshot').click();
            $('panel-inline').requestSubmit();
            $('panel-inline').requestSubmit();
            $('edit-style').click();
            check('An in-flight snapshot blocks additional submissions and edits',
              saves === 1 && $('panel-inline-submit').disabled && $('panel-inline-submit').textContent === 'Save');
            resolveSave({ok: true, json: async () => ({saved: 'fixture'})});
            await new Promise(resolve => setTimeout(resolve, 0));
          } finally { window.fetch = baseFetch; }
          $('edit-style').focus(); $('edit-style').click();
          key($('panel-inline-input'), 'Escape');
          check('Canceling an inspector edit returns focus to its trigger', document.activeElement.id === 'edit-style');
          app.autopilot.style = 'old style';
          $('edit-style').click();
          check('The style edit opens with its saved value', !$('panel-inline').hidden && $('panel-inline-input').value === 'old style');
          $('panel-inline-input').value = '';
          $('panel-inline').requestSubmit();
          check('An empty custom style clears the previous override', app.autopilot.style === '');
          $('panel-close').click();
          check('The inspector returns focus to the control that opened it', document.activeElement === edit);
          settings.click();

          const menu = ['llm-menu-toggle', 'decision-menu-toggle'].map($).find(b => !b.hidden);
          menu.focus(); key(menu, 'ArrowUp');
          const popup = $(menu.getAttribute('aria-controls'));
          check('Arrow Up opens the model menu at its last enabled item', popup.contains(document.activeElement)
            && document.activeElement === popup.querySelector('button:last-child'));
          key(document.activeElement, 'Home');
          check('Home moves to the first enabled model action', document.activeElement === popup.querySelector('button:not([disabled])'));
          $('view').focus();
          check('Leaving a model menu closes it and clears expanded state', popup.hidden && menu.getAttribute('aria-expanded') === 'false');

          const photo = $('photo-mode');
          photo.focus(); photo.click();
          check('Photo mode freezes an already paused drive', app.world.paused && app.photo.active);
          const clock = app.photo.timeInput;
          clock.value = '23.75'; clock.dispatchEvent(new Event('input'));
          check('Photo lighting announces a clock time for keyboard users', clock.getAttribute('aria-valuetext') === '23:45');
          const photoKey = (target, k) => {
            const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
            target.dispatchEvent(ev);
            return ev.defaultPrevented;
          };
          check('Photo mode lets Tab and Enter reach its controls',
            !photoKey(app.photo.captureButton, 'Tab') && !photoKey(app.photo.captureButton, 'Enter'));
          check('Photo mode still holds back driving shortcuts', photoKey(document.body, 'r'));
          const canvas = $('view'), capture = canvas.toBlob, render = app.view.render;
          let complete, captures = 0;
          app.photo.encoder.stop();  // (the canvas's own encoder is the one stood in for here)
          canvas.toBlob = cb => { captures++; complete = cb; };
          app.view.render = () => {};
          app.photo.capture(); app.photo.capture();
          check('Repeated capture requests wait for the current photo', app.photo.captureButton.disabled && captures === 1);
          complete(null);
          check('A failed photo capture reports the failure and can be retried', !app.photo.captureButton.disabled
            && app.photo.status.textContent.includes('could not save'));
          canvas.toBlob = () => { throw new DOMException('Capture denied', 'SecurityError'); };
          app.photo.capture();
          check('A synchronous capture error leaves the save control usable', !app.photo.captureButton.disabled);
          canvas.toBlob = capture; app.view.render = render;
          app.photo.exit();
          check('Leaving Photo mode restores the invoking button', document.activeElement === photo);
          check('Leaving Photo mode preserves an existing pause', app.world.paused);
          check('Closing Photo mode restores the previous camera', app.view.mode === 'chase');

          const routeFetch = window.fetch;
          const requests = [];
          window.fetch = (url, options) => String(url).endsWith('/api/route')
            ? new Promise((resolve, reject) => {
                const {signal} = options;
                requests.push({resolve, signal});
                signal?.addEventListener('abort', () => reject(signal.reason), {once: true});
              })
            : routeFetch(url, options);
          try {
            const map = $('minimap');
            map.focus(); key(map, 'ArrowRight'); key(map, 'Enter');
            check('Keyboard map selection calls the normal routing endpoint', requests.length === 1 && !app.input.anyDriving);
            check('The minimap announces a pending route request', map.getAttribute('aria-busy') === 'true'
              && $('route-status').textContent.includes('Finding route'));
            key(map, 'ArrowRight'); key(map, 'Enter');
            check('Selecting a newer destination cancels the old request', requests.length === 2 && requests[0].signal.aborted);
            requests[1].resolve({ok: true, json: async () => ({routes: []})});
            await new Promise(resolve => setTimeout(resolve, 0));
            check('An unreachable destination has a persistent recovery message', !$('route-status').hidden
              && $('route-status').textContent.includes('Choose another street') && map.getAttribute('aria-busy') === 'false');
            const suggested = app.explorer.onDrive({ destination: [0, 0], route: null, title: 'Broken route' });
            requests[2]?.resolve({ok: false, status: 503, json: async () => ({error: 'Route unavailable'})});
            await suggested;
            check('Suggested routing errors appear in a visible HUD message', $('badge').textContent.includes('Could not start the suggested drive'));
          } finally { window.fetch = routeFetch; }
          return results;
        }"""),
    )
    menu = page.locator("#llm-menu-toggle")
    menu.click()
    expanded = menu.get_attribute("aria-expanded") == "true"
    menu.click()
    ok &= report_check(
        "model menu pointer",
        [
            {
                "name": "Clicking the same model menu button again closes it",
                "ok": expanded and menu.get_attribute("aria-expanded") == "false",
            }
        ],
    )
    return ok


def check_startup_recovery(page, url):
    page.set_viewport_size({"width": 320, "height": 568})
    page.goto(url.rstrip("/") + "/?challenge=missing-challenge", wait_until="domcontentloaded")
    retry = page.locator("#retry-start")
    retry.wait_for()
    return report(
        "startup recovery",
        page.evaluate("""() => {
          const retry = document.querySelector('#retry-start'), free = document.querySelector('#start-free-drive');
          const loading = document.querySelector('#loading');
          return [
            {name: 'The startup help fits a narrow phone', ok: loading.scrollWidth <= loading.clientWidth
              && loading.querySelector('h1').textContent === 'OpenStreetDrive'
              && free.getBoundingClientRect().bottom <= innerHeight},
            {name: 'Startup failures focus the retry action while the road canvas stays inert', ok: document.activeElement === retry
              && document.querySelector('#view').inert},
            {name: 'A broken deep link offers a URL without the failing parameters', ok: !free.hidden && new URL(free.href).search === '?drive=manual'},
            {name: 'Startup errors stop the loading animation and are announced', ok: document.querySelector('.loading-mark').hidden
              && document.querySelector('#loading-text').getAttribute('role') === 'alert'},
            {name: 'An unknown challenge points to the drive lab, and the report can be copied', ok: !document.querySelector('#loading-hint').hidden
              && document.querySelector('#loading-hint-link').textContent === 'Open Drive Lab' && !document.querySelector('#copy-startup-details').hidden
              && document.querySelector('#loading-meter').hidden}
          ];
        }"""),
    )


def check_startup_preferences(page, url):
    base = url.rstrip("/")
    page.add_init_script("""
      localStorage.setItem('jev-fsd-quality', 'low');
      localStorage.removeItem('jev-fsd-replay');
    """)
    page.goto(base + "/?drive=manual&quality=unknown&time=11:12", wait_until="domcontentloaded")
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    ok = report(
        "startup preferences",
        page.evaluate("""async () => {
      const app = window.__jev, $ = (id) => document.getElementById(id);
      const initial = app.view.quality === 'low' && $('time').selectedOptions[0]?.textContent === '11:12';
      app.view.render = () => {};
      history.replaceState({ retained: true }, '', location.href);
      app.setTime('11:16');
      const time = history.state.retained && $('time').selectedOptions[0]?.textContent === '11:16';
      const weather = $('weather');
      weather.value = 'rain'; weather.dispatchEvent(new Event('change'));
      $('quality').dispatchEvent(new Event('change'));
      const quality = !new URL(location.href).searchParams.has('quality') && localStorage.getItem('jev-fsd-quality') === 'low';
      const { checkQualityFallback } = await import('/tests/ui-tests.js');
      const qualityFallback = checkQualityFallback(app);
      const before = app.world.tick;
      const originalFetch = window.fetch;
      let pendingRoute;
      window.fetch = (url, options) => String(url).endsWith('/api/route')
        ? new Promise((_resolve, reject) => {
            pendingRoute = options.signal;
            pendingRoute.addEventListener('abort', () => reject(pendingRoute.reason), { once: true });
          })
        : originalFetch(url, options);
      let routeCancelled;
      try {
        const lookup = app.setDestination([2, 3]);
        $('view').dispatchEvent(new Event('webglcontextlost', { cancelable: true }));
        await lookup;
        routeCancelled = pendingRoute?.aborted && $('minimap').getAttribute('aria-busy') === 'false';
      } finally {
        window.fetch = originalFetch;
      }
      app.advance(0.1);
      return [
        { name: 'An invalid quality override uses saved graphics and keeps the exact clock time', ok: initial },
        { name: 'Reflecting conditions in the URL preserves history state', ok: time && history.state.retained },
        { name: 'A graphics selection replaces the old URL override', ok: quality },
        qualityFallback,
        { name: 'Losing graphics pauses stepping and offers recovery', ok: app.world.paused
          && app.world.tick === before && !document.querySelector('.simulation-error').hidden },
        { name: 'Losing graphics cancels pending routes', ok: routeCancelled },
      ];
    }"""),
    )
    page.goto(base + "/?replay=1&bbox=kitsilano&quality=low&weather=rain", wait_until="domcontentloaded")
    page.locator("#retry-start").wait_for(timeout=TIMEOUT_MS)
    ok &= report(
        "watch link recovery",
        page.evaluate("""() => {
      const url = new URL(document.querySelector('#start-free-drive').href);
      return [
        { name: 'A missing Watch hand-off gives recovery instructions', ok: document.querySelector('#loading-text')
          .textContent.includes('no saved drive') && document.querySelector('#view').inert },
        { name: 'Free drive recovery retains display and weather parameters', ok: !url.searchParams.has('replay')
          && !url.searchParams.has('bbox') && url.searchParams.get('quality') === 'low'
          && url.searchParams.get('weather') === 'rain' && url.searchParams.get('drive') === 'manual' },
      ];
    }"""),
    )
    return ok


def wait_for_ui_frame(page):
    # Once the real draws are submitted, keep HUD paints and input live without adding more
    # software WebGL frames. A click needs two stable animation frames. Poll a WebGL fence
    # before clicking, since reading pixels to force completion makes Chromium report a GPU stall.
    ready = page.evaluate_handle("""() => {
      const view = window.__jev.view;
      view.render = () => {};
      const gl = view.renderer.getContext();
      const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!fence) throw new Error("Could not fence the WebGL frame");
      gl.flush();
      return () => {
        const status = gl.clientWaitSync(fence, 0, 0);
        if (status === gl.TIMEOUT_EXPIRED) return false;
        gl.deleteSync(fence);
        if (status === gl.WAIT_FAILED) throw new Error("WebGL frame did not complete");
        return true;
      };
    }""")
    try:
        page.wait_for_function("ready => ready()", arg=ready, polling=100, timeout=TIMEOUT_MS)
    finally:
        ready.dispose()


def check_select_arrow(page, report_check=report):
    """A dropdown keeps its arrow while the pointer is over it."""
    # (the 3D view stops drawing first: Playwright's hover waits for frames, and each street frame that
    # software WebGL has queued holds up every later step, past its time limit after the renderer tests)
    page.evaluate("""() => { window.__jev.view.render = () => {};
      document.querySelector('#settings-toggle').click();
      document.querySelector('#settings-tab-display').click(); }""")
    arrow = "el => getComputedStyle(el).backgroundImage"
    select = page.locator("#hud-theme")
    resting = select.evaluate(arrow)
    select.hover(timeout=TIMEOUT_MS)
    over = select.evaluate(arrow)
    page.evaluate("document.querySelector('#settings-close').click()")
    return report_check(
        "dropdowns",
        [
            {
                "name": "A dropdown keeps its arrow under the pointer",
                "ok": resting != "none" and over == resting,
                "detail": f"{resting[:60]} | {over[:60]}",
            }
        ],
    )


# The triangles Low, which phones start on, may send for one dry frame of a recorded street with its traffic: 5% over
# what they came to before the graphics overhaul (docs/render-performance.md, Large vehicles, and Low's budget).
LOW_STREETS = {"kitsilano": 770_000, "montreal": 1_320_000}


def check_low_streets(browser, url):
    results = []
    for name, budget in LOW_STREETS.items():
        page = browser.new_page(viewport={"width": 1152, "height": 720}, bypass_csp=True)
        try:
            page.add_init_script(MANUAL_FRAMES)
            query = f"map={name}&drive=manual&seed=1&quality=low&weather=dry&time=14:00"
            page.goto(f"{url.rstrip('/')}/?{query}", wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            page.wait_for_function("!!window.__jev?.advance", polling=100, timeout=TIMEOUT_MS)
            [(_, pose)] = poses_for(name, ["street"], [])
            shot = page.evaluate(SHOOT, [pose, "chase"])
        finally:
            page.close()
        triangles = shot["frame"]["triangles"]
        results.append(
            {
                "name": f"Low draws the recorded street of {name} within {budget:,} triangles",
                "ok": shot["multi_draw"] and 0 < triangles <= budget,
                "detail": f"{triangles:,} triangles, multi-draw {shot['multi_draw']}",
            }
        )
    return report("Low's budget", results)


def check_live_hud(page, report_check=report):
    ok = True
    ok &= report_check("HUD layout", page.evaluate(PILOT_ROW_FITS))
    ok &= report_check("HUD road share", page.evaluate(HUD_ROAD_SHARE))
    ok &= report_check("live garage", page.evaluate(LIVE_GARAGE))
    ok &= report_check("garage turntable", page.evaluate(GARAGE_TURNTABLE))
    wait_for_ui_frame(page)  # (both garage checks draw the street)
    ok &= check_select_arrow(page, report_check)
    check_snapshot_form(page)
    page.evaluate("() => document.querySelector('#panel-close')?.click()")
    ok &= report_check("second-thousand HUD", page.evaluate(K2_HUD_LIVE))
    ok &= check_hud_viewports(page, report_check)
    return ok


def check_driving_controls(page, report_check=report):
    ok = True
    ok &= check_driving_ui(page, report_check)
    ok &= report_check(
        "Photo Mode routing",
        page.evaluate("import('/tests/ui-tests.js').then(async m => [await m.checkPhotoRoutes(window.__jev)])"),
    )
    for skip_id, target_id in (("skip-drive-settings", "settings-toggle"), ("skip-drive-map", "minimap")):
        skip_link = page.locator(f"#{skip_id}")
        skip_link.focus()
        skip_link.press("Enter")
        ok &= report_check(
            "keyboard bypass",
            [
                {
                    "name": f"{skip_id} moves keyboard focus",
                    "ok": page.locator(f"#{target_id}:focus").count() == 1,
                }
            ],
        )
    ok &= report_check("UI fixtures", page.evaluate("import('/tests/ui-tests.js').then(m => m.runUiTests())"))
    page.set_viewport_size({"width": 320, "height": 360})
    page.emulate_media(contrast="more", forced_colors="active")
    ok &= report_check(
        "compact and high-contrast controls",
        page.evaluate("""() => {
          const app = window.__jev, setting = document.querySelector('#touch-setting');
          setting.value = 'show';
          setting.dispatchEvent(new Event('change'));
          const touch = app.touch;
          touch.openTray(true);
          const elementBounds = [touch.wheel, touch.more, ...touch.buttons.filter(button => button.dataset.action !== 'rewind'),
            ...Object.values(touch.pedalEls)].map(element => element.getBoundingClientRect());
          touch.openTray(false);
          const inside = elementBounds.every(rect => rect.width > 0 && rect.top >= 0
            && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight);
          const contrast = getComputedStyle(document.body).getPropertyValue('--muted').trim() === '#c9d1df';
          const cursor = getComputedStyle(document.querySelector('#minimap-cursor')).forcedColorAdjust;
          setting.value = 'hide';
          setting.dispatchEvent(new Event('change'));
          return [
            { name: 'The narrow touch layout fits a 320 by 360 viewport', ok: inside },
            { name: 'The HUD honours higher contrast', ok: contrast },
            { name: 'The minimap cursor retains its contrasting outline in forced colours', ok: cursor === 'none' },
          ];
        }"""),
    )
    page.emulate_media(contrast="no-preference", forced_colors="none")
    page.set_viewport_size({"width": 420, "height": 360})
    ok &= report_check(
        "short photo viewport",
        page.evaluate("""() => {
          const app = window.__jev;
          app.photo.enter();
          const panel = app.photo.panel, rect = panel.getBoundingClientRect(), lost = [];
          const inside = (r) => r.top >= 0 && r.left >= 0 && r.bottom <= innerHeight + 0.5 && r.right <= innerWidth + 0.5;
          const tabs = [...panel.querySelectorAll('[role="tab"]')];
          for (const tab of tabs) {
            tab.click();
            for (const el of panel.querySelectorAll('button, input, select')) {
              if (!el.getClientRects().length) continue;
              el.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
              if (!inside(r) || !(el.contains(hit) || el.closest('label')?.contains(hit)))
                lost.push(`${tab.textContent}: ${el.ariaLabel || el.textContent || el.className}`);
            }
          }
          tabs[0].click();
          const scrolls = getComputedStyle(panel).overflowY === 'auto';
          app.photo.exit();
          return [{ name: 'Every photo control can be reached on short screens',
            ok: tabs.length > 1 && inside(rect) && scrolls && !lost.length, detail: lost.join(', ') }];
        }"""),
    )
    return ok


def check_ui_matrix(browser, url, record=None, only=None):
    cases = []
    for quality, weather in matrix_cases(only):
        failures = []

        def record_checks(label, results):
            passed = report(label, results)
            failures.extend({"group": label, **result} for result in results if not result.get("ok"))
            if not results:
                failures.append({"group": label, "name": "No assertions ran"})
            return passed

        with record_matrix_case(cases, quality, weather, observations={"failed": failures}):
            label = f"driving UI, {quality}, {weather}"
            print(label, flush=True)
            path = f"{url.rstrip('/')}/?drive=manual&quality={quality}&weather={weather}"
            messages, page_errors, gl_errors, settings = [], [], [], []
            ok = True
            for width, check_ui in ((1440, check_live_hud), (860, check_driving_controls)):
                page = browser.new_page(viewport={"width": width, "height": 900}, bypass_csp=True)
                try:
                    page.on("pageerror", lambda error: page_errors.append(str(error)))
                    page.on(
                        "console",
                        lambda message: messages.append(message.text) if is_webgl_message(message.text) else None,
                    )
                    if width == 860:
                        page.emulate_media(reduced_motion="reduce")
                    allow_one_driving_frame(page)
                    page.goto(path, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
                    page.wait_for_function("window.__testFrameRendered === true", timeout=TIMEOUT_MS)
                    wait_for_ui_frame(page)
                    settings.append(page.evaluate("() => [window.__jev.view.quality, window.__jev.world.weather]"))
                    ok &= check_ui(page, report_check=record_checks)
                    errors = page.evaluate("""() => {
                      const gl = window.__jev.view.renderer.getContext();
                      return { error: gl.getError(), lost: gl.isContextLost() };
                    }""")
                    if errors["error"] or errors["lost"]:
                        gl_errors.append(errors)
                finally:
                    page.close()
            right_case = all(setting == [quality, weather] for setting in settings)
            clean = not messages and not page_errors and not gl_errors
            ok &= right_case and clean
            if not right_case:
                print(f"FAIL {label}: the pages ran {settings}", flush=True)
            if not clean:
                print(f"FAIL {label}: WebGL {messages[:5]} queued {gl_errors} page {page_errors[:5]}", flush=True)
            cases.append(
                {
                    "quality": quality,
                    "weather": weather,
                    "ok": ok,
                    "failed": failures,
                    "effective_settings": settings,
                    "webgl_messages": messages[:20],
                    "gl_errors": gl_errors,
                    "page_errors": page_errors[:20],
                }
            )
    return report_matrix("UI", cases, record)


def check(url, chromium=None, groups=GROUPS, record=None, only=None):
    groups = set(groups)
    if "pages" in groups:
        groups.update(("simulation", "renderer"))
    if "ui" in groups:
        groups.update(("driving", "controls", "photos"))
    practice = "finishes" in groups or "practice" in groups
    parking = "finishes" in groups or "parking" in groups
    ok = True
    with sync_playwright() as p:
        browser = p.chromium.launch(
            headless=True,
            executable_path=chromium,
            args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
        )
        errors = []

        def open_page(path, render=True):
            # The app's CSP forbids eval, which Playwright's wait/evaluate helpers rely on.
            page = browser.new_page(viewport={"width": 1440, "height": 900}, bypass_csp=True)
            page.on("pageerror", lambda error: errors.append(str(error)))
            if path is not None:
                if not render:
                    # Keep the first automatic draw from running before the page is ready for
                    # Playwright. Finish and report fixtures advance the simulation by hand.
                    page.add_init_script(MANUAL_FRAMES)
                page.goto(url.rstrip("/") + path, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
                page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
                if not render:
                    # advance() also draws once per step.
                    page.evaluate("() => { window.__jev.view.render = () => {}; }")
            return page

        if "render-matrix" in groups:
            ok &= check_render_matrix(browser, url, record, only)
        if "demo" in groups:
            ok &= check_public_demo(browser)
        if "ui-matrix" in groups:
            ok &= check_ui_matrix(browser, url, record, only)

        if "simulation" in groups:
            page = open_page(None)
            check_explorer_route_plans(page, url)
            page.close()
            ok &= report("viewer check", check_viewer_check(browser, url.rstrip("/") + "/viewer-check"))
            page = open_page(None)
            ok &= check_published_replay(page, url.rstrip("/") + "/results")
            page.goto(url.rstrip("/") + "/tests")
            page.wait_for_function("Array.isArray(window.__results)", timeout=TIMEOUT_MS)
            ok &= report("browser tests", page.evaluate("window.__results"))
            page.close()

        if "renderer" in groups:
            page = open_page(None)
            page.goto(url.rstrip("/") + "/")
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            # One frame, as the render matrix gives each case: advance(1) drew 30 software-WebGL frames
            # that the renderer assertions then waited out (about 7 of the group's 15 minutes in CI).
            page.evaluate("window.__jev.advance(0.02)")
            results = page.evaluate("import('/tests/render-tests.js').then(m => m.runRenderTests())")
            ok &= report("renderer tests", results)
            wait_for_ui_frame(page)
            ok &= check_live_hud(page)
            error, lost = page.evaluate("""() => {
              const gl = window.__jev.view.renderer.getContext();
              return [gl.getError(), gl.isContextLost()];
            }""")
            assert not error and not lost, f"WebGL error {error}, context lost: {lost}"
            page.close()  # Release its software-WebGL workload before the recorded streets.
            ok &= check_low_streets(browser, url)

        # Each check closes its own page. A failed fixture must not hide the remaining failures.
        for group, label, fixture in [
            ("driving", "Drive Lab before the street", check_menu_first),
            ("driving", "The loading page", check_loading_page),
            ("driving", "A page that never starts", check_stuck_page),
            ("driving", "Drive Lab and keyboard navigation", check_drive_picker),
            ("driving", "Drive timing and export", check_drive_timing),
            ("driving", "device check", check_device_check),
            ("controls", "school bus visibility", check_bus_view),
            ("controls", "crossing replay", check_drive_replay),
            ("controls", "the HUD's views and panels", check_hud_views),
            ("photos", "photo export", check_photos),
            ("photos", "Replay Studio clip export", check_clip_export),
            ("photos", "Replay Studio editing and playback", check_replay_studio),
        ]:
            if group not in groups:
                continue
            try:
                fixture(browser, url)
            except (AssertionError, PlaywrightError):
                result = {"name": label, "ok": False, "detail": traceback.format_exc()}
            else:
                result = {"name": label, "ok": True}
            ok &= report(label, [result])
        if "controls" in groups:
            page = open_page(None)
            page.emulate_media(reduced_motion="reduce")
            page.set_viewport_size({"width": 860, "height": 900})
            page.goto(url.rstrip("/") + "/?drive=manual&quality=low", wait_until="domcontentloaded")
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            ok &= check_driving_controls(page)
            page.close()
            page = open_page(None)
            ok &= check_startup_recovery(page, url)
            page.close()
            page = open_page(None)
            ok &= check_startup_preferences(page, url)
            page.close()

        kinds = (PRACTICE_KINDS if practice else []) + (PARKING_KINDS if parking else [])
        for kind in kinds:
            driver = "rules" if kind == "rules" else "manual"
            challenge = "parallel-park" if kind in PARKING_KINDS else "pothole-season"
            page = open_page(f"/?challenge={challenge}&drive={driver}&quality=low", render=False)
            page.evaluate("window.__jev.world.paused = true")
            ok &= report("practice integration", page.evaluate(PRACTICE_FINISH, kind))
            comparison = page.locator(".drive-comparison")
            if kind in ("arrived", "early", "parked"):
                open_comparison(page)
                comparison.locator("tbody tr").nth(3).wait_for(timeout=TIMEOUT_MS)
                assert comparison.locator("tbody th").all_text_contents() == ["You", "Rules", "Jev", "Claude Haiku 5.5"]
                assert comparison.locator("tbody td").nth(0).inner_text() == ("Fail" if kind == "early" else "Pass")
                if kind == "early":
                    score = comparison.locator("tbody tr").first.locator("td").nth(2).inner_text()
                    assert float(score) > 0, score
                    published_scores = comparison.locator("tbody tr:not(:first-child) td:nth-of-type(3)")
                    published = published_scores.locator(".comparison-score").all_text_contents()
                    # (suite v5's Rules, Jev and Claude Haiku runs all carry the driven-corridor measurements)
                    assert len(published) == 3 and all(0 <= float(value) <= 100 for value in published), published
                    assert published_scores.locator(".comparison-delta").count() == 3
            elif kind in ("rules", "branched", "modified"):
                assert comparison.count() == 0
            page.close()

        if practice:
            page = open_page("/?challenge=road-test-kitsilano&drive=manual&quality=low", render=False)
            check_library_progress(page)
            page.close()

            page = open_page("/?challenge=flagger&drive=manual&quality=low", render=False)
            check_incident_comparison(page)
            page.close()

            page = open_page("/?challenge=bus-lanes&drive=manual&quality=low&weekday=6", render=False)
            assert page.evaluate("window.__jev.world.clock.weekday") == 0
            assert page.evaluate("""() => {
              const app = window.__jev, before = app.world.t;
              app.drive.metrics.record = () => { throw new Error('Injected benchmark sampling failure'); };
              app.world.paused = false;
              app.advance(0.2);
              return app.world.t > before && app.drive.metrics === null && app.simulationError === null;
            }""")
            page.evaluate("window.__jev.finishDrive('finished')")
            assert open_comparison(page).locator("tbody tr").first.locator("td").nth(2).inner_text() == "Unmeasured"
            page.close()

            page = open_page("/?challenge=road-test-kitsilano&drive=manual&quality=low", render=False)
            page.evaluate("window.__jev.finishDrive('finished')")
            comparison = open_comparison(page)
            comparison.locator("tbody tr").nth(3).wait_for(timeout=TIMEOUT_MS)
            assert comparison.get_by_role("columnheader", name="Benchmark verdict").is_visible()
            assert "The examiner’s sheet determines road-test completion." in comparison.inner_text()
            assert comparison.locator("tbody td").first.inner_text() == "Fail"
            assert comparison.locator("tbody tr:not(:first-child) td:nth-of-type(3)").all_text_contents() == [
                "Unavailable",
                "Unavailable",
                "Unavailable",
            ]

            for endpoint in ("**/api/results", "**/demo-data/results.json"):
                page.route(endpoint, lambda route: route.fulfill(status=503))
            # Reload to clear the in-page results cache while keeping the saved road test.
            page.reload(wait_until="domcontentloaded", timeout=TIMEOUT_MS)
            page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
            page.evaluate("() => { window.__jev.view.render = () => {}; }")
            page.evaluate("""async () => {
              const { readHistory } = await import('/js/sim/drive-score.js');
              window.__jev.driveReport.show(readHistory()[0]);
            }""")
            page.locator(".report-versus > summary").get_by_text("Their results could not be loaded.").wait_for(
                timeout=TIMEOUT_MS
            )
            open_comparison(page)
            comparison.get_by_text("Published comparisons could not be loaded.", exact=True).wait_for(
                timeout=TIMEOUT_MS
            )
            assert comparison.get_by_text(
                "The examiner’s sheet determines road-test completion.", exact=True
            ).is_visible()
            assert comparison.locator("tbody th").all_text_contents() == ["You"]
            page.close()

        if "recovery" in groups or "parking" in groups:
            page = open_page("/?challenge=pothole-season&drive=manual&quality=low")
            ok &= report("debrief replay integration", page.evaluate(DEBRIEF_REPLAY))
            page.close()

            page = open_page("/?challenge=door-zone&drive=rules&quality=low")
            page.evaluate("""() => {
              const app = window.__jev, render = app.view.render.bind(app.view);
              window.__containedRenders = 0;
              app.view.render = (...args) => { window.__containedRenders++; return render(...args); };
              app.world.parked.step = () => { throw new Error('Injected simulation step failure'); };
              app.world.paused = false;
            }""")
            # Let the actual animation loop encounter the throw, and prove it keeps rendering afterwards.
            page.wait_for_selector("#simulation-error", timeout=TIMEOUT_MS)
            page.wait_for_function("window.__containedRenders >= 3", timeout=TIMEOUT_MS)
            ok &= report(
                "simulation error containment",
                page.evaluate("""() => {
              const app = window.__jev, tick = app.world.tick;
              document.querySelector('#pause-world').click();
              document.querySelector('#autopilot').click();
              app.advance(0.1);
              document.querySelector('#settings-toggle').click();
              return [{ name: 'A thrown step pauses the drive, explains the error and leaves controls usable',
                ok: app.world.paused && !app.autopilot.enabled && app.world.tick === tick
                  && app.simulationError === 'Injected simulation step failure'
                  && document.querySelector('#simulation-error').textContent.includes(app.simulationError)
                  && !document.querySelector('#settings').hidden,
                detail: JSON.stringify({ tick, after: app.world.tick, paused: app.world.paused, error: app.simulationError }) }];
            }"""),
            )
            page.get_by_role("button", name="Restart drive", exact=True).click(timeout=TIMEOUT_MS)
            page.wait_for_function("!!window.__jev?.advance && !window.__jev.simulationError", timeout=TIMEOUT_MS)
            ok &= report(
                "simulation error restart",
                page.evaluate("""() => {
              const app = window.__jev, tick = app.world.tick;
              app.world.paused = false; app.advance(0.1);
              return [{ name: 'Restart replaces the broken world with a drive that steps again',
                ok: app.world.tick > tick && !app.simulationError && !document.querySelector('#simulation-error') }];
            }"""),
            )
            page.close()

        if errors:
            ok = False
            print("Page errors:\n  " + "\n  ".join(errors))
        browser.close()
    return ok


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    parser.add_argument(
        "--group",
        choices=(*GROUPS, "pages", "ui", "practice", "parking", "demo", "render-matrix", "ui-matrix"),
        help="one part",
    )
    parser.add_argument("--record", help="with a matrix group: write each case's results here as JSON")
    parser.add_argument(
        "--case",
        action="append",
        metavar="QUALITY:WEATHER",
        help="with a matrix group: run only this case (repeat for more)",
    )
    args = parser.parse_args()
    groups = [args.group] if args.group else GROUPS
    sys.exit(0 if check(args.url, args.chromium, groups, args.record, args.case) else 1)
