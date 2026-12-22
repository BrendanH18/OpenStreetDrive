// Who holds the page's memory, from heap snapshots (scripts/page_memory.py --snapshots saves them).
//
//   node --max-old-space-size=24000 scripts/heap_owners.mjs AFTER.heapsnapshot [BEFORE.heapsnapshot] [--least 2] [--depth 14]
//
// It prints, in MB: what each kind of object takes by itself; the array buffers by the names on the shortest way to
// them from the page's roots; and the tree of what would be freed with each object (its retained size), leaving out what
// holds under --least MB. With a second snapshot the first two lists show the change from it.
import fs from "node:fs";

const USAGE = `Usage: node --max-old-space-size=24000 scripts/heap_owners.mjs AFTER.heapsnapshot [BEFORE.heapsnapshot]
  --least MB   leave out what holds less (default 2)
  --depth N    how deep the tree goes (default 14)`;
const files = [];
const options = { least: 2, depth: 14 };
const argv = process.argv.slice(2);
if (argv.includes("--help") || argv.includes("-h")) {
  console.log(USAGE);
  process.exit(0);
}
const refuse = (why) => {
  console.error(`heap_owners: ${why}\n${USAGE}`);
  process.exit(2);
};
for (let i = 0; i < argv.length; i++) {
  const name = argv[i].slice(2);
  if (!argv[i].startsWith("--")) files.push(argv[i]);
  else if (!Object.hasOwn(options, name)) refuse(`unknown option ${argv[i]}`);
  else {
    options[name] = Number(argv[++i]);
    if (!(options[name] >= 0)) refuse(`--${name} needs a number`);
  }
}
if (files.length < 1 || files.length > 2) refuse("one or two heap snapshots, please");

// A snapshot is too long for one string, so its two lists of numbers are read from the bytes.
function read(path) {
  const bytes = fs.readFileSync(path);
  const after = (text, from) => bytes.indexOf(text, from) + text.length;
  const nodesAt = after('"nodes":[', 0);
  const { snapshot } = JSON.parse(`${bytes.toString("utf8", 0, nodesAt)}]}`);
  const numbers = (from, count) => {
    const out = new Float64Array(count);
    let at = from,
      n = 0;
    for (; n < count; n++) {
      while (bytes[at] < 48) at++;
      let value = 0;
      for (; bytes[at] >= 48 && bytes[at] < 58; at++) value = value * 10 + bytes[at] - 48;
      out[n] = value;
    }
    return [out, at];
  };
  const { meta } = snapshot;
  const [nodes, nodesEnd] = numbers(nodesAt, snapshot.node_count * meta.node_fields.length);
  const [edges, edgesEnd] = numbers(after('"edges":[', nodesEnd), snapshot.edge_count * meta.edge_fields.length);
  const stringsAt = after('"strings":[', edgesEnd) - 1;
  const strings = JSON.parse(bytes.toString("utf8", stringsAt, bytes.lastIndexOf("]") + 1));
  return build(meta, nodes, edges, strings);
}

function build(meta, nodes, edges, strings) {
  const wide = meta.node_fields.length,
    count = nodes.length / wide;
  const field = Object.fromEntries(meta.node_fields.map((name, i) => [name, i]));
  const [kinds] = meta.node_types,
    [edgeKinds] = meta.edge_types;
  const first = new Uint32Array(count + 1);
  for (let n = 0; n < count; n++) first[n + 1] = first[n] + nodes[n * wide + field.edge_count];
  const heap = { count, first, edges, strings, edgeKinds };
  heap.size = (n) => nodes[n * wide + field.self_size];
  heap.kind = (n) => kinds[nodes[n * wide + field.type]];
  heap.word = (n) => strings[nodes[n * wide + field.name]];
  heap.to = (e) => edges[e * 3 + 2] / wide;
  heap.edgeKind = (e) => edgeKinds[edges[e * 3]];
  heap.edgeName = (e) =>
    heap.edgeKind(e) === "element" || heap.edgeKind(e) === "hidden" ? "[]" : strings[edges[e * 3 + 1]];
  // (a string put together from two is kept as its halves until something reads it)
  heap.text = (n) => {
    if (heap.kind(n) !== "concatenated string") return heap.word(n);
    let text = "";
    for (let e = first[n]; e < first[n + 1]; e++)
      if (["first", "second"].includes(heap.edgeName(e))) text += heap.text(heap.to(e));
    return text;
  };
  // An object by its constructor and the name it was given (a mesh's, a texture's).
  heap.label = (n) => {
    const word = heap.word(n).slice(0, 60);
    if (heap.kind(n) !== "object") return heap.kind(n) === "closure" ? `${word}()` : word;
    for (let e = first[n]; e < first[n + 1]; e++)
      if (heap.edgeKind(e) === "property" && heap.edgeName(e) === "name" && heap.kind(heap.to(e)).includes("string"))
        return heap.text(heap.to(e)) ? `${word} “${heap.text(heap.to(e)).slice(0, 40)}”` : word;
    return word;
  };
  walk(heap);
  return heap;
}

// The shortest way to each object from the roots, and which object lets each one go (its dominator).
function walk(heap) {
  const { count, first } = heap;
  const strong = (e) => heap.edgeKind(e) !== "weak";
  const via = (heap.via = new Int32Array(count).fill(-1)), // the edge it was first reached by
    from = (heap.from = new Int32Array(count).fill(-1));
  const queue = new Uint32Array(count);
  let end = 1;
  from[0] = 0;
  for (let at = 0; at < end; at++) {
    const n = queue[at];
    for (let e = first[n]; e < first[n + 1]; e++) {
      const m = heap.to(e);
      if (!strong(e) || from[m] >= 0) continue;
      from[m] = n;
      via[m] = e;
      queue[end++] = m;
    }
  }
  // Depth first, for the order the dominators are worked out in (Cooper, Harvey and Kennedy).
  const order = new Uint32Array(count),
    place = new Int32Array(count).fill(-1),
    next = first.slice(0, count),
    open = new Uint8Array(count),
    stack = new Uint32Array(count);
  let depth = 1,
    done = 0;
  open[0] = 1;
  while (depth) {
    const n = stack[depth - 1];
    if (next[n] === first[n + 1]) {
      place[n] = done;
      order[done++] = n;
      depth--;
      continue;
    }
    const e = next[n]++,
      m = heap.to(e);
    if (!strong(e) || open[m]) continue;
    open[m] = 1;
    stack[depth++] = m;
  }
  const into = new Uint32Array(count + 1);
  for (let n = 0; n < count; n++)
    if (open[n]) for (let e = first[n]; e < first[n + 1]; e++) if (strong(e)) into[heap.to(e) + 1]++;
  for (let n = 0; n < count; n++) into[n + 1] += into[n];
  const fill = into.slice(0, count),
    holders = new Uint32Array(into[count]);
  for (let n = 0; n < count; n++)
    if (open[n]) for (let e = first[n]; e < first[n + 1]; e++) if (strong(e)) holders[fill[heap.to(e)]++] = n;
  const idom = (heap.idom = new Int32Array(count).fill(-1));
  idom[0] = 0;
  for (let changed = true; changed; ) {
    changed = false;
    for (let i = done - 2; i >= 0; i--) {
      const n = order[i];
      let best = -1;
      for (let k = into[n]; k < into[n + 1]; k++) {
        let a = holders[k];
        if (idom[a] < 0) continue;
        if (best < 0) {
          best = a;
          continue;
        }
        while (a !== best) {
          while (place[a] < place[best]) a = idom[a];
          while (place[best] < place[a]) best = idom[best];
        }
      }
      if (best !== idom[n]) {
        idom[n] = best;
        changed = true;
      }
    }
  }
  const retained = (heap.retained = new Float64Array(count));
  for (let i = 0; i < done; i++) {
    const n = order[i];
    retained[n] += heap.size(n);
    if (n) retained[idom[n]] += retained[n];
  }
  heap.reached = done;
}

const isBuffer = (heap, n) => heap.word(n) === "system / JSArrayBufferData";

function byKind(heap) {
  const out = new Map();
  for (let n = 0; n < heap.count; n++) {
    if (heap.from[n] < 0) continue;
    const kind = heap.kind(n);
    const key = isBuffer(heap, n)
      ? "(array buffers)"
      : ["object", "native"].includes(kind)
        ? heap.word(n).slice(0, 60)
        : kind === "array" || kind === "code" || kind === "hidden" || kind === "object shape"
          ? `(${kind}) ${heap.word(n).slice(0, 40)}`
          : `(${kind})`;
    const sum = out.get(key) ?? [0, 0];
    sum[0] += heap.size(n);
    sum[1]++;
    out.set(key, sum);
  }
  return out;
}

// The names on the way to an object: its last few holders, leaving out what the engine puts between them.
function way(heap, n, steps = 7) {
  const parts = [];
  for (let at = n; at && parts.length < steps; at = heap.from[at]) {
    const word = heap.label(heap.from[at]),
      name = heap.edgeName(heap.via[at]);
    if (/^system \/|^\(|^$/.test(word) && word !== "system / Context") continue;
    if (/^(backing_store|buffer|elements|table|properties)$/.test(name) && word !== "system / Context") {
      if (/Array$/.test(word)) continue;
    }
    parts.push(`${word === "system / Context" ? "(scope)" : word}.${name}`);
  }
  return parts.reverse().join(" → ");
}

function buffers(heap) {
  const out = new Map();
  for (let n = 0; n < heap.count; n++) {
    if (heap.from[n] < 0 || !isBuffer(heap, n)) continue;
    const key = way(heap, n);
    const sum = out.get(key) ?? [0, 0];
    sum[0] += heap.size(n);
    sum[1]++;
    out.set(key, sum);
  }
  return out;
}

const mb = (bytes) => (bytes / 1e6).toFixed(1).padStart(8);

function list(title, after, before, least) {
  console.log(`\n${title}`);
  const rows = [...new Set([...after.keys(), ...(before?.keys() ?? [])])].map((key) => {
    const [size, count] = after.get(key) ?? [0, 0],
      [was, counted] = before?.get(key) ?? [0, 0];
    return { key, size, count, more: size - was, added: count - counted };
  });
  rows.sort((a, b) => (before ? Math.abs(b.more) - Math.abs(a.more) : b.size - a.size));
  for (const { key, size, count, more, added } of rows) {
    if (Math.abs(before ? more : size) < least * 1e6) break;
    const change = before
      ? `${more > 0 ? "+" : ""}${(more / 1e6).toFixed(1)}`.padStart(8) + `${added}`.padStart(9)
      : "";
    console.log(`${mb(size)}${String(count).padStart(9)}${change}  ${key}`);
  }
}

function tree(heap, least, deepest) {
  console.log("\nFreed with each object");
  const children = new Map();
  for (let n = 1; n < heap.count; n++) {
    if (heap.idom[n] < 0 || heap.retained[n] < least * 1e6) continue;
    const list = children.get(heap.idom[n]);
    if (list) list.push(n);
    else children.set(heap.idom[n], [n]);
  }
  const print = (n, depth) => {
    for (const child of (children.get(n) ?? []).sort((a, b) => heap.retained[b] - heap.retained[a])) {
      const direct = heap.from[child] === n ? heap.edgeName(heap.via[child]) : `… ${heap.edgeName(heap.via[child])}`;
      console.log(`${mb(heap.retained[child])}  ${"  ".repeat(depth)}${direct}: ${heap.label(child)}`);
      if (depth < deepest) print(child, depth + 1);
    }
  };
  print(0, 0);
}

const [after, before] = files.map(read);
const total = (heap) => {
  let all = 0;
  for (let n = 0; n < heap.count; n++) if (heap.from[n] >= 0) all += heap.size(n);
  return all;
};
console.log(
  `${files[0]}: ${mb(total(after)).trim()} MB${before ? `, ${mb(total(before)).trim()} MB in ${files[1]}` : ""}`,
);
list("By kind: MB, how many, change", byKind(after), before && byKind(before), options.least);
list("Array buffers by who holds them", buffers(after), before && buffers(before), options.least / 2);
tree(after, options.least, options.depth);
