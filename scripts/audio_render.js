// The page half of scripts/audio_render.py: play a drive's sound into memory instead of a device, frame by
// frame, then measure it and draw it. It is loaded into the running app and works on any version of it.
(() => {
  const RATE = 48000,
    FPS = 60,
    LIVE = window.AudioContext;
  const STEMS = ["car", "street", "weather", "signals"];
  const COLORS = { car: "#e8a33d", street: "#6db3f2", weather: "#7ccf8a", signals: "#f07f9f", all: "#ffffff" };

  // ---- a device that renders to memory and lets the page do one frame's work every 1/60 s ----
  function offline(seconds, channels = 2) {
    const c = new OfflineAudioContext({
      numberOfChannels: channels,
      length: Math.ceil(seconds * RATE),
      sampleRate: RATE,
    });
    const render = {
      start: c.startRendering.bind(c),
      suspend: c.suspend.bind(c),
      resume: c.resume.bind(c),
    };
    const made = { total: 0, kinds: {} };
    for (
      let proto = Object.getPrototypeOf(c);
      proto && proto !== EventTarget.prototype;
      proto = Object.getPrototypeOf(proto)
    )
      for (const name of Object.getOwnPropertyNames(proto)) {
        if (!name.startsWith("create") || Object.hasOwn(c, name)) continue;
        const make = c[name].bind(c);
        c[name] = (...args) => {
          made.total++;
          made.kinds[name.slice(6)] = (made.kinds[name.slice(6)] ?? 0) + 1;
          return make(...args);
        };
      }
    Object.defineProperty(c, "state", { get: () => "running" });
    c.resume = c.suspend = c.close = async () => {};
    return { c, render, made };
  }
  async function frames(render, count, step) {
    const next = (i) =>
      render.suspend(i / FPS).then(() => {
        try {
          step(i);
        } catch (error) {
          (window.__renderErrors ??= []).push(String(error?.stack || error));
        }
        if (i + 1 < count) next(i + 1);
        return render.resume();
      });
    step(0);
    if (count > 1) next(1);
    return render.start();
  }

  // Run the app for `seconds` with its sound on, calling `script(app, t, pedals)` before each frame.
  async function drive({ seconds, script = null, setup = null }) {
    const app = window.__jev,
      audio = app.audio;
    const { c, render, made } = offline(seconds, 10);
    window.AudioContext = new Proxy(LIVE, { construct: () => c });
    // (the app's own frames stop, or the world would run on between the ones asked for here)
    window.requestAnimationFrame = () => 0;
    await new Promise((resolve) => setTimeout(resolve, 100));
    const pedals = { steer: 0, throttle: 0, brake: 0, hardBrake: false };
    app.input.addSource({ kind: "render", state: pedals, poll: () => pedals });
    if (setup) await setup(app, pedals);
    await audio.toggle();
    window.AudioContext = LIVE;
    if (!audio.enabled) throw new Error(`Sound did not start: ${audio.button.title}`);
    const ends = audio.mix?.ends ?? { car: audio.ambience, signals: audio.alerts };
    c.destination.channelInterpretation = "discrete";
    const merge = c.createChannelMerger(10);
    merge.connect(c.destination);
    STEMS.forEach((name, i) => {
      if (!ends[name]) return;
      const both = c.createGain(),
        split = c.createChannelSplitter(2);
      both.channelCount = 2;
      both.channelCountMode = "explicit";
      ends[name].connect(both);
      both.connect(split);
      split.connect(merge, 0, 2 + i * 2);
      split.connect(merge, 1, 3 + i * 2);
    });
    // what was played when, for the picture's labels
    const events = [];
    const mark = (name, stem = "signals") => events.push({ t: c.currentTime, name, stem });
    if (audio.shots)
      for (const [bus, shots] of Object.entries(audio.shots)) {
        const stem = bus === "cues" ? "signals" : bus;
        const play = shots.play;
        shots.play = function (buffer, ...rest) {
          const channel = play.call(this, buffer, ...rest);
          if (channel) for (const [name, known] of audio.bank.buffers) if (known === buffer) mark(name, stem);
          return channel;
        };
      }
    else
      for (const name of ["chime", "handover", "arrival", "turnChime", "horn", "impact", "tick", "tock"]) {
        const play = audio[name];
        if (!play) continue;
        audio[name] = (...args) => {
          mark(name);
          return play.apply(audio, args);
        };
      }
    let spent = 0,
      worst = 0,
      slowest = "";
    const timed = (object, name) => {
      const run = object[name];
      object[name] = function (...args) {
        const from = performance.now(),
          result = run.apply(this, args),
          ms = performance.now() - from;
        spent += ms;
        if (ms > worst)
          slowest = `${name} at ${c.currentTime.toFixed(2)} s, ${audio.bank?.buffers.size ?? 0} sounds made`;
        worst = Math.max(worst, ms);
        return result;
      };
    };
    timed(audio, "update");
    timed(app.assists, "soundScene");
    // (nothing is drawn: only the camera's place is needed, to know left from right)
    app.view.render = () => app.view.camera.updateMatrixWorld();
    app.minimap.draw = () => {};
    const began = performance.now(),
      atStart = made.total,
      speeds = [],
      count = Math.floor(seconds * FPS);
    let notices = 0;
    const badge = app.hud.showBadge;
    app.hud.showBadge = function (...args) {
      notices++;
      return badge.apply(this, args);
    };
    const buffer = await frames(render, count, (i) => {
      script?.(app, i / FPS, pedals);
      app.advance(1 / FPS, FPS);
      if (i % 6 === 0) speeds.push(app.world.ego.v * 3.6);
    });
    const result = {
      seconds,
      events,
      speeds,
      notices,
      created: { start: atStart, during: made.total - atStart, kinds: made.kinds },
      page_ms: { mean: spent / count, worst, slowest },
      run_in_s: Math.round((performance.now() - began) / 1000),
      finished: app.drive?.finished ?? null,
      incidents: app.drive?.incidents?.map((i) => i.type) ?? [],
      errors: window.__renderErrors ?? [],
    };
    app.__rendered = { buffer, result };
    return result;
  }

  // How long the audio thread needs for one second of this moment, held still: all of it, each group alone, and
  // all of it while the car speeds up and slows down. Then what a frame costs the page and allocates.
  async function cost(seconds = 20) {
    const app = window.__jev,
      audio = app.audio,
      hood = app.view.mode === "hood",
      scene = app.assists.soundScene(app.world, 0.3);
    const frame = (ego = app.world.ego) => audio.update(ego, app.world.weather, false, hood, scene);
    const time = async (alone = null, moving = false) => {
      const { c, render } = offline(seconds);
      window.AudioContext = new Proxy(LIVE, { construct: () => c });
      audio.context = null;
      audio.enabled = false;
      audio.activeGain = 0;
      await audio.toggle();
      window.AudioContext = LIVE;
      if (!audio.enabled) throw new Error(`Sound did not start: ${audio.button.title}`);
      for (const name of STEMS) if (alone && name !== alone) audio.mix.ends[name].disconnect();
      for (let i = 0; i < 3; i++) frame();
      const from = performance.now();
      let buffer;
      if (moving) {
        const { spec, psi, x, y } = app.world.ego,
          ego = { spec, psi, x, y, v: 0, ax: 0 };
        buffer = await frames(render, seconds * FPS, (i) => {
          ego.v = 11 + 5 * Math.sin(i / 100);
          ego.ax = 3 * Math.cos(i / 100);
          frame(ego);
        });
      } else buffer = await render.start();
      const ms = round1((performance.now() - from) / seconds);
      if (!alone && !peakOf([buffer.getChannelData(0), buffer.getChannelData(1)]))
        throw new Error("The full mix was silent during the audio cost measurement");
      return ms;
    };
    await time(); // (once to warm up)
    const audio_ms = { all: await time(), moving: await time(null, true) };
    if (audio.mix) for (const name of [...STEMS, "none"]) audio_ms[name] = await time(name);
    await time();
    let bytes = null,
      page_us = null;
    if (window.gc && performance.memory) {
      const both = () => {
        app.assists.soundScene(app.world, 0.3);
        frame();
      };
      for (let i = 0; i < 3000; i++) both();
      window.gc();
      const before = performance.memory.usedJSHeapSize,
        start = performance.now();
      for (let i = 0; i < 4000; i++) both();
      page_us = ((performance.now() - start) * 1000) / 4000;
      bytes = (performance.memory.usedJSHeapSize - before) / 4000;
    }
    return { audio_ms_per_s: audio_ms, page_us_per_frame: page_us, bytes_per_frame: bytes };
  }

  // ---- measuring ----
  function kWeighted(x) {
    const out = new Float32Array(x.length);
    let a1 = 0,
      a2 = 0,
      b1 = 0,
      b2 = 0;
    for (let i = 0; i < x.length; i++) {
      const w = x[i] + 1.69065929318241 * a1 - 0.73248077421585 * a2,
        y = 1.53512485958697 * w - 2.69169618940638 * a1 + 1.19839281085285 * a2;
      a2 = a1;
      a1 = w;
      const u = y + 1.99004745483398 * b1 - 0.99007225036621 * b2;
      out[i] = u - 2 * b1 + b2;
      b2 = b1;
      b1 = u;
    }
    return out;
  }
  const lufs = (power) => (power > 1e-10 ? -0.691 + 10 * Math.log10(power) : -100);
  // Loudness (ITU-R BS.1770): each 400 ms, every 100 ms, and the whole with its two gates.
  const HOP = RATE / 10,
    SPAN = HOP * 4;
  function loudness(channels) {
    const weighted = channels.map(kWeighted),
      blocks = [];
    for (let at = 0; at + SPAN <= weighted[0].length; at += HOP) {
      let sum = 0;
      for (const w of weighted) for (let i = at; i < at + SPAN; i++) sum += w[i] * w[i];
      blocks.push(sum / SPAN);
    }
    const mean = (list) => list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
    const loud = blocks.filter((p) => lufs(p) > -70);
    const gate = lufs(mean(loud)) - 10;
    return {
      blocks: blocks.map(lufs),
      whole: lufs(mean(loud.filter((p) => lufs(p) > gate))),
      loudest: Math.max(-100, ...blocks.map(lufs)),
    };
  }
  function fft(re, im) {
    const n = re.length;
    for (let i = 1, j = 0; i < n; i++) {
      let bit = n >> 1;
      for (; j & bit; bit >>= 1) j ^= bit;
      j ^= bit;
      if (i < j) {
        [re[i], re[j]] = [re[j], re[i]];
        [im[i], im[j]] = [im[j], im[i]];
      }
    }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2,
        angle = (-2 * Math.PI) / size;
      for (let k = 0; k < half; k++) {
        const wr = Math.cos(angle * k),
          wi = Math.sin(angle * k);
        for (let i = k; i < n; i += size) {
          const j = i + half,
            tr = re[j] * wr - im[j] * wi,
            ti = re[j] * wi + im[j] * wr;
          re[j] = re[i] - tr;
          im[j] = im[i] - ti;
          re[i] += tr;
          im[i] += ti;
        }
      }
    }
  }
  // Power spectra of `x`, `columns` of them across its length.
  function spectra(x, columns, size = 4096) {
    const window_ = Float32Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / size)),
      out = [];
    for (let c = 0; c < columns; c++) {
      const at = Math.round(((c + 0.5) / columns) * x.length - size / 2),
        re = new Float32Array(size),
        im = new Float32Array(size);
      for (let i = 0; i < size; i++) re[i] = (x[at + i] ?? 0) * window_[i];
      fft(re, im);
      const power = new Float32Array(size / 2);
      for (let k = 0; k < size / 2; k++) power[k] = (re[k] ** 2 + im[k] ** 2) * (4 / size) ** 2;
      out.push(power);
    }
    return out;
  }
  const BANDS = [31, 63, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  function bands(x) {
    const list = spectra(x, Math.max(8, Math.min(400, Math.round(x.length / 4096)))),
      hz = RATE / 4096;
    return BANDS.map((f) => {
      let sum = 0;
      for (const p of list)
        for (let k = Math.ceil(f / Math.SQRT2 / hz); k < (f * Math.SQRT2) / hz && k < 2048; k++) sum += p[k];
      return Math.round(10 * Math.log10(sum / list.length + 1e-12) * 10) / 10;
    });
  }
  // Clicks: samples whose third difference stands far above the 10 ms about them.
  function clicks(x) {
    const n = x.length,
      d = new Float32Array(n),
      block = 480,
      out = [];
    for (let i = 3; i < n; i++) d[i] = x[i] - 3 * x[i - 1] + 3 * x[i - 2] - x[i - 3];
    const rms = new Float32Array(Math.ceil(n / block));
    for (let b = 0; b < rms.length; b++) {
      let sum = 0;
      for (let i = b * block; i < Math.min(n, (b + 1) * block); i++) sum += d[i] * d[i];
      rms[b] = Math.sqrt(sum / block);
    }
    for (let b = 1; b < rms.length - 1; b++) {
      const around = Math.min(rms[b - 1], rms[b + 1]) + 2e-5;
      let top = 0,
        at = 0;
      for (let i = b * block; i < (b + 1) * block; i++)
        if (Math.abs(d[i]) > top) {
          top = Math.abs(d[i]);
          at = i;
        }
      if (top > 12 * around && top > 0.004)
        out.push({ t: Math.round((at / RATE) * 1000) / 1000, size: Math.round(top * 1e4) / 1e4 });
    }
    return out;
  }
  const peakOf = (channels) => {
    let top = 0;
    for (const x of channels) for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) > top) top = Math.abs(x[i]);
    return top;
  };
  const db = (v) => Math.round((v > 0 ? 20 * Math.log10(v) : -120) * 10) / 10;
  const round1 = (v) => Math.round(v * 10) / 10;

  // ---- drawing ----
  const RAMP = [
    [0, 8, 10, 26],
    [0.25, 58, 24, 104],
    [0.5, 158, 48, 108],
    [0.75, 238, 122, 62],
    [1, 252, 240, 176],
  ];
  function color(u) {
    const v = Math.max(0, Math.min(1, u));
    let i = 1;
    while (i < RAMP.length - 1 && v > RAMP[i][0]) i++;
    const a = RAMP[i - 1],
      b = RAMP[i],
      f = (v - a[0]) / (b[0] - a[0]);
    return [1, 2, 3].map((k) => a[k] + (b[k] - a[k]) * f);
  }
  const LOW = 40,
    HIGH = 14000;
  function spectrogram(g, x, box, floor = -92, top = -28) {
    const [left, up, width, height] = box,
      image = g.createImageData(width, height),
      list = spectra(x, width),
      hz = RATE / 4096;
    for (let col = 0; col < width; col++)
      for (let row = 0; row < height; row++) {
        const f0 = LOW * (HIGH / LOW) ** (1 - (row + 1) / height),
          f1 = LOW * (HIGH / LOW) ** (1 - row / height),
          from = Math.max(1, Math.floor(f0 / hz)),
          to = Math.max(from, Math.floor(f1 / hz));
        let p = 0;
        for (let k = from; k <= to; k++) p = Math.max(p, list[col][k]);
        const [r, gg, b] = color((10 * Math.log10(p + 1e-14) - floor) / (top - floor)),
          at = (row * width + col) * 4;
        image.data.set([r, gg, b, 255], at);
      }
    g.putImageData(image, left, up);
    g.strokeStyle = "rgba(255,255,255,.35)";
    g.strokeRect(left - 0.5, up - 0.5, width + 1, height + 1);
  }
  const frequencyAxis = (g, [left, up, , height], list = [100, 1000, 10000]) => {
    g.fillStyle = "#c9ced6";
    g.textAlign = "right";
    for (const f of list) {
      const y = up + height * (1 - Math.log(f / LOW) / Math.log(HIGH / LOW));
      g.fillText(f >= 1000 ? `${f / 1000}k` : f, left - 5, y + 4);
      g.fillRect(left - 3, y, 3, 1);
    }
    g.textAlign = "left";
  };
  function sheet(width, height, title) {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const g = canvas.getContext("2d");
    g.fillStyle = "#15181e";
    g.fillRect(0, 0, width, height);
    g.fillStyle = "#fff";
    g.font = "600 17px sans-serif";
    g.fillText(title, 14, 24);
    g.font = "12px sans-serif";
    return { canvas, g };
  }

  // The last drive, measured, with a picture: its spectrogram, what played, and each group's loudness.
  function report(title) {
    const { buffer, result } = window.__jev.__rendered,
      data = (i) => buffer.getChannelData(i),
      out = [data(0), data(1)],
      whole = loudness(out);
    const stems = {};
    STEMS.forEach((name, i) => {
      const pair = [data(2 + i * 2), data(3 + i * 2)],
        l = loudness(pair);
      if (l.loudest <= -99) return;
      stems[name] = {
        whole: round1(l.whole),
        loudest: round1(l.loudest),
        peak: db(peakOf(pair)),
        bands: bands(pair[0]),
        clicks: clicks(pair[0]).concat(clicks(pair[1])),
        blocks: l.blocks,
      };
    });
    const peak = peakOf(out);
    let over = 0;
    for (const x of out) for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) >= 0.97) over++;
    const { canvas, g } = sheet(1400, 640, title);
    const box = [56, 74, 1320, 330];
    const mono = new Float32Array(buffer.length);
    for (let i = 0; i < mono.length; i++) mono[i] = (out[0][i] + out[1][i]) / 2;
    spectrogram(g, mono, box);
    frequencyAxis(g, box, [50, 100, 200, 500, 1000, 2000, 5000, 10000]);
    const x = (t) => box[0] + (t / result.seconds) * box[2];
    const lanes = [0, 0, 0],
      last = {};
    g.font = "11px sans-serif";
    for (const ev of result.events) {
      if (ev.t - (last[ev.name] ?? -9) < 1.6) {
        last[ev.name] = ev.t;
        continue;
      }
      last[ev.name] = ev.t;
      const at = x(ev.t),
        lane = lanes.findIndex((end) => at > end);
      if (lane < 0) continue;
      g.fillStyle = "#dfe5ee";
      g.fillText(ev.name, at, 42 + lane * 12);
      g.fillRect(at, 72, 1, 4);
      lanes[lane] = at + g.measureText(ev.name).width + 6;
    }
    const plot = [56, 440, 1320, 170],
      y = (l) => plot[1] + plot[3] * (1 - (Math.max(-66, Math.min(-8, l)) + 66) / 58);
    g.strokeStyle = "rgba(255,255,255,.35)";
    g.strokeRect(plot[0] - 0.5, plot[1] - 0.5, plot[2] + 1, plot[3] + 1);
    g.fillStyle = "#c9ced6";
    for (const l of [-60, -50, -40, -30, -20, -10]) {
      g.fillText(l, 30, y(l) + 4);
      g.fillStyle = "rgba(255,255,255,.12)";
      g.fillRect(plot[0], y(l), plot[2], 1);
      g.fillStyle = "#c9ced6";
    }
    const line = (blocks, style, wide = 1.4) => {
      g.strokeStyle = style;
      g.lineWidth = wide;
      g.beginPath();
      blocks.forEach((l, i) => g[i ? "lineTo" : "moveTo"](x((i + 2) / 10), y(l)));
      g.stroke();
    };
    line(whole.blocks, COLORS.all, 2);
    for (const [name, stem] of Object.entries(stems)) line(stem.blocks, COLORS[name]);
    g.strokeStyle = "#9aa3af";
    g.setLineDash([4, 4]);
    g.beginPath();
    result.speeds.forEach((v, i) => g[i ? "lineTo" : "moveTo"](x(i / 10), plot[1] + plot[3] * (1 - Math.abs(v) / 100)));
    g.stroke();
    g.setLineDash([]);
    let at = 56;
    g.font = "12px sans-serif";
    for (const [name, text] of [
      ["all", "what is heard"],
      ...Object.keys(stems).map((s) => [s, s]),
      ["speed", "speed (0 to 100 km/h)"],
    ]) {
      g.fillStyle = COLORS[name] ?? "#9aa3af";
      g.fillRect(at, 424, 14, 3);
      g.fillText(text, at + 18, 429);
      at += g.measureText(text).width + 40;
    }
    g.fillStyle = "#c9ced6";
    g.fillText("Loudness, LUFS over 0.4 s", at + 10, 429);
    for (let t = 0; t <= result.seconds; t += 5) g.fillText(`${t} s`, x(t) - 8, 626);
    for (const stem of Object.values(stems)) delete stem.blocks;
    return {
      metrics: {
        loudness: round1(whole.whole),
        loudest: round1(whole.loudest),
        peak: db(peak),
        over_ceiling: over,
        bands: bands(mono),
        stems,
        ...result,
        speeds: undefined,
        events: result.events.map((e) => [Math.round(e.t * 100) / 100, e.name, e.stem]),
      },
      picture: canvas.toDataURL("image/jpeg", 0.86),
    };
  }

  function wav() {
    const { buffer } = window.__jev.__rendered,
      n = buffer.length,
      view = new DataView(new ArrayBuffer(44 + n * 4)),
      text = (at, s) => [...s].forEach((ch, i) => view.setUint8(at + i, ch.charCodeAt(0)));
    text(0, "RIFF");
    view.setUint32(4, 36 + n * 4, true);
    text(8, "WAVEfmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 2, true);
    view.setUint32(24, RATE, true);
    view.setUint32(28, RATE * 4, true);
    view.setUint16(32, 4, true);
    view.setUint16(34, 16, true);
    text(36, "data");
    view.setUint32(40, n * 4, true);
    const sides = [buffer.getChannelData(0), buffer.getChannelData(1)];
    for (let i = 0; i < n; i++)
      for (let s = 0; s < 2; s++)
        view.setInt16(44 + i * 4 + s * 2, Math.max(-1, Math.min(1, sides[s][i])) * 32767, true);
    const bytes = new Uint8Array(view.buffer);
    let binary = "";
    for (let i = 0; i < bytes.length; i += 32768) binary += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(binary);
  }

  // ---- one sound at a time ----
  const load = (path) => import(`/js/${path}.js`);
  const strongest = (x) => {
    const [p] = spectra(x.length > 8192 ? x.subarray(0, Math.min(x.length, RATE / 2)) : x, 1);
    let best = 1;
    for (let k = 1; k < p.length; k++) if (p[k] > p[best]) best = k;
    return Math.round((best * RATE) / 4096);
  };
  // Every short sound: its length, peak, edges, loudness and strongest frequency.
  async function sounds() {
    const { SOUNDS, renderSound } = await load("ui/audio-bank"),
      names = Object.keys(SOUNDS),
      cols = 7,
      w = 186,
      hh = 118,
      rows = Math.ceil(names.length / cols);
    const { canvas, g } = sheet(
      cols * w + 30,
      rows * (hh + 26) + 44,
      "Every short sound (40 Hz to 14 kHz, 1.5 s across)",
    );
    const out = {};
    names.forEach((name, i) => {
      const from = performance.now();
      renderSound(name); // (at its own rate, as the app does, to time it)
      const ms = performance.now() - from,
        channels = renderSound(name, RATE),
        x = channels[0],
        preview = new Float32Array(RATE * 1.5),
        length = Math.max(SPAN, Math.ceil(x.length / HOP) * HOP);
      preview.set(x.subarray(0, preview.length));
      const full = channels.map((samples) => {
        if (samples.length === length) return samples;
        const padded = new Float32Array(length);
        padded.set(samples);
        return padded;
      });
      const ends = SOUNDS[name].loop
        ? Math.abs(x[0] - x[x.length - 1])
        : Math.max(Math.abs(x[0]), Math.abs(x[x.length - 1]));
      out[name] = {
        seconds: x.length / RATE,
        peak: db(peakOf(channels)),
        ends: Math.round(ends * 1e4) / 1e4,
        loudest: round1(loudness([full[0], full[1] ?? full[0]]).loudest),
        strongest_hz: strongest(x),
        made_in_ms: round1(ms),
      };
      const box = [16 + (i % cols) * w, 56 + Math.floor(i / cols) * (hh + 26), w - 12, hh];
      spectrogram(g, preview, box, -80, -14);
      g.fillStyle = "#fff";
      g.fillText(name, box[0], box[1] - 5);
    });
    return { metrics: out, picture: canvas.toDataURL("image/jpeg", 0.86) };
  }

  // A voice alone: `build(c, { noise, deep, wander, bank })` returns what to do each frame.
  async function alone(seconds, build) {
    const { noiseSamples, wanderSamples, bufferOf, SoundBank } = await load("ui/audio-bank"),
      { c, render } = offline(seconds),
      loop = (channels, rate, from = 0) => {
        const source = c.createBufferSource();
        source.buffer = bufferOf(c, channels, rate);
        source.loop = true;
        source.start(0, from);
        return source;
      };
    const hiss = noiseSamples(RATE),
      noise = loop(hiss, RATE),
      wander = loop([wanderSamples(8000)], 8000);
    const step = await build(c, { noise, deep: loop(hiss, RATE, 1.7), wander, bank: new SoundBank(c) });
    return frames(render, Math.floor(seconds * FPS), (i) => step(i / FPS, 1 / FPS));
  }
  async function panels(title, list, seconds, floor, top) {
    const cols = 2,
      w = 690,
      hh = 190,
      { canvas, g } = sheet(cols * w + 20, Math.ceil(list.length / cols) * (hh + 34) + 44, title),
      out = {};
    let i = 0;
    for (const [name, build] of list) {
      const buffer = await alone(seconds, build),
        pair = [buffer.getChannelData(0), buffer.getChannelData(buffer.numberOfChannels - 1)],
        l = loudness(pair),
        box = [50 + (i % cols) * w, 62 + Math.floor(i / cols) * (hh + 34), w - 64, hh];
      spectrogram(g, pair[0], box, floor, top);
      frequencyAxis(g, box);
      g.fillStyle = "#fff";
      g.fillText(`${name}   (loudest ${l.loudest.toFixed(1)} LUFS)`, box[0], box[1] - 6);
      out[name] = {
        loudness: round1(l.whole),
        loudest: round1(l.loudest),
        peak: db(peakOf(pair)),
        clicks: clicks(pair[0]),
        bands: bands(pair[0]),
        by_second: l.blocks.filter((_, k) => k % 10 === 0).map(round1),
      };
      i++;
    }
    return { metrics: out, picture: canvas.toDataURL("image/jpeg", 0.86) };
  }
  // The six cars over the same 24 s: idling, pulling away gently, lifting off, flat out, braking to a stop.
  async function engines() {
    const { EngineVoice, Drivetrain, ENGINES, engineLoad, engineOf } = await load("ui/audio-engine"),
      { VEHICLE_MODELS } = await load("sim/vehicle-models");
    const ax = (t, v) =>
      t < 2 ? 0 : t < 9 ? Math.min(1.7, 13 - v) : t < 11 ? -0.7 : t < 16 ? 9 : t < 17 ? -0.9 : v > 0 ? -4 : 0;
    const gears = {};
    const list = VEHICLE_MODELS.map((model) => [
      model.id,
      (c, { noise, wander }) => {
        const voice = new EngineVoice(c, c.destination, noise, wander),
          drive = new Drivetrain(engineOf(model.spec)),
          spec = model.spec;
        let v = 0;
        const log = (gears[model.id] = []);
        return (t, dt) => {
          const most = Math.min(spec.maxAccel, spec.power / spec.mass / Math.max(1, v)),
            a = v <= 0 && t > 17 ? 0 : Math.min(ax(t, v), most);
          v = Math.max(0, v + a * dt);
          const load = engineLoad({ spec, v, ax: a });
          drive.step(dt, v, load, a > 0 ? Math.max(0, load) : 0);
          voice.update(drive, v, 0, t);
          const was = log.at(-1);
          if (!was || was[1] !== drive.gear)
            log.push([round1(t), drive.gear, Math.round(drive.rpm), Math.round(v * 3.6)]);
        };
      },
    ]);
    const result = await panels(
      "The six cars: idle, pull away, hold, lift off (9 s), flat out (11 s), brake to a stop (17 s)",
      list,
      24,
      -100,
      -38,
    );
    for (const id of Object.keys(gears)) result.metrics[id].gears = gears[id];
    result.metrics.known = Object.keys(ENGINES);
    return result;
  }
  // The desk alone: what comes out for a 440 Hz tone at each level, in dB.
  async function desk() {
    const { Mix } = await load("ui/audio-mix"),
      levels = [-50, -40, -30, -20, -15, -10, -5, 0, 5],
      { c, render } = offline(levels.length),
      mix = new Mix(c),
      tone = c.createOscillator(),
      level = c.createGain();
    tone.connect(level);
    level.connect(mix.signals);
    mix.master.gain.value = 1;
    levels.forEach((v, i) => level.gain.setValueAtTime(10 ** (v / 20), i));
    tone.start();
    const x = (await render.start()).getChannelData(0);
    return {
      metrics: Object.fromEntries(
        levels.map((v, i) => [v, db(peakOf([x.subarray((i + 0.5) * RATE, (i + 0.9) * RATE)]))]),
      ),
    };
  }
  // Vehicles passing the car, which stands still, and the car's own tyres.
  async function street() {
    const { VehicleVoice, TRAFFIC_WAVES } = await load("ui/audio-street"),
      { SOURCES, falloff } = await load("ui/audio-scene"),
      { RoadVoice } = await load("ui/audio-road");
    const pass =
      (kind, kmh, { wet = 0, snow = 0, gap = 4 } = {}) =>
      (c, { noise }) => {
        const wave = (engine) => {
          const { real, imag } = TRAFFIC_WAVES[engine]();
          return c.createPeriodicWave(real, imag);
        };
        const voice = new VehicleVoice(c, c.destination, noise, wave),
          heard = {
            vehicle: {},
            source: SOURCES[kind],
            serial: 1,
            distance: 0,
            pan: 0,
            closing: 0,
            speed: kmh / 3.6,
            level: 1,
          };
        return (t) => {
          const x = (t - 6) * heard.speed;
          heard.distance = Math.hypot(x, gap);
          heard.closing = (-heard.speed * x) / heard.distance;
          heard.pan = Math.max(-0.9, Math.min(0.9, x / (heard.distance + 2.5)));
          heard.level = heard.source.level * falloff(heard.distance);
          voice.update(heard, wet, snow, t);
        };
      };
    const roll =
      (weather, inside = 0, extra = null) =>
      (c, { noise, deep, wander, bank }) => {
        const voice = new RoadVoice(c, c.destination, noise, deep, wander, bank);
        return (t) => {
          const v = Math.min(30, t * 2.6);
          voice.update({ v, ax: 0, slipping: 0, latAccel: 0, ...extra?.(t, v) }, weather, inside, t);
        };
      };
    return panels(
      "Passing vehicles (nearest at 6 s, 4 m away) and the car's own tyres and wind (0 to 108 km/h)",
      [
        ["a car passing at 50 km/h, dry", pass("car", 50)],
        ["the same in rain", pass("car", 50, { wet: 1 })],
        ["the same in snow", pass("car", 50, { snow: 1 })],
        ["a bus passing at 40 km/h", pass("bus", 40)],
        ["a streetcar passing at 35 km/h", pass("streetcar", 35)],
        ["tyres and wind, dry", roll("dry")],
        ["tyres and wind, rain", roll("rain")],
        ["tyres and wind, snow", roll("snow")],
        ["tyres and wind, dry, from the seat", roll("dry", 1)],
        ["sliding from 6 s to 9 s", roll("dry", 0, (t) => (t > 6 && t < 9 ? { slipping: 0.7 } : {}))],
      ],
      12,
      -92,
      -36,
    );
  }

  window.__audioRender = { drive, cost, report, wav, desk, sounds, engines, street };
})();
