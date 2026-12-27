"""Browser checks for the input and accessibility batch (500/07) against a running local app.

sfw uv run --locked --with playwright==1.65.3 python scripts/test_500_input-a11y_browser.py [--shots DIR]

Drives the real page in headless Chromium: rebinding a driving key in Settings and driving with it,
the keyboard help following the keys, the spoken status (K), assertive incident announcements, a
fake gamepad moving focus through the explorer dialog and turning the camera with the right stick,
explorer arrow keys and Escape, photo-mode presets, guides, field of view and keys, and the touch
steering keys and slide setting. With --shots it saves screenshots to DIR; --shots-only --shots DIR takes them
without the checks (for the base tree's "before" pictures).
Use --matrix for all twelve rendering conditions or repeat --case QUALITY:WEATHER to select cases.
--record PATH writes the assertion counts, effective settings and WebGL diagnostics for each case.
"""

import argparse
import json
import sys
from pathlib import Path
from time import sleep

from playwright.sync_api import sync_playwright
from test_browser_pages import (
    allow_one_driving_frame,
    matrix_cases,
    matrix_page,
    record_matrix_case,
    report,
    report_matrix,
)
from test_shader_precompile_browser import launch

TIMEOUT_MS = 240_000

PAGE_SETUP = """async () => {
  const app = window.__jev, $ = id => document.getElementById(id);
  const results = [], check = (name, ok, detail) => results.push({ name, ok: !!ok, detail });
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const change = (el, value) => { if (el.type === 'checkbox') el.checked = value; else el.value = String(value);
    el.dispatchEvent(new Event(el.type === 'range' ? 'input' : 'change', { bubbles: true })); };
"""

CHECK_SETUP = (
    PAGE_SETUP
    + """
  const view = $('view'), controls = $('settings'), panel = $('settings-panel-controls');
  const ctl = suffix => controls.querySelector(`[id^="controls-"][id$="-${suffix}"]`);
  const button = (text, root = panel) => [...root.querySelectorAll('button')].find(b => b.textContent === text);
  const key = (node, k, extra = {}) => {
    const ev = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    node.dispatchEvent(ev);
    return ev;
  };
  const keyup = (node, k, extra = {}) => node.dispatchEvent(new KeyboardEvent('keyup', { key: k, bubbles: true, ...extra }));
  const readStatus = async () => {
    view.focus(); key(view, 'k');
    await wait(80);
    return [...document.querySelectorAll('[aria-live="polite"].sr-only')].map(n => n.textContent).join(' ');
  };
  const finger = (el, type, pointerId, clientX, clientY) => el.dispatchEvent(new PointerEvent(type,
    { pointerId, pointerType: 'touch', button: 0, bubbles: true, clientX, clientY }));
  const photo = app.photo, png = () => new Blob(['png'], { type: 'image/png' });
  const capture = () => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = () => {};
    try { photo.capture(); } finally { HTMLAnchorElement.prototype.click = click; }
  };
  const setPads = pads => Object.defineProperty(navigator, 'getGamepads', { value: () => pads, configurable: true });
  const connectPad = id => {
    const pad = { id, index: 0, mapping: 'standard', connected: true,
      axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ value: 0, pressed: false })) };
    setPads([pad]);
    const press = (i, down) => { pad.buttons[i] = { value: down ? 1 : 0, pressed: down }; };
    const tapPad = i => { press(i, true); app.advance(0.04); press(i, false); app.advance(0.04); };
    return { pad, press, tapPad };
  };
  app.view.render = () => {};
  app.world.paused = true;
"""
)

CHECKS = (
    CHECK_SETUP
    + """
  // Settings: rebind Accelerate to Z, drive with it, see the help follow, refuse a shortcut, reset.
  $('settings-toggle').click();
  $('settings-tab-controls')?.click();
  check('The driving keys are on the Controls page', !panel.hidden && !!panel.querySelector('[data-binding]'));
  check('The volumes and cues are on the Sound page', ['alerts', 'ambience', 'street', 'weather', 'chime', 'tones', 'sensor']
    .every(suffix => $('settings-panel-sound').contains(ctl(suffix))));
  const slot = panel.querySelector('[data-binding="throttle:0"]');
  check('Each driving key is a labelled button', slot.getAttribute('aria-label') === 'Accelerate, first key: W. Activate to change.');
  slot.focus(); slot.click();
  check('Activating a key button waits for a key', slot.textContent === 'Press a key…' && slot.getAttribute('aria-pressed') === 'true');
  const status = panel.querySelector('.binding-status');
  key(slot, 'Escape');
  check('Escape cancels the change and keeps Settings open', !controls.hidden && status.textContent === 'Key change cancelled.'
    && slot.textContent === 'W');
  slot.click(); key(slot, 'z', { code: 'KeyW' });
  check('A new key is applied and read out', slot.textContent === 'Z' && status.textContent === 'Accelerate: Z.');
  check('The new key is saved', JSON.parse(localStorage.getItem('jev-fsd-ui-driving-keys')).throttle[0] === 'z');
  check('The keyboard help shows the new key', $('keyboard-drive-keys').textContent === 'ZASD / ↑←↓→');
  view.focus();
  key(view, 'z', { code: 'KeyW' });
  check('The remapped key drives', app.input.throttle === 1);
  keyup(view, 'z', { code: 'KeyW' });
  key(view, 'w', { code: 'KeyW' });
  check('The old key no longer drives', app.input.throttle === 0);
  keyup(view, 'w', { code: 'KeyW' });
  const brake = panel.querySelector('[data-binding="brake:0"]');
  brake.focus(); brake.click(); key(brake, 'c');
  check('A shortcut key is refused with the reason', status.textContent.includes('already a shortcut') && brake.textContent === 'S');
  const second = panel.querySelector('[data-binding="hardBrake:1"]');
  check('An empty second key offers to add one', second.textContent === 'Add key' && second.classList.contains('empty'));
  button('Reset driving keys').click();
  check('Reset restores the defaults and clears the saved keys', slot.textContent === 'W'
    && localStorage.getItem('jev-fsd-ui-driving-keys') === null && $('keyboard-drive-keys').textContent === 'WASD / ↑←↓→');
  const response = ctl('response');
  change(response, 'fine');
  check('Gamepad steering response is saved', localStorage.getItem('jev-gamepad-steer-response') === 'fine');
  change(response, 'linear');
  const alerts = ctl('alerts');
  change(alerts, 40);
  check('A change brings its page forward', !$('settings-panel-sound').hidden && $('settings-tab-sound').getAttribute('aria-selected') === 'true');
  check('Alert volume applies at once', Math.abs(app.audio.levels.signals - 0.4) < 1e-9 && alerts.getAttribute('aria-valuetext') === '40 percent');
  change(alerts, 100);
  $('settings-toggle').click();

  // Keyboard help lists the new keys.
  const help = $('keys-help').textContent;
  check('Keyboard help lists the status key, zoom and gamepad navigation', help.includes('Read out speed') && help.includes('Turn the 360° camera')
    && help.includes('A selects, B goes back'));

  // K reads the status politely; a collision is announced assertively.
  const polite = await readStatus();
  check('K reads out the driving status', polite.includes('kilometres per hour') && polite.includes('Paused'), polite);
  app.assists.events([{ type: 'collision', kind: 'parked_car' }]);
  await wait(80);
  check('A collision is announced assertively', document.querySelector('[role="alert"].sr-only').textContent === 'Collision with parked car.');
  key(view, 'h');
  check('The horn with sound off says how to turn sound on', $('badge').textContent.includes('Sound is off'));

  // A fake gamepad: dialog navigation in the explorer, then the right stick turns the camera.
  const { pad, tapPad } = connectPad('Fake pad (STANDARD GAMEPAD)');
  const padState = () => JSON.stringify({ active: document.activeElement?.tagName + '#' + (document.activeElement?.id || ''),
    pad: app.assists.gamepad?.pad, blocked: app.input.isBlocked(), focused: app.input.windowFocused, hidden: document.hidden,
    pads: navigator.getGamepads().length, mode: app.view.mode });
  app.advance(0.05);
  app.explorer.open();
  await wait(50);
  app.advance(0.05);
  const dialog = app.explorer.dialog;
  const start = document.activeElement;
  tapPad(13);
  check('D-pad down moves focus within the open dialog', dialog.contains(document.activeElement) && document.activeElement !== start, padState());
  tapPad(1);
  check('B closes the dialog', !dialog.open, padState());
  const azimuth = app.view.orbit.azimuth;
  pad.axes[2] = 1;
  app.world.paused = true;
  for (let i = 0; i < 5; i++) { app.advance(0.04); await wait(20); }
  pad.axes[2] = 0; app.advance(0.04);
  check('The right stick turns the 360° camera', app.view.mode === 'orbit' && app.view.orbit.azimuth !== azimuth, padState());
  app.view.setCamera('chase');
  setPads([]);
  app.advance(0.05);

  // Explorer: arrow keys between cards, Escape empties the search before closing.
  await app.explorer.open();
  const mapsView = app.explorer.mapsView;
  const enabledMaps = () => mapsView.querySelectorAll('[data-map]:not([disabled])');
  const mapsReady = () => mapsView.getAttribute('aria-busy') === 'false' && enabledMaps().length >= 2;
  const deadline = performance.now() + 30_000;
  while (!mapsReady() && performance.now() < deadline) await wait(50);
  if (mapsReady()) {
    const firstCard = enabledMaps()[0];
    firstCard.focus(); key(firstCard, 'ArrowRight');
    check('Arrow keys move between neighbourhood cards', document.activeElement !== firstCard && document.activeElement.dataset.map);
    key(document.activeElement, 'Home');
    check('Home goes to the first card', document.activeElement === firstCard);
  } else {
    check('The explorer map list becomes ready with at least two enabled cards', false,
      `${enabledMaps().length} enabled cards, ${app.explorer.mapStatus.textContent}`);
  }
  const search = app.explorer.search;
  search.focus(); search.value = 'van'; search.dispatchEvent(new Event('input'));
  const spoken = () => app.explorer.mapStatus.textContent;
  const early = spoken();
  await wait(900);
  check('The result count is read once typing pauses', early === '' && spoken().includes('neighbourhoods'), early + ' | ' + spoken());
  search.value = 'zzz'; search.dispatchEvent(new Event('input'));
  key(search, 'Escape');
  check('Escape empties a search and keeps the explorer open', dialog.open && search.value === '' && app.explorer.filters.query === '');
  app.explorer.close();

  // Photo mode: preset, guide, field of view and keys.
  photo.enter();
  const vivid = photo.panel.querySelector('[data-photo-preset="vivid"]');
  vivid.click();
  check('A look preset sets the grades and shows as pressed', app.view.look.saturation === 0.3
    && vivid.getAttribute('aria-pressed') === 'true');
  change(photo.guide, 'phi');
  check('A composition guide shows over the view', !photo.grid.hidden && photo.grid.classList.contains('photo-guide-phi'));
  change(photo.fovInput, 35);
  app.view.updateCamera(app.world.ego, 0.016);
  check('The field of view reaches the camera', app.view.camera.fov === 35 && photo.fovInput.getAttribute('aria-valuetext') === '35 degrees');
  document.body.focus();
  key(document.body, 'g');
  check('G changes the guide', photo.guide.value === 'centre');
  const before = app.view.orbit.azimuth;
  key(document.body, 'ArrowLeft');
  check('Arrows orbit the photo camera', app.view.mode === 'orbit' && app.view.orbit.azimuth !== before);
  const distance = app.view.orbit.distance;
  key(document.body, '-');
  check('Minus zooms out', app.view.orbit.distance > distance);
  const toBlob = view.toBlob;
  photo.encoder.stop();  // (the canvas's own encoder is the one stood in for here)
  view.toBlob = cb => cb(png());
  capture();
  check('The save status names the file', /as jev-.*\\.png$/.test(photo.status.textContent), photo.status.textContent);
  let copied = null;
  const clipboard = navigator.clipboard.write;
  navigator.clipboard.write = async (items) => { copied = items; };
  photo.copy();
  await wait(50);
  check('Copy puts the frame on the clipboard', !photo.copyButton.hidden && copied?.length === 1
    && photo.status.textContent === 'Photo copied to the clipboard', photo.status.textContent);
  navigator.clipboard.write = clipboard; view.toBlob = toBlob;
  photo.exit();
  check('Leaving photo mode restores the automatic field of view', !app.view.photoFov);
  change(photo.guide, 'none');

  // The focused driving view: + zooms, a double click recentres the orbit.
  app.view.setCamera('orbit');
  app.view.orbit.rotate(200, 0);
  view.focus();
  const d0 = app.view.orbit.distance;
  key(view, '+');
  check('+ zooms in on the focused view', app.view.orbit.distance < d0);
  for (const type of ['pointerdown', 'pointerup', 'pointerdown', 'pointerup'])
    view.dispatchEvent(new PointerEvent(type, { pointerId: 7, button: 0, clientX: 400, clientY: 300, bubbles: true }));
  check('A double click recentres the orbit', Math.abs(app.view.orbit.azimuth - Math.PI) < 1e-9);
  app.view.setCamera('chase');

  // Touch: Home steers to full lock; the slide setting reaches the controls.
  const touch = app.touch;
  if (touch) {
    touch.wheel.focus();
    key(touch.wheel, 'Home');
    check('Home on the steering pad is full left lock', touch.wheel.getAttribute('aria-valuenow') === '-100');
    keyup(touch.wheel, 'Home');
    check('Releasing Home centres the steering', touch.wheel.getAttribute('aria-valuenow') === '0');
    change(ctl('range'), 'quick');
    check('The touch slide setting applies at once', touch.range === 60);
    change(ctl('range'), 'standard');
    const brakePedal = touch.pedalEls.brake, goPedal = touch.pedalEls.throttle;
    const at = (el) => { const r = el.getBoundingClientRect(); return { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 }; };
    const pointer = (el, type, where) => finger(el, type, 31, where.clientX, where.clientY);
    pointer(brakePedal, 'pointerdown', at(brakePedal));
    check('A finger on the brake pedal brakes', touch.state.brake === 1 && touch.state.throttle === 0);
    const over = brakePedal.getBoundingClientRect(), slid = (y) => ({ clientX: over.left + over.width / 2, clientY: y });
    pointer(brakePedal, 'pointermove', slid(over.top - 6));
    check('A finger just off the top of the brake still brakes gently', !touch.state.hardBrake && touch.state.brake === 1);
    pointer(brakePedal, 'pointermove', slid(over.top - 30));
    check('Sliding up off the brake brakes hard', touch.state.hardBrake && brakePedal.classList.contains('hard'));
    pointer(brakePedal, 'pointermove', at(brakePedal));
    check('Sliding back eases off', !touch.state.hardBrake && touch.state.brake === 1);
    pointer(brakePedal, 'pointermove', slid(over.top - 30));
    pointer(brakePedal, 'pointerup', slid(over.top - 30));
    check('Lifting the finger ends a hard brake', !touch.state.hardBrake && touch.state.brake === 0);
    pointer(brakePedal, 'pointerdown', at(brakePedal));
    pointer(brakePedal, 'pointermove', at(goPedal));
    check('Sliding the finger onto the accelerator moves it there', touch.state.brake === 0 && touch.state.throttle === 1
      && goPedal.getAttribute('aria-pressed') === 'true');
    pointer(goPedal, 'pointerup', at(goPedal));
    check('Lifting the finger releases the accelerator', touch.state.throttle === 0);
  } else check('Touch controls are shown with ?touch=1', false);
  return results;
}"""
)


FORCED = """() => {
  const photo = window.__jev.photo, preset = photo.panel.querySelector('[data-photo-preset="vivid"]');
  preset.setAttribute('aria-pressed', 'true');
  const width = getComputedStyle(preset).borderTopWidth;
  photo.showPreset();
  return [{ name: 'Forced colours keep a pressed photo preset marked', ok: width === '2px', detail: width }];
}"""


# The second-thousand batch (docs/validation/second-thousand/06-input-a11y.md): accessibility
# settings, captions, spoken guidance, the status key twice, the sticky accelerator, smooth steering,
# key presets and swaps, gamepad buttons, families and tabs, a steering wheel, the controls test,
# touch options and the photo tools.
K2_CHECKS = (
    CHECK_SETUP
    + """
  const withoutStorage = run => {
    const { getItem, setItem, removeItem } = Storage.prototype;
    const blocked = () => { throw new DOMException('Storage blocked', 'SecurityError'); };
    Object.assign(Storage.prototype, { getItem: blocked, setItem: blocked, removeItem: blocked });
    try { run(); } finally { Object.assign(Storage.prototype, { getItem, setItem, removeItem }); }
  };
  // (what the announcer was asked to say: frames keep running, so a live region may already hold the next line)
  const said = [];
  const say = app.assists.announcer.say.bind(app.assists.announcer);
  app.assists.announcer.say = (text, options) => { said.push(String(text)); return say(text, options); };
  const polite = () => said.join(' | ');
  const captions = () => $('sound-captions').textContent;

  // Where Settings keeps them: each kind of choice on its own page.
  $('settings-toggle').click();
  $('settings-tab-controls').click();
  const monitor = panel.querySelector('.input-monitor');
  const pick = suffix => controls.querySelector(`[id^="a11y-"][id$="-${suffix}"]`);
  const pageOf = (suffix) => pick(suffix)?.closest('[data-settings-panel]')?.dataset.settingsPanel;
  check('Controls has Test controls', monitor?.querySelector('summary').textContent === 'Test controls');
  monitor.open = true;
  const meter = name => monitor.querySelector(`[aria-label="${name}"]`).getAttribute('aria-valuetext');
  app.assists.monitor.update(true);
  check('The untouched controls have spoken values', meter('Steering') === 'centred'
    && meter('Accelerator') === '0%' && meter('Brake') === '0%');
  view.focus(); key(view, 'd', { code: 'KeyD' });
  app.assists.monitor.update(true);
  check('The controls test shows the keyboard steering', meter('Steering') === '100% right'
    && monitor.textContent.includes('Last used: keyboard'), monitor.textContent);
  keyup(view, 'd', { code: 'KeyD' });
  app.assists.monitor.update(true);
  check('The controls test returns to centre', meter('Steering') === 'centred', meter('Steering'));
  monitor.open = false;
  const tilt = ctl('tilt'), orientation = window.DeviceOrientationEvent;
  window.DeviceOrientationEvent = class { static async requestPermission() { return 'denied'; } };
  change(tilt, true);
  const pendingTilt = tilt.checked && app.assists.controls.tiltOn() && !app.assists.tilt.enabled;
  window.DeviceOrientationEvent = orientation;
  await wait(0);
  check('Tilt follows the checkbox while permission is pending and resets on denial', pendingTilt && !tilt.checked
    && !app.assists.controls.tiltOn() && !app.assists.tilt.enabled && button('Set level here').disabled
    && panel.textContent.includes('Motion access was refused, so tilt steering is off.'));
  check('Accessibility, Notices and Driving hold their choices',
    ['text', 'spacing', 'contrast', 'palette', 'motion', 'guidance', 'mono'].every((s) => pageOf(s) === 'accessibility')
      && pageOf('captions') === 'notices' && pageOf('sticky') === 'driving' && pageOf('ramp') === 'driving');
  change(pick('text'), 130);
  const zoom = getComputedStyle(document.querySelector('.hud-column')).zoom;
  check('Text size scales the HUD panels', document.body.classList.contains('ui-scaled') && zoom === '1.3'
    && localStorage.getItem('jev-fsd-ui-text-size') === '130', zoom);
  change(pick('text'), 100);
  change($('hud-surface'), 'solid');
  for (const theme of ['dark', 'light']) {
    change($('hud-theme'), theme);
    const solid = getComputedStyle(controls).backgroundColor;
    const panels = ['guide', 'badge'].map(id => getComputedStyle($(id)).backgroundColor);
    check(`Solid ${theme} panels are opaque`, $('hud-opacity').value === '100' && solid.startsWith('rgb(')
      && panels.every(color => color === solid), panels);
  }
  change($('hud-surface'), 'glass');
  change(pick('contrast'), true);
  check('High contrast makes panels solid', document.body.classList.contains('high-contrast')
    && getComputedStyle(document.body).getPropertyValue('--panel').trim() === getComputedStyle(document.body).getPropertyValue('--panel-solid').trim());
  const luminance = rgb => rgb.match(/[0-9]+/g).reduce((sum, n, i) => {
    const c = n / 255;
    return sum + [0.2126, 0.7152, 0.0722][i] * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
  }, 0);
  const paper = luminance(getComputedStyle(controls).backgroundColor);
  for (const el of [$('large-targets-help'), controls.querySelector('[role="tab"][aria-selected="false"]')]) {
    const ink = luminance(getComputedStyle(el).color);
    check(`Light high contrast keeps ${el.id} readable`, el.checkVisibility() && (paper + 0.05) / (ink + 0.05) >= 4.5, { ink, paper });
  }
  change(pick('contrast'), false);
  change($('hud-theme'), 'dark');
  change(pick('palette'), 'cvd');
  check('The colour-blind palette swaps the status colours', getComputedStyle(document.body).getPropertyValue('--bad').trim() === '#ff8c33');
  change(pick('palette'), 'standard');
  const flash = document.createElement('div');
  flash.className = 'flash'; document.body.append(flash);
  for (const motion of ['reduce', 'full', 'system']) {
    change(pick('motion'), motion);
    const full = motion === 'full', background = getComputedStyle(flash).backgroundImage;
    const duration = parseFloat(getComputedStyle($('autopilot'), '::before').transitionDuration);
    check(`${motion} motion under system reduction`, document.body.classList.contains('reduce-motion') === !full
      && $('camera-motion').checked === full && (full ? duration > 0 : duration === 0)
      && background.includes(full ? '0.45' : '0.18'), { duration, background });
  }
  flash.remove();
  change(pick('spacing'), true);
  check('Wider text spacing applies', document.body.classList.contains('text-spacing'));
  change(pick('spacing'), false);
  change(pick('mono'), true);
  check('Mono sound reaches the audio', app.audio.mono === true);
  change(pick('mono'), false);
  change(pick('captions'), true);
  change(pick('guidance'), true);
  change(pick('sticky'), true);
  change(pick('ramp'), 'short');
  check('Smooth keyboard steering reaches the input', app.input.steerRamp === 0.25);
  change(pick('ramp'), 'off');
  // Sound options.
  change(ctl('ambience'), 40);
  check('The engine and road volume applies at once', Math.abs(app.audio.levels.car - 0.4) < 1e-9);
  change(ctl('ambience'), 100);
  change(ctl('street'), 30);
  change(ctl('weather'), 0);
  check('The street and the weather have volumes of their own',
    Math.abs(app.audio.levels.street - 0.3) < 1e-9 && app.audio.levels.weather === 0 && app.audio.levels.car === 1
      && ctl('street').getAttribute('aria-valuetext') === '30 percent');
  change(ctl('street'), 100);
  change(ctl('weather'), 100);
  // Start sound with the first key: the next key press asks for sound (M and the Sound button excepted).
  const toggle = app.audio.toggle;
  let asked = 0;
  app.audio.toggle = async () => { asked++; };
  change(ctl('autostart'), true);
  key(view, 'm');
  const afterM = asked;
  key(view, 'Shift'); keyup(view, 'Shift');
  check('Start sound with the first key turns sound on at a key press', afterM === 1 && asked === 2, afterM + ' ' + asked);
  key(view, 'Shift'); keyup(view, 'Shift');
  check('and only once', asked === 2);
  app.audio.toggle = toggle;
  change(ctl('autostart'), false);
  const testButton = button('Play test sound', $('settings-panel-sound'));
  const soundStatus = () => testButton.parentElement.nextElementSibling.textContent;
  change($('drive-volume'), 0);
  testButton.click();
  check('The test sound says when sound is off', soundStatus().startsWith('Sound is off. Turn it on'), soundStatus());
  app.audio.enabled = true;
  testButton.click();
  check('Enabled sound at zero volume gives a volume hint', soundStatus().startsWith('Volume is at zero.'), soundStatus());
  app.audio.enabled = false;
  change($('drive-volume'), 100);
  // Key presets and swaps.
  const preset = controls.querySelector('.binding-preset');
  change(preset, 'numpad');
  check('A key preset applies and the help follows', $('keyboard-drive-keys').textContent === '8456 / ↑←↓→' && app.input.bindings.hardBrake[0] === '0');
  const status = panel.querySelector('.binding-status');
  const secondKey = action => panel.querySelector(`[data-binding="${action}:1"]`);
  for (const [layout, action, k, conflict] of [['arrows', 'throttle', 'ArrowDown', 'Down arrow is the first key for Brake and reverse'],
      ['standard', 'hardBrake', 'w', 'W is the first key for Accelerate']]) {
    change(preset, layout);
    const empty = secondKey(action);
    empty.focus(); empty.click(); key(empty, k);
    check(`An empty slot cannot take ${k} in ${layout}`, empty.textContent === 'Add key' && preset.value === layout
      && status.textContent === conflict + '. You cannot swap it with an empty slot.', status.textContent);
  }
  const spare = secondKey('hardBrake');
  spare.click(); key(spare, 'ArrowUp'); key(spare, 'ArrowUp');
  check('A secondary key can move to an empty slot', app.input.bindings.hardBrake[1] === 'arrowup'
    && app.input.bindings.throttle.join() === 'w', status.textContent);
  change(preset, 'standard');
  const slot = panel.querySelector('[data-binding="throttle:0"]');
  slot.focus(); slot.click(); key(slot, 'a');
  check('A key another control has offers a swap', status.textContent.includes('again to swap') && slot.textContent === 'Press a key…', status.textContent);
  key(slot, 'a');
  check('Pressing it again swaps the keys', app.input.bindings.throttle[0] === 'a' && app.input.bindings.left[0] === 'w'
    && status.textContent.startsWith('Swapped'), status.textContent);
  check('The preset list shows a custom table', preset.value === 'custom');
  change(preset, 'standard');
  // Gamepad buttons: X takes the horn, B takes X's camera.
  const xSelect = controls.querySelector('[data-pad-button="2"]'), bSelect = controls.querySelector('[data-pad-button="1"]');
  const padKey = i => $('keys-help').querySelector(`kbd[data-pad-button="${i}"]`);
  const padHelp = i => padKey(i).closest('dt').nextElementSibling.textContent;
  change(xSelect, 'horn');
  check('A remapped button swaps with the one that had the action', bSelect.value === 'camera'
    && JSON.parse(localStorage.getItem('jev-fsd-ui-gamepad-buttons'))[2] === 'horn');
  check('Help follows both sides of the X and B swap, leaving dialog buttons alone',
    padKey(2).textContent === 'X' && padHelp(2) === 'Horn / Autopilot on or off'
    && padKey(1).textContent === 'B' && padHelp(1) === 'Hard brake (hold) / Next camera'
    && $('keys-help').textContent.includes('A selects, B goes back'));
  // Gamepad LB / RB switch the Settings pages.
  $('settings-tab-controls').click();
  const { pad, press, tapPad } = connectPad('DualSense Wireless Controller (STANDARD GAMEPAD Vendor: 054c Product: 0ce6)');
  app.advance(0.05);
  app.advance(0.05);
  tapPad(5);
  check('RB moves to the next Settings page', $('settings-tab-sound').getAttribute('aria-selected') === 'true');
  tapPad(4);
  check('LB moves back', $('settings-tab-controls').getAttribute('aria-selected') === 'true');
  tapPad(1);
  check('Circle still closes Settings when it changes camera on the road', controls.hidden && app.view.mode === 'chase');
  app.advance(0.05);
  check('PlayStation help keeps the swap and names the fixed dialog controls',
    padKey(0).textContent === 'Cross' && padKey(1).textContent === 'Circle' && padKey(2).textContent === 'Square'
    && padKey(3).textContent === 'Triangle' && padHelp(2) === 'Horn / Autopilot on or off'
    && padHelp(1) === 'Hard brake (hold) / Next camera' && $('keys-help').textContent.includes('Cross selects, Circle goes back'));
  app.assists.captions.clear();
  tapPad(2);
  check('The remapped button sounds the horn (captioned with sound off)', captions().includes('[Horn]'), captions());
  app.view.setCamera('orbit');
  app.view.orbit.rotate(300, 0);
  tapPad(11);
  check('A right-stick click recentres the camera', Math.abs(app.view.orbit.azimuth - Math.PI) < 1e-9, String(app.view.orbit.azimuth));
  app.view.setCamera('chase');
  button('Reset gamepad buttons').click();
  change(ctl('pedals'), 'standard');
  check('Reset restores both button rows in Help', padHelp(1) === 'Hard brake (hold) / Horn'
    && padHelp(2) === 'Next camera / Autopilot on or off' && localStorage.getItem('jev-fsd-ui-gamepad-buttons') === null);
  // A steering wheel: left to the wheel source, which steers.
  const wheel = { id: 'G29 Driving Force Racing Wheel (Vendor: 046d Product: c24f)', index: 1, mapping: '', connected: true,
    axes: [0, 1, 1, 1, 0, 0], buttons: Array.from({ length: 12 }, () => ({ value: 0, pressed: false })) };
  setPads([]);
  app.advance(0.05);
  setPads([wheel]);
  app.advance(0.05);
  check('A wheel is announced as a wheel', $('badge').textContent.includes('Steering wheel connected'), $('badge').textContent);
  check('The gamepad source leaves the wheel alone', app.assists.gamepad.pad === null);
  wheel.axes[0] = 0.2;
  app.advance(0.05);
  check('Turning the wheel steers', app.input.right > 0.5, String(app.input.right));
  // Set up its pedals from Settings.
  $('settings-toggle').click();
  $('settings-tab-controls').click();
  button('Set up pedals').click();
  const forget = button('Forget pedals');
  const wheelStatus = () => forget.parentElement.nextElementSibling.textContent;
  check('Set up pedals asks for the accelerator', wheelStatus().includes('Press the accelerator'));
  for (const axis of [2, 3]) {
    wheel.axes[axis] = -1; app.advance(0.04);
    wheel.axes[axis] = 1; app.advance(0.04);
  }
  check('Pressing each pedal sets them up', wheelStatus().includes('Pedals set up') && !!localStorage.getItem('jev-wheel-pedals'), wheelStatus());
  $('settings-toggle').click();
  wheel.axes[0] = 0;
  app.advance(0.04);
  wheel.axes[2] = 0;
  app.advance(0.04);
  check('The learned accelerator drives', Math.abs(app.input.throttle - 0.5) < 0.01, String(app.input.throttle));
  wheel.axes[2] = 1;
  $('settings-toggle').click();
  withoutStorage(() => forget.click());
  check('A blocked reset is only for this session', wheelStatus().includes('cleared for this session only')
    && !!localStorage.getItem('jev-wheel-pedals'), wheelStatus());
  forget.click();
  check('Retrying clears the saved pedals', wheelStatus() === 'Pedal set-up cleared for this wheel.'
    && localStorage.getItem('jev-wheel-pedals') === null, wheelStatus());
  setPads([]);
  app.advance(0.05);
  forget.click();
  check('Forget pedals reports a disconnected wheel', wheelStatus() === 'No steering wheel is connected.', wheelStatus());
  $('settings-toggle').click();
  // Sticky accelerator (switched on above).
  view.focus();
  key(view, 'w'); keyup(view, 'w');
  check('The sticky accelerator holds after one tap', app.input.throttle === 1);
  app.assists.monitor.update(true);
  check('Test controls says the accelerator is held', monitor.textContent.includes('accelerator held'), monitor.textContent);
  key(view, 's'); keyup(view, 's');
  check('A brake lets it go', app.input.throttle === 0);
  const log = app.assists.captions;
  log.clear();
  app.assists.events([{ type: 'collision', kind: 'parked_car' }]);
  check('A collision is captioned', captions().includes('[Crash]'));
  app.assists.sound('siren', 150, 1); app.assists.sound('siren', 120, 2);
  check('A siren caption says it is approaching', captions().includes('Siren approaching, 120 m'), captions());
  app.assists.sound('siren', Infinity, 3);
  check('It goes when the siren does', !captions().includes('Siren'));
  // Spoken guidance: pausing and resuming, and the status key twice.
  app.world.paused = false;
  app.advance(0.05);
  said.length = 0;
  app.input.actions.pause();
  app.advance(0.05);
  await wait(80);
  check('Spoken guidance says Paused', polite().includes('Paused'), polite());
  app.world.ego.signal = 'left';
  app.world.paused = false;
  app.advance(0.05);
  check('An indicator is captioned on its side', captions().includes('Indicator ticking, left'), captions());
  app.world.ego.signal = null;
  app.world.paused = true;
  const road = app.world._road;
  app.world._road = { ...road, limit: 30 / 3.6 };
  app.advance(0);
  said.length = 0;
  change($('speed-units'), 'mph');
  app.advance(0);
  check('Changing units alone does not announce a new limit', !polite().includes('Speed limit'), polite());
  app.world._road.limit = 50 / 3.6;
  app.advance(0);
  check('The spoken limit matches the mph sign', said.includes('Speed limit 30 miles per hour'), polite());
  said.length = 0;
  view.focus();
  key(view, 'k');
  check('K reads mph, the limit and heading', polite().includes('miles per hour, limit 30') && polite().includes('Heading'), polite());
  said.length = 0;
  key(view, 'k');
  check('K again reads the incidents', polite().includes('This drive:') || polite().includes('No incidents this drive.'), polite());
  app.world._road = road;
  change($('speed-units'), 'kmh');

  const pedalTravel = () => {
    const touch = app.touch, pedal = touch.pedalEls.throttle, rect = pedal.getBoundingClientRect();
    const sample = (type, y) => {
      finger(pedal, type, 42, rect.left + 5, y);
      return touch.state.throttle;
    };
    const low = sample('pointerdown', rect.bottom - 1), high = sample('pointermove', rect.top + 1);
    return { low, high, released: sample('pointerup', rect.top + 1) === 0 };
  };
  const analogTravel = ({ low, high, released }) => low >= 0.25 && low < 0.35 && high > 0.95 && released;
  const actionsHidden = touch => touch.buttons.length > 0 && touch.buttons.every(b => !b.checkVisibility())
    && touch.pedalEls.hardBrake.checkVisibility();
  withoutStorage(() => {
    change(ctl('range'), 'quick');
    change(ctl('analog'), true);
    change($('touch-setting'), 'show');
    check('Late touch controls apply unsaved settings', app.touch.range === 60 && analogTravel(pedalTravel()));
    change(ctl('range'), 'standard');
    change(ctl('analog'), false);
  });
  const touch = app.touch;
  change(ctl('size'), 'large');
  const large = [touch.more, touch.pedalEls.throttle].map(el => [el, el.getBoundingClientRect()]);
  change($('large-targets'), true);
  check('Larger buttons preserve large touch controls', document.body.classList.contains('touch-large') && large.every(([el, before]) => {
    const after = el.getBoundingClientRect();
    return before.width > 44 && after.width >= before.width && after.height >= before.height;
  }));
  change($('large-targets'), false);
  change(ctl('size'), 'standard');
  change(ctl('opacity'), 60);
  check('Touch opacity applies', touch.el.style.getPropertyValue('--touch-opacity') === '0.6');
  change(ctl('opacity'), 100);
  change(ctl('actions'), false);
  check('The action buttons can be hidden', actionsHidden(touch));
  change(ctl('actions'), true);
  change(ctl('analog'), true);
  const travel = pedalTravel();
  check('Analog pedals press harder higher up', analogTravel(travel), travel);
  change(ctl('analog'), false);
  // Photo mode: timer, crop and stamp, hidden car, time jumps, keys, gallery, shutter.
  photo.enter();
  change(photo.timerSelect, 3);
  photo.capture();
  check('The self-timer counts down', photo.status.textContent === 'Saving in 3 seconds…' && photo.captureButton.textContent === 'Cancel timer');
  photo.capture();
  check('Saving again cancels it', photo.status.textContent === 'Timer cancelled' && !photo.timer);
  change(photo.timerSelect, 0);
  photo.setGuide('cinema');
  check('The 2.39:1 guide shows', !photo.grid.hidden && photo.grid.classList.contains('photo-guide-cinema'));
  change(photo.cropCheck, true); change(photo.stampCheck, true);
  const savedOptions = JSON.parse(localStorage.getItem('jev-fsd-ui-photo-options') || '{}');
  check('The saving options are remembered', savedOptions.crop === true && savedOptions.stamp === true && savedOptions.timer === 0,
    JSON.stringify(savedOptions));
  const made = [];
  photo.encoder.stop();  // (the canvas's own encoder is the one stood in for here)
  const toBlob = HTMLCanvasElement.prototype.toBlob;
  HTMLCanvasElement.prototype.toBlob = function (cb) { made.push([this.width, this.height]); cb(png()); };
  log.clear();
  capture();
  const ratio = made.length ? made[0][0] / made[0][1] : 0;
  check('Crop to guide saves a 2.39:1 photo', Math.abs(ratio - 2.39) < 0.02 && made[0][0] === view.width, JSON.stringify(made));
  check('The photo joins the session strip', photo.galleryEl.querySelectorAll('img').length === 1 && !photo.galleryEl.hidden);
  check('The shutter is captioned', captions().includes('[Camera shutter]'), captions());
  change(photo.cropCheck, false);
  photo.setGuide('none');
  change(photo.carCheck, false);
  check('The car can be hidden', app.egoMesh.visible === false && photo.status.textContent === 'Car hidden');
  const showsTime = time => photo.timeOutput.textContent === time && photo.stampView.textContent.endsWith(time)
    && photo.footView.lastChild.textContent.includes(time);
  photo.panel.querySelector('[data-photo-time="golden"]').click();
  check('Golden hour agrees with the stamp and print', showsTime('18:18'), photo.stampView.textContent);
  // Sharing keeps the time of the shot even if encoding finishes later.
  const nav = { share: navigator.share, canShare: navigator.canShare };
  const shares = [], encodes = [], place = photo.place;
  let complete;
  navigator.share = data => new Promise(resolve => { shares.push(data); complete = resolve; });
  navigator.canShare = () => true;
  HTMLCanvasElement.prototype.toBlob = cb => encodes.push(cb);
  const finish = () => encodes.shift()(png());
  photo.place = 'Test Avenue';
  photo.share();
  photo.place = place;
  document.body.focus();
  key(document.body, '.');
  check('Full stop advances to the next quarter hour', showsTime('18:30'), photo.stampView.textContent);
  finish();
  check('Share sends the original file and time', shares[0]?.files[0].name.startsWith('jev-test-avenue-')
    && shares[0].files[0].name.endsWith('.png') && shares[0].title === 'Test Avenue · 18:18', shares[0]?.title);
  change(photo.stampCheck, false);
  const pressed = name => photo.panel.querySelector(`[data-photo-preset="${name}"]`).getAttribute('aria-pressed') === 'true';
  key(document.body, ']');
  check('] applies the next look preset', pressed('vivid'));
  key(document.body, 'r');
  check('R resets the look', pressed('natural'));
  key(document.body, ']');
  photo.exit();
  check('Leaving shows the car and releases Share', app.egoMesh.visible === true && !photo.shareButton.disabled);
  photo.enter();
  check('Photo mode remembers the last look', pressed('vivid'));
  complete();
  await Promise.resolve();
  check('Leaving photo mode releases the pending share', !photo.shareButton.disabled);
  HTMLCanvasElement.prototype.toBlob = toBlob;
  navigator.share = nav.share; navigator.canShare = nav.canShare;
  photo.resetLook();
  photo.exit();
  change($('touch-setting'), 'hide');
  return results;
}"""
)


PSEUDO = (
    CHECK_SETUP
    + """
  const text = await readStatus();
  check('Pseudo-localisation marks the catalog strings', text.includes('[') && /[éíóú]/.test(text), text);
  const { ModelSetup } = await import('/js/ui/model-setup.js');
  const setup = new ModelSetup({ onPause() {}, request: async () => ({ models: [] }) });
  setup.setStatus('llm', { providers: [{ id: 'custom', label: 'Custom' }] });
  setup.open('llm', 'custom');
  const fonts = [$('world-seed'), setup.url, $('feature-switches-filter')].map(el => getComputedStyle(el).fontSize);
  check('Touch inputs use 16px text for world seed, server URL and feature search',
    matchMedia('(pointer: coarse)').matches && fonts.every(px => px === '16px'), fonts);
  setup.close(); setup.dialog.remove();
  return results;
}"""
)


# Equal impulses, one in the last partial hop past the thumbnail and one in a short mono sound.


FORCED_K2 = """() => {
  const captions = document.getElementById('sound-captions');
  window.__jev.assists.captions.show('test', 'Test caption', 5000);
  const caption = captions.querySelector('.sound-caption');
  const border = caption ? getComputedStyle(caption).borderTopStyle : '';
  return [{ name: 'Forced colours keep captions outlined', ok: border === 'solid', detail: border }];
}"""


def clip(page, selector, path):
    """A screenshot of one element's box (no stability wait: software WebGL frames are slow)."""
    box = page.locator(selector).bounding_box()
    assert box and box["width"] > 0 and box["height"] > 0, selector
    page.screenshot(path=path, clip=box, full_page=True, animations="disabled", timeout=TIMEOUT_MS)


def shot_page(browser, url, errors, *, touch=False, contrast=None):
    viewport = {"width": 390, "height": 700} if touch else {"width": 1100, "height": 720}
    page = browser.new_page(viewport=viewport, bypass_csp=True, has_touch=touch)
    page.on("pageerror", lambda error: errors.append(str(error)))
    if contrast:
        page.emulate_media(contrast=contrast)
    path = "/?drive=manual&quality=low" + ("&touch=1" if touch else "")
    page.goto(url.rstrip("/") + path, wait_until="domcontentloaded", timeout=TIMEOUT_MS)
    page.wait_for_function("!!window.__jev?.advance", timeout=TIMEOUT_MS)
    if not touch:
        page.evaluate("""() => {
          window.__jev.advance(0.5);
          document.getElementById('settings-toggle').click();
          document.getElementById('settings-tab-controls')?.click();
        }""")
    return page


def shots(browser, url, out, errors):
    """Settings, keyboard help, photo mode with a guide, and high-contrast touch controls."""
    out.mkdir(parents=True, exist_ok=True)
    page = shot_page(browser, url, errors)
    # --shots-only also captures older trees without the second-thousand controls.
    has_k2 = page.evaluate("!!window.__jev.assists?.a11y")
    clip(page, "#settings", str(out / "settings.png"))
    page.evaluate("document.getElementById('settings-toggle').click(); document.getElementById('keys-toggle').click()")
    clip(page, "#keys-help", str(out / "keys-help.png"))
    page.evaluate("document.getElementById('keys-toggle').click()")
    page.set_viewport_size({"width": 720, "height": 450})
    page.evaluate("""() => { const p = window.__jev.photo; p.enter();
      if (p.guide) { p.applyPreset('moody'); p.setGuide('phi'); } else if (p.gridToggle) { p.gridToggle.click(); }
      window.__jev.advance(0.2); }""")
    page.screenshot(path=str(out / "photo.jpg"), quality=80, timeout=TIMEOUT_MS)
    page.evaluate("() => { const p = window.__jev.photo; if (p.setGuide) p.setGuide('none'); p.exit(); }")
    page.close()
    touch = shot_page(browser, url, errors, touch=True, contrast="more")
    touch.evaluate("window.__jev.advance(0.5)")
    clip(touch, "#touch-controls", str(out / "touch.png"))
    touch.close()
    if has_k2:
        k2_shots(browser, url, out, errors)


def k2_shots(browser, url, out, errors):
    """The Accessibility and Test controls sections, captions over the road, the colour-blind
    palette with high contrast, and large analog touch controls."""
    page = shot_page(browser, url, errors)
    page.evaluate("""() => {
      const m = document.querySelector('.input-monitor'); m.open = true;
      window.__jev.assists.monitor.update(true); m.scrollIntoView(); }""")
    clip(page, "#settings", str(out / "test-controls.png"))
    page.evaluate("document.getElementById('settings-tab-accessibility').click()")
    clip(page, "#settings", str(out / "a11y-settings.png"))
    page.evaluate("document.getElementById('settings-toggle').click()")
    page.evaluate("""() => { const a = window.__jev.assists; a.captions.setEnabled(true);
      a.horn(); a.sound('siren', 160, 1); a.sound('siren', 130, 2);
      a.captions.show('indicator', 'Indicator ticking, left', 60000); window.__jev.advance(0.1); }""")
    page.evaluate("""() => { const a = window.__jev.assists; a.horn(); a.sound('siren', 130, 2.1); }""")
    page.screenshot(path=str(out / "captions.jpg"), quality=80, timeout=TIMEOUT_MS)
    page.evaluate("""() => { document.body.classList.add('cvd-palette', 'high-contrast');
      const b = document.getElementById('badge'); b.className = 'badge alert'; b.textContent = 'KERB STRIKE'; b.hidden = false; }""")
    page.screenshot(path=str(out / "palette.jpg"), quality=80, timeout=TIMEOUT_MS)
    page.close()
    touch = shot_page(browser, url, errors, touch=True)
    touch.evaluate("""() => { const t = window.__jev.touch; t.setSize('large'); t.setAnalogPedals(true);
      t.pedals.throttle.add(5); t.travel.throttle.set(5, 0.6); t.showPedal('throttle'); window.__jev.advance(0.3); }""")
    clip(touch, "#touch-controls", str(out / "touch-large.png"))
    touch.close()


def slow_map_catalog(route):
    # Keep the real catalog pending past the old 300 ms wait.
    sleep(2)
    route.continue_()


def record_assertions(case, name, results):
    case["assertions"] += len(results)
    label = f"input and accessibility, {case['quality']}, {case['weather']}, {name}"
    if not report(label, results):
        case["failed"].extend([f"{name}: {r['name']}" for r in results if not r.get("ok")] or [name])


def check_case(browser, url, case, *, matrix):
    quality, weather = case["quality"], case["weather"]
    case.update(assertions=0, failed=[], webgl_messages=[], gl_errors=[], page_errors=[], pages=[])
    label = f"input and accessibility, {quality}, {weather}"
    for name, checks, forced, extra in (
        ("500/07", CHECKS, FORCED, "touch=1"),
        ("second thousand", K2_CHECKS, FORCED_K2, "touch=0"),
        ("pseudo-localisation", PSEUDO, None, "pseudo=1"),
    ):
        pseudo = checks == PSEUDO
        width, height = (1100, 720) if pseudo else (1440, 900)
        with matrix_page(
            browser, width, case["page_errors"], case["webgl_messages"], height=height, has_touch=pseudo
        ) as page:
            if checks == CHECKS:
                page.route("**/api/maps", slow_map_catalog)
            if matrix:
                allow_one_driving_frame(page)
            page.goto(
                f"{url.rstrip('/')}/?drive=manual&quality={quality}&weather={weather}&{extra}",
                wait_until="domcontentloaded",
                timeout=TIMEOUT_MS,
            )
            ready = "window.__testFrameRendered === true" if matrix else "!!window.__jev?.advance"
            page.wait_for_function(ready, timeout=TIMEOUT_MS)
            page.evaluate("window.__jev.advance(0)")  # (no shortcut answers until the loading page has gone)
            if not pseudo:
                page.emulate_media(reduced_motion="reduce")
                page.evaluate("localStorage.clear()")
            record_assertions(case, name, page.evaluate(checks))
            if forced:
                page.emulate_media(forced_colors="active")
                record_assertions(case, f"{name}, forced colours", page.evaluate(forced))
            state = page.evaluate("""() => {
              const { view, world } = window.__jev, gl = view.renderer.getContext(), errors = [];
              for (let i = 0; i < 10; i++) {
                const error = gl.getError();
                if (error === gl.NO_ERROR) break;
                errors.push(error);
              }
              return { quality: view.quality, weather: world.weather, lost: gl.isContextLost(), errors };
            }""")
            case["pages"].append({"name": name, **state})
            case["gl_errors"].extend(state["errors"])
            if state["lost"] or state["quality"] != quality or state["weather"] != weather:
                case["failed"].append(f"{name}: unexpected rendering state {state}")
    case["ok"] = not any(case[k] for k in ("failed", "gl_errors", "webgl_messages", "page_errors"))
    if not case["ok"]:
        print(f"FAIL {label}: {json.dumps(case)}", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", default="http://127.0.0.1:8322")
    parser.add_argument("--chromium")
    parser.add_argument("--shots", type=Path)
    parser.add_argument("--shots-only", action="store_true")
    parser.add_argument("--matrix", action="store_true", help="run every rendering condition")
    parser.add_argument("--case", action="append", metavar="QUALITY:WEATHER", help="select a case (repeatable)")
    parser.add_argument("--record", type=Path, help="write per-case results as JSON")
    args = parser.parse_args()
    if args.shots_only and (args.matrix or args.case or args.record):
        parser.error("--shots-only cannot be combined with matrix checks or --record")
    if args.shots_only and args.shots is None:
        parser.error("--shots-only requires --shots DIR")
    matrix = args.matrix or args.case is not None
    cases = matrix_cases(args.case) if matrix else [("low", "dry")]
    ok = True
    errors = []
    with sync_playwright() as p:
        browser = launch(p, args.chromium)
        if not args.shots_only:
            runs = []
            for quality, weather in cases:
                with record_matrix_case(runs, quality, weather) as case:
                    check_case(browser, args.url, case, matrix=matrix)
            ok = report_matrix(None, runs, args.record)
        if args.shots:
            shots(browser, args.url, args.shots, errors)
        browser.close()
    if errors:
        ok = False
        print("Page errors:\n  " + "\n  ".join(errors))
    return ok


if __name__ == "__main__":
    sys.exit(0 if main() else 1)
