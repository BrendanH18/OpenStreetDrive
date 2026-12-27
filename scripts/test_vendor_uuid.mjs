import assert, { assertFields } from "./safe_assert.mjs";
import {
  BoxGeometry,
  MathUtils,
  Mesh,
  MeshStandardMaterial,
  Scene,
  Texture,
} from "../static/vendor/three/build/three.core.js";

const originalRandom = Math.random;
const originalCrypto = Object.getOwnPropertyDescriptor(globalThis, "crypto");
const secureCrypto = globalThis.crypto;
const uuidV4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const setCrypto = (value) =>
  Object.defineProperty(globalThis, "crypto", {
    configurable: true,
    value,
  });

try {
  // UUID generation must not quietly return to a non-cryptographic source.
  Math.random = () => {
    throw new Error("UUID generation used Math.random");
  };
  let calls = 0;
  const buffers = new Set();
  const fills = [Array(4).fill(0), Array(4).fill(0xffffffff), [0x03020100, 0x07060504, 0x0b0a0908, 0x0f0e0d0c]];
  setCrypto({
    getRandomValues(words) {
      assert(words instanceof Uint32Array);
      assert.equal(words.length, 4);
      assert(!buffers.has(words), "each UUID request uses a new array");
      buffers.add(words);
      words.set(fills[calls++]);
      return words;
    },
  });
  assert.equal(MathUtils.generateUUID(), "00000000-0000-4000-8000-000000000000");
  assert.equal(MathUtils.generateUUID(), "ffffffff-ffff-4fff-bfff-ffffffffffff");
  assert.equal(MathUtils.generateUUID(), "00010203-0405-4607-8809-0a0b0c0d0e0f");
  assert.equal(calls, 3);

  const entropyError = new Error("secure entropy unavailable");
  setCrypto({
    getRandomValues() {
      throw entropyError;
    },
  });
  assert.throws(
    () => MathUtils.generateUUID(),
    (error) => error === entropyError,
  );

  setCrypto(secureCrypto);
  const ids = new Set();
  for (let i = 0; i < 1000; i++) {
    const id = MathUtils.generateUUID();
    assert.match(id, uuidV4);
    assert(!ids.has(id), "independent secure calls must produce distinct UUIDs");
    ids.add(id);
  }

  const texture = new Texture();
  const material = new MeshStandardMaterial({ map: texture });
  const geometry = new BoxGeometry();
  const mesh = new Mesh(geometry, material);
  const scene = new Scene();
  scene.add(mesh);
  const objects = [texture, material, geometry, mesh, scene, mesh.clone()];
  for (const object of objects) assert.match(object.uuid, uuidV4);
  assert.equal(new Set(objects.map((object) => object.uuid)).size, objects.length);
  const serialized = scene.toJSON();
  assertFields(serialized.object.children[0], { uuid: mesh.uuid, geometry: geometry.uuid, material: material.uuid });
  assert.equal(serialized.materials[0].map, texture.uuid);
} finally {
  Math.random = originalRandom;
  if (originalCrypto) Object.defineProperty(globalThis, "crypto", originalCrypto);
  else delete globalThis.crypto;
}
