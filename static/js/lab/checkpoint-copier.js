// Copies a drive's state for one rewind checkpoint after another, and gives a new copy the parts of the copy
// before that are still the same. A city drive's state is some 18,000 objects, most of them parked cars and
// their bays, and few of them change in half a second.
//
// What cloneState (lab/recorder.js) copies, this copies, and the result has the same shape, values and
// identities. Nothing here relies on the simulation to say what it changed: every object is looked at again
// each time, and its last copy is kept only if
//   - it has the same prototype, the same keys in the same order, and the same value in each, to the bit;
//   - and every object it holds kept its copy too, however the references loop.
// A stored copy is never written to again, so neither driving on nor a later copy can alter a checkpoint. That
// is also the rule for whoever reads one: clone it (cloneState) to drive on from it.
//
// Two things are taken for granted, and scripts/test_checkpoint_sharing.mjs checks them on real drives: an
// array has no named properties, and a property that held a value when its object was first copied does not
// become a getter later.

const isPart = (value) => value !== null && (typeof value === "object" || typeof value === "function");
const sameValue = (a, b) => (a === b ? a !== 0 || Object.is(a, b) : Object.is(a, b));

const RECORD = 0,
  LIST = 1, // an array
  KEYED = 2, // a Map or Set
  STREAM = 3; // a function: a seeded random stream
const kindOf = (value) => {
  if (typeof value === "function") return STREAM;
  if (Array.isArray(value)) return LIST;
  return value instanceof Map || value instanceof Set ? KEYED : RECORD;
};
const NOTHING = [];

// What is known of one live object: its newest copy, and what that copy holds.
class Part {
  constructor(value) {
    this.value = value;
    this.copy = null;
    this.prototype = null;
    this.keys = null; // an ordinary object's, in order
    this.held = null; // what the copy holds: by key, by index (the copy itself), or as a Map's or Set's entries
    this.parts = NOTHING; // the part each of those is a copy of, or null for an object held as it is
    this.kind = RECORD;
    this.getters = false;
    this.round = 0; // the copy it was last reached in
    this.changed = false;
    this.holders = -1; // the first link to a part that holds it (CheckpointCopier.holder, .next)
  }
}

export class CheckpointCopier {
  constructor() {
    this.parts = new Map(); // live object -> Part
    this.round = 0;
    this.reached = []; // this copy's parts, in the order they were reached
    this.before = []; // and the last one's
    this.shapes = new Map(); // one list of keys for all objects that have those keys
    // Links from a part to those that hold it: the holder's place in `reached`, and the next link.
    this.holder = new Int32Array(1 << 16);
    this.next = new Int32Array(1 << 16);
    this.links = 0;
    this.shared = null;
    this.sharedBefore = null;
    this.sharedSize = 0;
    this.sameShared = false;
  }

  // Forget every copy given out: the next one is made afresh.
  reset() {
    this.parts.clear();
    this.reached.length = 0;
    this.before.length = 0;
  }

  // A copy of `root`, which holds what is in the Set `shared` itself rather than a copy of it.
  copy(root, shared) {
    if (!isPart(root)) return root;
    try {
      return this.nextCopy(root, shared);
    } catch (error) {
      this.reset(); // (a copy left half made must not be taken for a good one)
      throw error;
    } finally {
      this.shared = null;
    }
  }

  nextCopy(root, shared) {
    this.round++;
    [this.before, this.reached] = [this.reached, this.before];
    this.reached.length = 0;
    this.links = 0;
    this.shared = shared;
    // (the set only ever grows: at the same size it holds the same objects, and a part looked up for the
    // copy before is still the one)
    this.sameShared = shared === this.sharedBefore && shared.size === this.sharedSize;
    this.sharedBefore = shared;
    this.sharedSize = shared.size;
    const { reached } = this;
    const first = this.reach(root);
    for (let i = 0; i < reached.length; i++) reached[i].changed = !this.unchanged(reached[i], i);
    // What holds a changed object needs a copy that holds the new one.
    const spread = reached.filter((part) => part.changed);
    while (spread.length)
      for (let link = spread.pop().holders; link >= 0; link = this.next[link]) {
        const part = reached[this.holder[link]];
        if (part.changed) continue;
        part.changed = true;
        spread.push(part);
      }
    // (every new copy exists before any is filled: the references loop)
    for (const part of reached) if (part.changed) part.copy = emptyCopy(part.value, part.getters);
    for (const part of reached) if (part.changed) this.fill(part);
    for (const part of this.before) if (part.round !== this.round) this.parts.delete(part.value);
    return first ? first.copy : root;
  }

  // The part for `value`, put down to be looked at in this copy, or null for what a copy holds as it is.
  reach(value) {
    if (this.shared.has(value) || (typeof value === "function" && !value.clone)) return null;
    let part = this.parts.get(value);
    if (!part) this.parts.set(value, (part = new Part(value)));
    if (part.round !== this.round) this.meet(part);
    return part;
  }

  meet(part) {
    part.round = this.round;
    part.holders = -1;
    this.reached.push(part);
  }

  // Whether the copy of the part at `at` in `reached` can hold `held` for a `value` it now has, if what
  // `value` holds is unchanged too. `last`: the part `held` is a copy of (Part.parts), which saves
  // looking up one that is still there.
  keeps(value, held, last, at) {
    if (value === null || (typeof value !== "object" && typeof value !== "function")) return sameValue(value, held);
    let part = last;
    if (part !== null && part !== undefined && part.value === value && this.sameShared) {
      if (part.round !== this.round) this.meet(part);
    } else {
      if (part === null && value === held && this.sameShared) return true;
      part = this.reach(value);
      if (!part) return value === held;
    }
    if (part.copy === null || part.copy !== held) return false;
    if (this.links === this.next.length) this.moreLinks();
    this.holder[this.links] = at;
    this.next[this.links] = part.holders;
    part.holders = this.links++;
    return true;
  }

  moreLinks() {
    for (const name of ["holder", "next"]) {
      const longer = new Int32Array(this[name].length * 2);
      longer.set(this[name]);
      this[name] = longer;
    }
  }

  // Whether a part itself is as its last copy has it. Reaches everything it holds, whatever the answer.
  unchanged(part, at) {
    const { value, held } = part;
    const prototype = Object.getPrototypeOf(value);
    const known = part.copy !== null && part.prototype === prototype;
    if (!known) part.kind = kindOf(value);
    part.prototype = prototype;
    const { kind, parts } = part;
    // (a seeded random stream is copied with its state: common.js rng)
    if (kind === STREAM) return known && !!value.getState && value.getState() === part.copy.getState?.();
    let same = known;
    if (kind === LIST) {
      if (known && held.length !== value.length) same = false;
      for (let i = 0; i < value.length; i++) {
        const item = value[i];
        if (!this.keeps(item, known ? held[i] : undefined, parts[i], at)) same = false;
        else if (known && item === undefined && i in value !== i in held) same = false;
      }
      return same;
    }
    if (kind === KEYED) {
      let n = 0;
      value.forEach((item, key) => {
        if (!this.keeps(key, held?.[n], parts[n], at)) same = false;
        n++;
        if (!this.keeps(item, held?.[n], parts[n], at)) same = false;
        n++;
      });
      return same && held.length === n;
    }
    if (known && !part.getters) {
      const { keys } = part;
      let n = 0,
        alike = true;
      for (const key in value) {
        if (key !== keys[n]) {
          alike = false;
          break;
        }
        // (Three.js handles belong to the renderer: held as they are)
        const item = value[key];
        if (key === "instances" ? item !== held[n] : !this.keeps(item, held[n], parts[n], at)) same = false;
        n++;
      }
      if (alike && n === keys.length) return same;
    }
    this.learnKeys(part);
    return false;
  }

  // An object not copied before, or whose keys have changed: what keys it has, and which are getters.
  learnKeys(part) {
    const { value } = part,
      keys = Object.keys(value),
      shape = JSON.stringify(keys);
    if (!this.shapes.has(shape)) this.shapes.set(shape, keys);
    part.keys = this.shapes.get(shape);
    part.getters = false;
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(value, key);
      if (descriptor.get || descriptor.set) part.getters = true;
      else if (key !== "instances" && isPart(descriptor.value)) this.reach(descriptor.value);
    }
  }

  // What the copy of `part` holds for `value`, the `n`th of what it holds.
  copyOf(value, part, n) {
    if (!isPart(value)) return value;
    const asItIs = this.shared.has(value) || (typeof value === "function" && !value.clone);
    const held = asItIs ? null : this.parts.get(value);
    if (part.parts === NOTHING) part.parts = [];
    part.parts[n] = held;
    return asItIs ? value : held.copy;
  }

  // Put a changed part's values into its new copy.
  fill(part) {
    const { value, copy, keys, kind } = part;
    if (kind === STREAM) return;
    part.parts = NOTHING;
    if (kind === LIST) {
      for (let i = 0; i < value.length; i++)
        if (value[i] !== undefined || i in value) copy[i] = this.copyOf(value[i], part, i);
      part.held = copy;
      return;
    }
    const held = [];
    if (kind === KEYED) {
      value.forEach((item, key) => {
        const n = held.length;
        held.push(this.copyOf(key, part, n), this.copyOf(item, part, n + 1));
        if (value instanceof Map) copy.set(held.at(-2), held.at(-1));
        else copy.add(held.at(-1));
      });
    } else
      for (const key of keys) {
        const descriptor = part.getters ? Object.getOwnPropertyDescriptor(value, key) : null;
        if (descriptor?.get || descriptor?.set) {
          Object.defineProperty(copy, key, descriptor);
          held.push(undefined);
          continue;
        }
        const kept = key === "instances" ? value[key] : this.copyOf(value[key], part, held.length);
        copy[key] = kept;
        held.push(kept);
      }
    part.held = held;
  }
}

// A new object of the same kind as `value`, for every key of it to be given its own value in turn. An ordinary one
// starts with the keys there, holding what `value` holds until then: V8 keeps it as compact as `value` is, where
// one that gets more than a dozen keys one at a time becomes a hash table, some times larger and slow to drive on
// from. (Not with `getters` among them, which that would call.)
export function emptyCopy(value, getters) {
  if (typeof value === "function") return value.clone();
  if (Array.isArray(value)) return new Array(value.length);
  if (value instanceof Map) return new Map();
  if (value instanceof Set) return new Set();
  const prototype = Object.getPrototypeOf(value);
  if (getters) return Object.create(prototype);
  const copy = { ...value };
  return prototype === Object.prototype ? copy : Object.setPrototypeOf(copy, prototype);
}
