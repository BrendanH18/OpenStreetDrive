// A stand-in for the browser's Web Audio, for the sound checks: it records every node and what is connected
// to what, and a parameter's value is wherever it was last sent. Nothing is heard and no time passes unless
// a check moves `context.currentTime`.

class Param {
  constructor(value = 0) {
    this.value = value;
    this.writes = 0;
  }
  send(value) {
    if (!Number.isFinite(value)) throw new TypeError(`An audio parameter was sent ${value}`);
    this.value = value;
    this.writes++;
  }
  setTargetAtTime(value) {
    this.send(value);
  }
  setValueAtTime(value) {
    this.send(value);
  }
  linearRampToValueAtTime(value) {
    this.send(value);
  }
  exponentialRampToValueAtTime(value) {
    this.send(value);
  }
  cancelScheduledValues() {}
}

const PARAMS = {
  gain: { gain: 1 },
  oscillator: { frequency: 440, detune: 0 },
  filter: { frequency: 350, Q: 1, gain: 0, detune: 0 },
  source: { playbackRate: 1, detune: 0 },
  panner: { pan: 0 },
  compressor: { threshold: -24, knee: 30, ratio: 12, attack: 0.003, release: 0.25 },
  shaper: {},
  destination: {},
};

// { Context, nodes, count(kind), played() }: a fresh set. `played()` is how many sources that end by
// themselves have been started.
export function fakeAudio() {
  const nodes = [];
  let played = 0;
  class Node {
    constructor(kind) {
      this.kind = kind;
      this.out = [];
      for (const [name, value] of Object.entries(PARAMS[kind])) this[name] = new Param(value);
      nodes.push(this);
    }
    connect(node) {
      this.out.push(node);
      return node;
    }
    disconnect() {
      this.out = [];
    }
    start() {
      if (this.kind === "source" && !this.loop) played++;
    }
    stop() {}
    setPeriodicWave(wave) {
      this.wave = wave;
    }
  }
  class Context {
    constructor() {
      this.state = "suspended";
      this.currentTime = 1;
      this.sampleRate = 8000; // (low, so the noise takes no time to make)
      this.destination = new Node("destination");
      this.suspends = 0;
    }
    createGain() {
      return new Node("gain");
    }
    createOscillator() {
      return new Node("oscillator");
    }
    createBiquadFilter() {
      return new Node("filter");
    }
    createBufferSource() {
      return new Node("source");
    }
    createStereoPanner() {
      return new Node("panner");
    }
    createDynamicsCompressor() {
      return new Node("compressor");
    }
    createWaveShaper() {
      return new Node("shaper");
    }
    createPeriodicWave(real, imag) {
      if (real.length !== imag.length) throw new TypeError("A wave's two halves must match");
      return { real, imag };
    }
    createBuffer(channels, length, rate) {
      const data = Array.from({ length: channels }, () => new Float32Array(length));
      return { duration: length / rate, length, numberOfChannels: channels, getChannelData: (i) => data[i] };
    }
    async resume() {
      if (!this.refuse) this.state = "running";
    }
    async suspend() {
      this.suspends++;
      this.state = "suspended";
    }
    async close() {
      this.state = "closed";
    }
  }
  return { Context, nodes, count: (kind) => nodes.filter((n) => n.kind === kind).length, played: () => played };
}

// Whether sound can get from one node to another.
export function reaches(from, to, seen = new Set()) {
  if (from === to) return true;
  if (!from?.out || seen.has(from)) return false;
  seen.add(from);
  return from.out.some((next) => reaches(next, to, seen));
}

// The button DriveAudio is given.
export function fakeButton() {
  const button = new EventTarget();
  button.attrs = new Map();
  button.setAttribute = (name, value) => button.attrs.set(name, value);
  return button;
}
