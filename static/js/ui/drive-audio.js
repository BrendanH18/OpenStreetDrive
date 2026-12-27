// The drive's sound: no audio downloads, everything worked out in code, and nothing made until the user turns
// sound on. This file owns the audio device, the button and the levels, and hands each frame to the voices:
//
//   ui/audio-engine.js  the driven car's gearbox and engine, one for each garage model
//   ui/audio-road.js    its tyres, wind, brakes and squeal
//   ui/audio-street.js  the vehicles passing it
//   ui/audio-nature.js  rain, wind in the trees, birds, crickets and the city's hum
//   ui/audio-bank.js    every short sound (bells, bumps, birds, the player's tones), drawn once and kept
//   ui/audio-mix.js     the desk: four groups with their own levels, ducking, the cabin and a limiter
//   ui/audio-scene.js   what there is to hear, read from the world (ui/drive-assists.js fills it in)
//
// Volumes follow a perceptual (squared) curve. A pause silences the world but not the player's own tones, so
// an arrival is heard under the report it opens. The audio device is suspended while sound is off, the drive
// is paused or the page is hidden, so silence costs no audio processing.

import { SOUNDS, SoundBank, bufferOf, noiseSamples, wanderSamples } from "./audio-bank.js";
import { RangeRate, dopplerRatio, indicatorPan, parkingInterval } from "./audio-cues.js";
import { Drivetrain, EngineVoice, engineLoad, engineOf } from "./audio-engine.js";
import { CueGate, Dial, Mix, Plug, Shots, perceivedGain, steady } from "./audio-mix.js";
import { NatureVoice } from "./audio-nature.js";
import { RoadVoice } from "./audio-road.js";
import { SoundScene, falloff } from "./audio-scene.js";
import { TRAFFIC_WAVES, VehicleVoice } from "./audio-street.js";

export { perceivedGain } from "./audio-mix.js";

// The reversing beeper: on while the car rolls backwards faster than 0.3 m/s.
export const REVERSE_SPEED = 0.3;
export const REVERSE_BEEP_S = 0.9;
export const reversing = (ego) => Number.isFinite(ego?.v) && ego.v < -REVERSE_SPEED;

// The master level at 100% volume: a steady drive then measures about -24 LUFS, and only the pile-ups reach
// the limiter (scripts/audio_render.py).
export const MASTER_GAIN = 1.25;
// How loud each of the player's tones is (ui/audio-bank.js MOTIFS).
const CUE_LEVELS = Object.freeze({
  notice: 0.17,
  limitUp: 0.16,
  limitDown: 0.16,
  turn: 0.2,
  speeding: 0.24,
  autopilotOn: 0.22,
  autopilotOff: 0.22,
  arrival: 0.3,
  finish: 0.32,
  incident: 0.3,
});
// What each thing that happens in the scene sounds like: [sound, level, how far it carries in metres].
const EVENT_SOUNDS = Object.freeze({
  bump: ["thump", 0.9, 0],
  rails: ["thump", 0.6, 0],
  bike: ["bike", 0.16, 45],
  doorOpen: ["doorOpen", 0.5, 40],
  doorShut: ["doorShut", 0.9, 40],
  air: ["air", 0.3, 70],
  tram: ["gong", 0.2, 110],
  goose: ["goose", 0.2, 75],
});
// The short sounds made ready soon after sound comes on, the likeliest first. The loops wait for their weather
// and the horns for their car.
const WARM = Object.keys(SOUNDS).filter((name) => !SOUNDS[name].loop && !name.startsWith("horn"));
const SUSPEND_AFTER_MS = 600;
const NO_SCENE = new SoundScene();

export class DriveAudio {
  constructor(button) {
    this.button = button;
    this.label = button.querySelector?.("span") ?? button;
    this.enabled = false;
    this.context = null;
    this.master = null;
    this.mix = null;
    this.volume = 1;
    this.levels = { car: 1, street: 1, weather: 1, signals: 1 };
    this.mono = false;
    this.sirenRange = new RangeRate();
    this.gate = new CueGate();
    this.drive = new Drivetrain();
    this.scene = NO_SCENE;
    this.sensorGap = null;
    this.onToggle = null;
    this.paused = false;
    this.activeGain = 0;
    this.sirenLevel = 0;
    this.ringUntil = 0; // (the audio time until which a tone of the player's is still sounding)
    this.revUntil = 0;
    this.lastT = null;
    this.nextSensorBeep = 0;
    this.nextReverseBeep = 0;
    this.ticks = 0;
    button.addEventListener("click", () => this.toggle());
    document.addEventListener("visibilitychange", () => this.updateGain());
  }

  // Levels, each 0 to 1: the master, then one for each group on top of it.
  setVolume(value) {
    if (Number.isFinite(value)) this.volume = Math.max(0, Math.min(1, value));
    this.updateGain();
  }
  setLevel(group, value) {
    if (!Object.hasOwn(this.levels, group) || !Number.isFinite(value)) return;
    this.levels[group] = Math.max(0, Math.min(1, value));
    if (!this.mix) return;
    this.mix.levels[group] = this.levels[group];
    this.mix.update(this.context.currentTime);
  }
  setAlertVolume(value) {
    this.setLevel("signals", value);
  }
  setAmbienceVolume(value) {
    this.setLevel("car", value);
  }
  setStreetVolume(value) {
    this.setLevel("street", value);
  }
  setWeatherVolume(value) {
    this.setLevel("weather", value);
  }

  // Mono output (for one-sided hearing): everything is mixed to one channel before the limiter, so
  // a cue panned to one side is heard in both ears.
  setMono(on) {
    this.mono = !!on;
    this.applyMono();
  }
  applyMono() {
    if (!this.master) return;
    try {
      this.master.channelCount = this.mono ? 1 : 2;
      this.master.channelCountMode = this.mono ? "explicit" : "max";
      this.master.channelInterpretation = "speakers";
    } catch {
      // an old implementation may refuse; stereo stays
    }
  }

  updateGain() {
    if (!this.master) return;
    const audible = this.enabled && !document.hidden;
    const gain = audible ? perceivedGain(this.volume) * MASTER_GAIN : 0;
    if (this.activeGain !== gain) {
      this.activeGain = gain;
      this.master.gain.setTargetAtTime(gain, this.context.currentTime, 0.08);
    }
    this.mix?.setWorld(audible && (!this.paused || this.revUntil > this.context.currentTime), this.context.currentTime);
    this.updateDevice();
  }

  // Suspend the device shortly after sound goes off, the drive pauses or the page hides (after the fade, and
  // any tone still ringing), and resume it as soon as sound is wanted again.
  updateDevice() {
    const c = this.context;
    if (!c || typeof c.suspend !== "function") return;
    const awake = this.enabled && !document.hidden;
    if (awake && !this.paused) {
      this.wake();
      return;
    }
    if (c.state !== "running" || this.suspendTimer) return;
    const ringing = awake ? Math.max(0, this.ringUntil - c.currentTime) * 1000 : 0;
    this.suspendTimer = setTimeout(() => {
      this.suspendTimer = null;
      if (this.context !== c || c.state !== "running") return;
      const on = this.enabled && !document.hidden;
      if (on && !this.paused) return;
      if (on && this.ringUntil > c.currentTime) return this.updateDevice();
      this.suspended = true;
      c.suspend().catch?.(() => {});
    }, SUSPEND_AFTER_MS + ringing);
  }
  wake() {
    const c = this.context;
    clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    if (this.suspended && c.state === "suspended") c.resume?.().catch?.(() => {});
    this.suspended = false;
  }

  // The system can stop the device under us (a phone call, a Bluetooth switch, iOS "interrupted").
  // Resume when we can; if it stays stopped, offer to resume by hand.
  deviceStateChanged() {
    const c = this.context;
    if (!c || !this.enabled || document.hidden || this.suspended || c.state === "running" || c.state === "closed")
      return;
    Promise.resolve(c.resume?.())
      .catch(() => {})
      .then(() => {
        if (this.context !== c || !this.enabled || c.state === "running" || this.suspended) return;
        this.enabled = false;
        this.label.textContent = "Resume sound";
        this.button.title = "The system paused audio. Select to resume.";
        this.button.setAttribute("aria-pressed", "false");
        this.updateGain();
      });
  }

  create() {
    const Context = window.AudioContext || window.webkitAudioContext;
    if (!Context) throw new Error("Audio is unavailable in this browser");
    const c = (this.context = new Context());
    c.onstatechange = () => this.deviceStateChanged();
    const mix = (this.mix = new Mix(c));
    this.master = mix.master;
    Object.assign(mix.levels, this.levels);
    this.applyMono();
    const loop = (buffer, from = 0) => {
      const source = c.createBufferSource();
      source.buffer = buffer;
      source.loop = true;
      source.start(0, from);
      return source;
    };
    // One noise, played from two places in it, and one slow wander feed every voice.
    const hiss = bufferOf(c, noiseSamples(c.sampleRate), c.sampleRate),
      noise = loop(hiss),
      deep = loop(hiss, 1.7),
      wander = loop(bufferOf(c, [wanderSamples(8000)], 8000));
    this.bank = new SoundBank(c);
    this.shots = {
      car: new Shots(c, mix.car, 4),
      street: new Shots(c, mix.street, 5),
      weather: new Shots(c, mix.weather, 3),
      signals: new Shots(c, mix.signals, 4),
      cues: new Shots(c, mix.signals, 1), // (one at a time: a new tone hushes the last)
    };
    this.engine = new EngineVoice(c, mix.car, noise, wander);
    this.road = new RoadVoice(c, mix.car, noise, deep, wander, this.bank);
    const waves = new Map();
    const wave = (kind) => {
      if (!waves.has(kind)) {
        const { real, imag } = TRAFFIC_WAVES[kind]();
        waves.set(kind, c.createPeriodicWave(real, imag));
      }
      return waves.get(kind);
    };
    this.street = NO_SCENE.vehicles.map(() => new VehicleVoice(c, mix.street, noise, wave));
    this.nature = new NatureVoice(c, mix.weather, noise, wander, this.bank, this.shots.weather);
    // the parking sensor's continuous tone, for a gap under 0.4 m
    const sensor = c.createOscillator(),
      sensorLevel = c.createGain();
    sensor.frequency.value = 988;
    sensorLevel.gain.value = 0;
    sensor.connect(sensorLevel);
    sensor.start();
    this.sensorTone = { oscillator: sensor, level: sensorLevel, plug: new Plug(sensorLevel, mix.signals) };
    this.sirenTone = this.createSiren(c, mix.signals);
    this.lastT = null;
  }

  // An emergency vehicle's siren: a softened square wave whose pitch a slow triangle sweeps up and down in
  // the audio thread, so it glides whatever the frame rate, through a filter that dulls it far off.
  createSiren(c, output) {
    const oscillator = c.createOscillator(),
      sweep = c.createOscillator(),
      depth = c.createGain(),
      band = steady(c.createBiquadFilter()),
      air = steady(c.createBiquadFilter()),
      level = c.createGain(),
      pan = c.createStereoPanner?.() ?? null;
    const odd = Float32Array.from({ length: 12 }, (_, k) => (k % 2 ? 1 / k ** 1.25 : 0));
    oscillator.setPeriodicWave?.(c.createPeriodicWave(new Float32Array(12), odd));
    oscillator.frequency.value = 1000;
    sweep.type = "triangle";
    sweep.frequency.value = 0.25;
    depth.gain.value = 340;
    band.type = "bandpass";
    band.frequency.value = 1150;
    band.Q.value = 0.6;
    air.type = "lowpass";
    air.frequency.value = 1500;
    level.gain.value = 0;
    sweep.connect(depth);
    depth.connect(oscillator.frequency);
    oscillator.connect(band);
    band.connect(air);
    air.connect(level);
    if (pan) level.connect(pan);
    oscillator.start();
    sweep.start();
    return {
      oscillator,
      sweep,
      level,
      pan,
      plug: new Plug(pan ?? level, output, 2),
      dials: {
        level: new Dial(level.gain, 0.12),
        pitch: new Dial(oscillator.frequency, 0.12),
        depth: new Dial(depth.gain, 0.12),
        rate: new Dial(sweep.frequency, 0.25),
        air: new Dial(air.frequency, 0.12),
        pan: pan && new Dial(pan.pan, 0.1),
      },
    };
  }

  async toggle() {
    if (this.button.disabled) return;
    this.button.disabled = true;
    try {
      if (this.enabled) this.enabled = false;
      else {
        const starting = !this.context;
        if (starting) this.create();
        clearTimeout(this.suspendTimer);
        this.suspendTimer = null;
        this.suspended = false;
        if (this.context.state !== "running") await this.context.resume();
        if (this.context.state !== "running") throw new Error("The audio device did not start");
        if (starting) this.bank.warm(WARM);
        this.enabled = true;
        this.lastStrike = this.lastRing = null;
      }
      this.button.title = "";
      this.label.textContent = this.enabled ? "Sound on" : "Sound off";
      this.button.setAttribute("aria-pressed", String(this.enabled));
      this.updateGain();
      this.onToggle?.(this.enabled);
    } catch (err) {
      const context = this.context;
      if (context) context.onstatechange = null;
      this.enabled = false;
      this.context = this.master = this.mix = null;
      this.bank = this.shots = this.engine = this.road = this.street = this.nature = null;
      this.sensorTone = this.sirenTone = null;
      this.activeGain = 0;
      this.ringUntil = this.revUntil = 0;
      clearTimeout(this.suspendTimer);
      this.suspendTimer = null;
      if (context && context.state !== "closed") void context.close().catch(() => {});
      this.label.textContent = "Retry sound";
      this.button.title = err.message;
      this.button.setAttribute("aria-pressed", "false");
    } finally {
      this.button.disabled = false;
    }
  }

  // Whether a sound asked for now would be heard.
  get live() {
    return this.activeGain > 0 && this.context?.state === "running";
  }

  // Once a frame. `scene` is what there is to hear (ui/audio-scene.js SoundScene), with `throttle` (0 to 1),
  // `rearGap` the parking sensor's gap in metres (null: nothing behind, undefined: no sensor) and `traffic`,
  // the vehicles within earshot.
  update(ego, weather, paused, hood, scene = NO_SCENE) {
    this.paused = paused;
    this.scene = scene;
    this.updateGain();
    const c = this.context;
    if (!this.enabled || document.hidden || c?.state !== "running") return this.setSensorTone(false);
    const t = c.currentTime;
    if (paused && t > this.revUntil) {
      this.setSensorTone(false);
      this.lastT = null;
      return;
    }
    const dt = this.lastT === null ? 0 : t - this.lastT,
      inside = hood ? 1 : 0;
    this.lastT = t;
    if (ego.spec !== this.spec) {
      this.spec = ego.spec;
      const engine = engineOf(ego.spec);
      if (engine !== this.drive.engine) this.drive.use(engine);
      this.bank.warm([engine.horn]);
    }
    const revving = t < this.revUntil - 0.7;
    this.drive.step(dt, ego.v, engineLoad(ego), revving ? 1 : scene.throttle);
    this.engine.update(this.drive, Math.abs(ego.v) || 0, inside, t);
    this.road.update(ego, weather, inside, t);
    const snow = weather === "snow" ? 1 : 0,
      wet = weather === "rain" ? 1 : weather === "fog" ? 0.3 : 0;
    for (let i = 0; i < this.street.length; i++) this.street[i].update(scene.vehicles[i], wet, snow, t);
    this.nature.update(scene, weather, inside, t);
    const mix = this.mix;
    mix.speaking = !!this.voiceSpeaking;
    mix.siren = this.sirenLevel;
    mix.inside = inside;
    mix.snow = snow;
    mix.update(t);
    if (paused) return;
    for (let i = 0; i < scene.eventCount; i++) this.happen(scene.events[i], inside);
    this.wipe(scene.wiper, inside);
    this.ringCrossing(scene.crossing, scene.t);
    this.reverse(ego, scene, t);
  }

  // One thing that happened in the scene.
  happen(event, inside) {
    const sound = EVENT_SOUNDS[event.name];
    if (!sound) return;
    const [name, level, reach] = sound;
    if (reach) this.shots.street.play(this.bank.get(name), level * event.level * falloff(event.distance, reach), event);
    else {
      const rate = event.name === "rails" ? 1.35 : 1.12 - 0.24 * event.level;
      this.shots.car.play(this.bank.get(name), level * event.level * (0.75 + 0.25 * inside), {
        pan: event.pan,
        rate,
        keep: 0.3,
      });
    }
  }

  // The wipers: a stroke up the glass and a stroke down, heard from the seat.
  wipe(sweep, inside) {
    const before = this.lastSweep ?? 0;
    this.lastSweep = sweep;
    if (inside && ((before < 0.05 && sweep >= 0.05) || (before > 0.95 && sweep <= 0.95)))
      this.shots.car.play(this.bank.get("wiper"), 0.1, { rate: before < 0.5 ? 1.05 : 0.97 });
  }

  // A level crossing's bell, struck about twice a second while its lamps flash.
  ringCrossing(crossing, t) {
    const strike = crossing.distance < Infinity ? Math.floor(t / 0.52) : null;
    if (strike !== null && strike !== this.lastRing)
      this.shots.signals.play(this.bank.get("crossing"), 0.28 * falloff(crossing.distance, 170) ** 0.7, crossing);
    this.lastRing = strike;
  }

  // The parking sensor, or without one the slow reversing beeper.
  reverse(ego, scene, t) {
    const back = reversing(ego),
      interval = scene.rearGap === undefined || !back ? null : parkingInterval(scene.rearGap);
    this.sensorGap = interval == null ? null : scene.rearGap;
    this.setSensorTone(interval === 0);
    if (!back) {
      this.nextReverseBeep = this.nextSensorBeep = 0;
    } else if (interval == null) {
      this.nextSensorBeep = 0;
      if (t < this.nextReverseBeep) return;
      this.nextReverseBeep = t + REVERSE_BEEP_S;
      this.shots.signals.play(this.bank.get("reverse"), 0.055);
    } else {
      this.nextReverseBeep = 0;
      if (interval === 0 || t < this.nextSensorBeep) return;
      this.nextSensorBeep = t + interval;
      this.shots.signals.play(this.bank.get("sensor"), 0.1);
    }
  }

  setSensorTone(on) {
    if (!this.sensorTone || !this.context) return;
    this.sensorTone.plug.set(on, this.context.currentTime);
    if (this.sensorTone.on === on) return;
    this.sensorTone.on = on;
    this.sensorTone.level.gain.setTargetAtTime(on ? 0.035 : 0, this.context.currentTime, 0.02);
  }

  // The siren of the nearest emergency vehicle `distance` m away (Infinity: none) at sim time `t`: a wail
  // up and down every 4 s, a fast yelp within 60 m, louder and clearer as it nears.
  siren(distance, t, paused) {
    if (!this.enabled || this.context?.state !== "running") return;
    const now = this.context.currentTime,
      d = this.sirenTone.dials,
      near = Number.isFinite(distance) && !paused;
    const share = near ? Math.max(0, 1 - distance / 260) : 0;
    this.sirenLevel = share ** 2;
    d.level.to(0.14 * share ** 2, now);
    this.sirenTone.plug.set(share > 0, now);
    if (!near) {
      if (!Number.isFinite(distance)) this.sirenRange.reset();
      return;
    }
    // (higher as it closes in, lower once it has passed; a fire truck's is the deeper)
    const shift = dopplerRatio(this.sirenRange.update(distance, t)),
      { siren } = this.scene,
      deep = siren.kind === "fire_truck" ? 0.82 : 1;
    d.pitch.to(1000 * shift * deep, now);
    d.depth.to((distance < 60 ? 300 : 350) * shift * deep, now);
    d.rate.to(distance < 60 ? 2.6 : 0.25, now);
    d.air.to(700 + 3600 * share ** 2, now);
    d.pan?.to(Number.isFinite(siren.distance) ? siren.pan : 0, now);
  }

  // A streetcar's or a train's gong `distance` m away while it rings (Infinity: none): a double strike every
  // 1.6 s, or now and then where a crossing's own bell is ringing already.
  gong(distance, t, paused) {
    if (!Number.isFinite(distance)) {
      this.lastStrike = null;
      return;
    }
    if (paused || distance >= 250 || !this.live) return;
    const strike = Math.floor(t / (this.scene.crossing.distance < Infinity ? 6.4 : 1.6));
    if (strike === this.lastStrike) return;
    this.lastStrike = strike;
    this.shots.signals.play(this.bank.get("gong"), 0.2 * (1 - distance / 250) ** 1.5, {
      pan: this.scene.gong.pan,
      keep: 2.5,
    });
  }

  // The indicator relay: a click as the lamp lights and a softer clack as it goes out, from the indicated
  // side. Left on, as at a long red light, it settles to half as loud.
  tick(side = null) {
    if (!this.live) return;
    const now = this.context.currentTime;
    this.ticks = now - (this.lastTick ?? -Infinity) < 2 ? this.ticks + 1 : 0;
    this.lastTick = now;
    this.shots.signals.play(this.bank.get("tick"), 0.3 * this.settled, { pan: indicatorPan(side) });
  }
  tock(side = null) {
    if (this.live) this.shots.signals.play(this.bank.get("tock"), 0.22 * this.settled, { pan: indicatorPan(side) });
  }
  get settled() {
    return 0.5 + 0.5 * Math.exp(-Math.max(0, this.ticks - 3) / 4);
  }

  // One of the player's tones, if its turn has come (ui/audio-mix.js CUES). It is heard while paused too, so
  // the device is woken for it. Whether it sounded.
  cue(name, { pan = 0, delay = 0 } = {}) {
    const c = this.context;
    if (!this.enabled || document.hidden || !c || !(this.activeGain > 0)) return false;
    if (c.state !== "running" && !this.suspended) return false;
    if (!this.gate.allow(name, c.currentTime)) return false;
    if (c.state !== "running") this.wake();
    const buffer = this.bank.get(name);
    this.shots.cues.play(buffer, CUE_LEVELS[name], { pan, delay, keep: Infinity });
    this.ringUntil = Math.max(this.ringUntil, c.currentTime + delay + buffer.duration);
    if (this.paused) this.updateDevice();
    return true;
  }
  // Autopilot taking over (rising) or handing back (falling).
  handover(on) {
    return this.cue(on ? "autopilotOn" : "autopilotOff");
  }
  // A drive's arrival: three rising notes, and a fuller close for one without an incident.
  arrival(clean = false) {
    return this.cue(clean ? "finish" : "arrival");
  }
  // Something went wrong: two low notes, after the crash if there was one.
  incident(delay = 0) {
    return this.cue("incident", { delay });
  }
  // The road asks for something: one soft note.
  notice() {
    return this.cue("notice");
  }
  // A new speed limit, higher or lower.
  limit(up) {
    return this.cue(up ? "limitUp" : "limitDown");
  }
  // A turn is coming up (ui/hud-extras.js decides when), from the side it goes.
  turnChime() {
    return this.cue("turn", { pan: indicatorPan(this.nextTurn) * 0.7 });
  }
  // Over the speed limit.
  chime() {
    return this.cue("speeding");
  }

  // Photo mode's shutter.
  shutter() {
    const c = this.context;
    if (!this.enabled || !(this.activeGain > 0) || !c) return;
    if (this.suspended) this.wake();
    this.shots.signals.play(this.bank.get("shutter"), 0.16);
    this.ringUntil = Math.max(this.ringUntil, c.currentTime + 0.3);
  }
  // A short sample of the signals and the car, to set the volumes by ear.
  test() {
    if (!this.activeGain) return false;
    this.gate = new CueGate();
    if (!this.cue("speeding")) return false;
    this.revUntil = this.context.currentTime + 1.6;
    this.ringUntil = Math.max(this.ringUntil, this.revUntil);
    this.updateGain();
    return true;
  }
  horn() {
    if (this.live) this.shots.signals.play(this.bank.get(this.drive.engine.horn), 0.5);
  }
  // Voice guidance started or stopped speaking: everything else ducks under it.
  setVoiceDuck(on) {
    this.voiceSpeaking = !!on;
  }
  // A crash for a collision (`strength` 1) or a knock for a kerb strike (smaller).
  impact(strength = 1) {
    if (!this.live) return;
    const s = Math.max(0.1, Math.min(1, Number(strength) || 0));
    this.shots.signals.play(this.bank.get(s > 0.6 ? "crash" : "knock"), 1.1 * s, { keep: 1.5 });
  }
}

// The speeding chime's state: it sounds once on going more than 10% (and 1 m/s) over the limit while
// driving by hand, and re-arms only after dropping back under the limit.
export class SpeedingCue {
  constructor() {
    this.over = false;
  }
  // Whether to chime now, for speed `v` and limit `limit` (both m/s).
  check(v, limit, manual = true) {
    const speed = Number.isFinite(v) ? Math.abs(v) : 0;
    if (!manual || !(limit > 0)) {
      this.over = false;
      return false;
    }
    if (this.over) {
      if (speed <= limit) this.over = false;
      return false;
    }
    if (speed > limit * 1.1 && speed > limit + 1) {
      this.over = true;
      return true;
    }
    return false;
  }
}
