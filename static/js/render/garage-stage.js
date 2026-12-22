// The garage's turntable (Settings > Garage): one car in a small studio, drawn by the street's own
// renderer in the corner of its canvas just before the street's frame covers it, and copied from there onto
// the page. A second WebGL context would hold every shape and program of the cars twice and count toward
// the browser's limit on contexts, so there is none.
//
// The studio carries the same number and kinds of lights as the street, so the cars draw with the programs
// the street has already compiled. The stage exists only while the garage is open (ui/garage-page.js loads
// it then); dispose() takes back everything it made and all of the garage cars' shapes the street doesn't use.

import * as THREE from "three";
import { getVehicleModel } from "../sim/vehicle-models.js";
import { retireActor } from "./actor-resources.js";
import { lighting } from "./atmosphere.js";
import { createGarageCar, syncCar, syncCarLights } from "./cars.js";
import { nightLights } from "./night-lights.js";
import { MIRROR_SKIP_LAYER } from "./reflection.js";
import { glowTexture } from "./textures.js";

const FOV = 19.5;
// How much of the studio is in view (m) at the turntable: tall enough for the pickup, wide enough for it
// side-on. The same for every car, so a small one looks small.
const FRAME = { tall: 2.72, wide: 6.15 };
const DISC_M = 3; // the turntable's radius
const EYE_PITCH = (8 * Math.PI) / 180;
const LOOK_Y = 0.66; // the eye's own height for the tallest car; it looks lower at a low one
const TALLEST = 1.87;
const STEER = 0.3; // the front wheels turned a little, as cars are shown
const BRAKING = -3; // (m/s², for the nose to dip as the brake lamps come on)
const DIP = BRAKING * 0.0045; // where that settles (rad, cars.js syncCar)
const SHINE = 0.13; // how much of the car the floor gives back
const NOTHING = 30; // (a layer nothing is on, for the shadow maps that only have to exist)

// The street's light uniforms that would reach a car on the stage: its lamps, beams, clouds and weather.
const STREET = [
  [lighting.night, 0],
  [lighting.wet, 0],
  [lighting.dew, 0],
  [lighting.clouds, 0],
  [nightLights.nightLampCount, 0],
  [nightLights.nightBeamCount, 0],
  [nightLights.nightEgoBeam, -1],
];

// The room the paint reflects: a long softbox overhead, a strip to each side and a low fill in front.
function studio() {
  const scene = new THREE.Scene();
  const panel = (w, h, level, [x, y, z], [tx, ty, tz]) => {
    const material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
    material.color.setRGB(...level);
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), material);
    mesh.position.set(x, y, z);
    mesh.lookAt(tx, ty, tz);
    scene.add(mesh);
  };
  const walls = new THREE.Mesh(
    new THREE.BoxGeometry(26, 14, 26),
    new THREE.MeshBasicMaterial({ side: THREE.BackSide, color: new THREE.Color(0.16, 0.175, 0.2) }),
  );
  walls.position.y = 5;
  scene.add(walls);
  panel(11, 3.2, [7.5, 7.7, 8], [0, 7, 1.5], [0, 0, 0]);
  panel(1.6, 5, [6, 6.1, 6.3], [-8, 3, 5], [0, 1, 0]);
  panel(1.2, 5, [3.6, 3.8, 4.2], [9, 3, 2], [0, 1, 0]);
  panel(12, 1.4, [1.5, 1.5, 1.55], [0, 1.6, 11], [0, 1, 0]);
  panel(9, 2.4, [2.2, 2.4, 2.8], [0, 4, -10], [0, 1, 0]);
  return scene;
}
const emptyStudio = (scene) =>
  scene.traverse((o) => {
    o.geometry?.dispose();
    o.material?.dispose();
  });

// The turntable: soft light on the floor, a rim, and a mark every 30 degrees that shows it turning.
function discTexture() {
  const size = 512,
    canvas = document.createElement("canvas"),
    mid = size / 2;
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const light = ctx.createRadialGradient(mid, mid, 0, mid, mid, mid);
  for (const [at, alpha] of [
    [0, 0.26],
    [0.45, 0.17],
    [0.8, 0.05],
    [0.96, 0.02],
    [1, 0],
  ])
    light.addColorStop(at, `rgba(255, 255, 255, ${alpha})`);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, size, size);
  ctx.strokeStyle = "rgba(255, 255, 255, 0.34)";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(mid, mid, mid * 0.955, 0, 2 * Math.PI);
  ctx.stroke();
  for (let i = 0; i < 12; i++) {
    const a = (i * Math.PI) / 6,
      from = i ? 0.915 : 0.86;
    ctx.beginPath();
    ctx.moveTo(mid + mid * from * Math.cos(a), mid + mid * from * Math.sin(a));
    ctx.lineTo(mid + mid * 0.955 * Math.cos(a), mid + mid * 0.955 * Math.sin(a));
    ctx.stroke();
  }
  return new THREE.CanvasTexture(canvas);
}

const quadShader = {
  vertexShader: `
    uniform vec4 part;
    varying vec2 vUv;
    void main() { vUv = part.xy + uv * part.zw; gl_Position = vec4( position.xy, 0.0, 1.0 ); }`,
  // The studio's light as a colour on the page, with the page showing through where nothing stands. (Lamps
  // add to the coverage as well as the light, so it can pass 1.)
  fragmentShader: `
    uniform sampler2D map;
    uniform float strength;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D( map, vUv );
      float cover = clamp( texel.a, 0.0, 1.0 );
      gl_FragColor = vec4( texel.rgb / max( cover, 1e-4 ), 1.0 );
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      gl_FragColor = vec4( gl_FragColor.rgb * cover, cover ) * strength;
    }`,
};

export class GarageStage {
  // `view` is the street's SceneView. `relight()` puts back the lamp levels the street's cars share.
  constructor(view, { relight = () => {} } = {}) {
    Object.assign(this, { view, relight, renderer: view.renderer });
    this.seen = { geometries: new Set(), materials: new Set() };
    this.car = null;
    this.level = { head: 0, brake: 0 };
    this.time = 0;
    this.key = "";
    this.size = new THREE.Vector2();
    this.kept = { viewport: new THREE.Vector4(), scissor: new THREE.Vector4(), clear: new THREE.Color() };

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(0x000000, 0);
    this.camera = new THREE.PerspectiveCamera(FOV, 2, 1, 40);
    this.camera.layers.enable(MIRROR_SKIP_LAYER);
    this.hemi = new THREE.HemisphereLight(0xe4ecf6, 0x23272d, 0);
    this.scene.add(this.hemi);
    this.shadowed = view.shadowLights().map((_, i) => {
      const light = new THREE.DirectionalLight(i ? 0x000000 : 0xfff6ea, 0);
      light.position.set(-4.5, 8, 6);
      light.castShadow = true;
      Object.assign(light.shadow.camera, { left: -3.7, right: 3.7, top: 3.7, bottom: -3.7, near: 1, far: 20 });
      light.shadow.mapSize.setScalar(i ? 4 : 1024);
      light.shadow.bias = -0.0006;
      light.shadow.normalBias = 0.012;
      light.shadow.radius = 4;
      light.shadow.autoUpdate = false;
      light.shadow.needsUpdate = true;
      if (i) light.shadow.camera.layers.set(NOTHING);
      this.scene.add(light, light.target);
      return light;
    });
    this.sun = this.shadowed[0];
    this.standIns = [];

    const room = studio();
    try {
      this.environment = view.environmentGenerator.fromScene(room, 0.03, 0.1, 60, {
        position: new THREE.Vector3(0, 0.7, 0),
      });
    } finally {
      emptyStudio(room);
    }
    this.scene.environment = this.environment.texture;

    this.table = new THREE.Group();
    this.scene.add(this.table);
    // The floor is a scene of its own, drawn between the car's reflection and the car.
    this.floor = new THREE.Scene();
    this.floorTable = new THREE.Group();
    this.floor.add(this.floorTable);
    const flatOn = (width, depth, material) => {
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(width, depth).rotateX(-Math.PI / 2),
        new THREE.MeshBasicMaterial({ transparent: true, depthTest: false, depthWrite: false, ...material }),
      );
      this.floorTable.add(mesh);
      return mesh;
    };
    this.disc = flatOn(2 * DISC_M, 2 * DISC_M, { map: discTexture() });
    // (the headlights' light on the turntable: the street's own patch is cut to a road, with straight edges)
    this.pool = flatOn(4.4, 3.6, { map: glowTexture(), color: 0xfff1dc, blending: THREE.AdditiveBlending, opacity: 0 });
    this.pool.renderOrder = 1;
    this.glows = [-1, 1].map(() => {
      const glow = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: glowTexture(),
          color: 0xfff1dc,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0,
        }),
      );
      glow.visible = false;
      return glow;
    });

    // (one triangle over the whole view: to fade the reflection, then to put the picture on the canvas)
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute("position", new THREE.Float32BufferAttribute([-1, 3, 0, -1, -1, 0, 3, -1, 0], 3));
    triangle.setAttribute("uv", new THREE.Float32BufferAttribute([0, 2, 0, 0, 2, 0], 2));
    const flat = { depthTest: false, depthWrite: false };
    this.fade = new THREE.Mesh(
      triangle,
      new THREE.ShaderMaterial({
        ...flat,
        vertexShader: "void main() { gl_Position = vec4( position.xy, 0.0, 1.0 ); }",
        fragmentShader: `void main() { gl_FragColor = vec4( 0.0, 0.0, 0.0, ${SHINE} ); }`,
        transparent: true,
        blending: THREE.CustomBlending,
        blendSrc: THREE.ZeroFactor,
        blendDst: THREE.SrcAlphaFactor,
      }),
    );
    this.picture = new THREE.Mesh(
      triangle,
      new THREE.ShaderMaterial({
        ...flat,
        ...quadShader,
        transparent: true,
        premultipliedAlpha: true,
        uniforms: { map: { value: null }, part: { value: new THREE.Vector4(0, 0, 1, 1) }, strength: { value: 1 } },
      }),
    );
    for (const quad of [this.fade, this.picture]) quad.frustumCulled = false;
    this.quadCamera = new THREE.Camera();
    this.target = null;
  }

  // Every light in the street's scene, looked up again when its car changes (a car brings its own lamps).
  watchStreet() {
    this.streetLights = [];
    this.view.scene.traverse((o) => o.isLight && this.streetLights.push(o));
  }

  // As many dark lamps on the stage as the street draws with now: a program counts its scene's lights.
  matchLights() {
    if (!this.streetLights) this.watchStreet();
    const drawn = this.streetLights.filter((light) => {
      if (!light.isSpotLight && !light.isPointLight) return false;
      let o = light;
      while (o?.visible && o.parent) o = o.parent;
      return o === this.view.scene;
    });
    const key = drawn.map((light) => `${light.isSpotLight ? "s" : "p"}${light.castShadow ? 1 : 0}`).join("");
    if (key === this.lightKey) return;
    this.lightKey = key;
    this.dropStandIns();
    for (const light of drawn) {
      const dark = light.isSpotLight ? new THREE.SpotLight(0, 0, 1) : new THREE.PointLight(0, 0, 1);
      dark.position.set(0, 30, 0);
      dark.castShadow = light.castShadow;
      if (dark.castShadow) {
        dark.shadow.mapSize.setScalar(4);
        dark.shadow.camera.layers.set(NOTHING);
        dark.shadow.autoUpdate = false;
        dark.shadow.needsUpdate = true;
      }
      this.scene.add(dark);
      if (dark.target) this.scene.add(dark.target);
      this.standIns.push(dark);
    }
  }

  dropStandIns() {
    for (const light of this.standIns) {
      light.target?.removeFromParent();
      light.removeFromParent();
      light.dispose();
    }
    this.standIns = [];
  }

  // A garage car standing on the turntable's middle.
  build(modelId, paint) {
    const car = createGarageCar(modelId, parseInt(paint, 16));
    car.traverse((o) => {
      if (o.geometry && !o.isSprite) this.seen.geometries.add(o.geometry);
      if (o.material) for (const material of [o.material].flat()) this.seen.materials.add(material);
    });
    const { spec } = car.userData;
    car.userData.stand = spec.rearOverhang - spec.length / 2;
    car.userData.tall = getVehicleModel(modelId).height;
    return car;
  }

  show(modelId, paint) {
    const key = `${modelId}:${paint}`;
    if (this.key === key) return;
    const next = this.build(modelId, paint);
    this.removeCar();
    this.key = key;
    this.car = next;
    this.table.add(next);
    const { headlampPosition: lamp, pivot, body } = next.userData;
    this.glows.forEach((glow, i) => {
      glow.position.set(lamp.x + 0.03, lamp.y, (i ? 1 : -1) * lamp.z);
      (body ?? pivot).add(glow);
    });
    this.sun.shadow.needsUpdate = true;
  }

  removeCar() {
    if (!this.car) return;
    for (const glow of this.glows) glow.removeFromParent();
    retireActor(this.car);
    this.car = null;
    this.key = "";
  }

  // Runs `draw` with the renderer and everything the cars share set up for the studio, then gives the
  // street its own back, whatever happened.
  borrow(draw) {
    const r = this.renderer,
      { kept } = this;
    const target = r.getRenderTarget(),
      face = r.getActiveCubeFace(),
      mip = r.getActiveMipmapLevel();
    const state = [r.autoClear, r.getClearAlpha(), r.toneMappingExposure, r.shadowMap.autoUpdate, r.getScissorTest()];
    r.getViewport(kept.viewport);
    r.getScissor(kept.scissor);
    r.getClearColor(kept.clear);
    const street = STREET.map(([uniform]) => uniform.value);
    const snow = [];
    for (const material of this.seen.materials) {
      const cover = material.userData.snow;
      if (cover?.value) snow.push([cover, cover.value]);
    }
    try {
      for (const [uniform, value] of STREET) uniform.value = value;
      for (const [cover] of snow) cover.value = 0;
      r.autoClear = false;
      r.setClearColor(0x000000, 0);
      r.toneMappingExposure = 1;
      r.shadowMap.autoUpdate = true;
      this.matchLights();
      return draw(r);
    } finally {
      STREET.forEach(([uniform], i) => {
        uniform.value = street[i];
      });
      for (const [cover, value] of snow) cover.value = value;
      [r.autoClear, , r.toneMappingExposure, r.shadowMap.autoUpdate] = state;
      r.setClearColor(kept.clear, state[1]);
      r.setViewport(kept.viewport);
      r.setScissor(kept.scissor);
      r.setScissorTest(state[4]);
      r.setRenderTarget(target, face, mip);
      this.relight();
    }
  }

  // The studio's light: `dark` (0 to 1) turns it down for the car's own lamps.
  light(dark) {
    const up = (day, night) => day + (night - day) * dark;
    this.scene.environmentIntensity = up(1, 0.3);
    this.hemi.intensity = up(0.55, 0.14);
    this.sun.intensity = up(2.1, 0.4);
  }

  aim(width, height, carHeight) {
    const { camera } = this;
    const aspect = width / height;
    const tall = Math.max(FRAME.tall, FRAME.wide / aspect);
    const away = tall / 2 / Math.tan((FOV * Math.PI) / 360);
    const look = LOOK_Y - 0.5 * Math.max(0, TALLEST - carHeight);
    camera.position.set(0, look + away * Math.sin(EYE_PITCH), away * Math.cos(EYE_PITCH));
    camera.lookAt(0, look, 0);
    camera.aspect = aspect;
    camera.near = away - 5;
    camera.far = away + 12;
    camera.clearViewOffset();
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
  }

  // One layer of the picture, `strength` of it, over what the canvas already holds. With post-processing on,
  // the street's cars are compiled to draw into a target, light and all; without it, straight onto the
  // canvas. The stage does whichever the street does, so nothing is compiled again for it.
  layer(r, width, height, strength, draw) {
    const { target, picture, fade, quadCamera } = this;
    if (!target) {
      draw();
      if (strength < 1) r.render(fade, quadCamera);
      r.clearDepth();
      return;
    }
    target.viewport.set(0, 0, width, height);
    target.scissor.set(0, 0, width, height);
    r.setRenderTarget(target);
    r.clear();
    draw();
    r.setRenderTarget(null);
    const { map, part, strength: level } = picture.material.uniforms;
    map.value = target.texture;
    part.value.set(0, 0, width / target.width, height / target.height);
    level.value = strength;
    r.render(picture, quadCamera);
  }

  // The stage onto the renderer's canvas: the floor's reflection, the floor, then the car.
  paint(r, width, height, shine) {
    const { scene, camera, table } = this;
    r.clear();
    if (shine) {
      if (this.sun.shadow.map) {
        // The car again upside down. (its shadows are the last ones drawn)
        const waits = this.sun.shadow.needsUpdate;
        this.sun.shadow.needsUpdate = false;
        camera.layers.disable(MIRROR_SKIP_LAYER);
        table.scale.y = -1;
        this.layer(r, width, height, SHINE, () => r.render(scene, camera));
        table.scale.y = 1;
        camera.layers.enable(MIRROR_SKIP_LAYER);
        this.sun.shadow.needsUpdate = waits;
      }
      r.render(this.floor, camera);
    }
    this.layer(r, width, height, 1, () => r.render(scene, camera));
  }

  // Draws the stage as it stands and copies it onto `canvas` (a 2D one), `width` by `height` pixels: in
  // pieces where the street's own canvas is smaller, as a phone's can be.
  copyTo(r, canvas, width, height, { car, shine }) {
    const room = r.getDrawingBufferSize(this.size),
      ratio = r.getPixelRatio();
    const wide = Math.min(width, Math.floor(room.x)),
      high = Math.min(height, Math.floor(room.y));
    if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);
    this.aim(width, height, car.userData.tall);
    this.fitTarget(wide, high);
    r.setRenderTarget(null);
    r.setScissorTest(true);
    for (let y = 0; y < height; y += high)
      for (let x = 0; x < width; x += wide) {
        const w = Math.min(wide, width - x),
          h = Math.min(high, height - y);
        r.setViewport(0, 0, w / ratio, h / ratio);
        r.setScissor(0, 0, w / ratio, h / ratio);
        this.camera.setViewOffset(width, height, x, y, w, h);
        this.paint(r, w, h, shine);
        ctx.drawImage(r.domElement, 0, room.y - h, w, h, x, y, w, h);
      }
  }

  // The picture's own target, kept while the street draws through one: at least `width` by `height`.
  fitTarget(width, height) {
    const { post } = this.view,
      samples = post?.samples ?? 4;
    const { width: w = 0, height: h = 0 } = this.target ?? {};
    if (post && w >= width && h >= height && this.target.samples === samples) return;
    this.target?.dispose();
    this.target = null;
    if (!post) return;
    this.target = new THREE.WebGLRenderTarget(Math.max(w, width), Math.max(h, height), {
      type: THREE.HalfFloatType,
      samples,
    });
    this.target.scissorTest = true;
  }

  pose(car, dt, { lightsOn = 0, brake = 0, hazards = false } = {}) {
    const u = car.userData;
    // (`v` stays out of it: a car standing still would hold its brake lamps on)
    u.brakeLevel = brake;
    syncCar(
      car,
      { x: u.stand, y: 0, psi: 0, delta: STEER, ax: BRAKING * brake, latAccel: 0, hazards },
      dt,
      this.time,
      lightsOn,
    );
    u.pool.visible = false;
  }

  // The car on show. `turn` is the turntable's angle (rad): 0 shows the car's right side, and a quarter more
  // its tail. `lamps` says which are lit, `ink` is the page's text colour, for the turntable, and `still`
  // jumps to where everything will come to rest. Returns whether something is still moving.
  draw(canvas, { width, height, turn, lamps = {}, dt = 0, still = false, ink = null }) {
    if (!this.car) return false;
    this.time = lamps.signal ? this.time + dt : 0;
    const ease = (now, on, rate) => (still ? on : now + (on - now) * Math.min(1, dt * rate));
    const { level } = this;
    for (const [name, rate] of [
      ["head", 9],
      ["brake", 14],
    ]) {
      level[name] = ease(level[name], lamps[name] ? 1 : 0, rate);
      if (Math.abs(level[name] - (lamps[name] ? 1 : 0)) < 0.004) level[name] = lamps[name] ? 1 : 0;
    }
    const u = this.car.userData;
    const dip = DIP * level.brake;
    if (still) Object.assign(u, { pitch: dip, pitchRate: 0 });
    this.borrow((r) => {
      syncCarLights(level.head);
      this.pose(this.car, still ? 1e-6 : dt, { lightsOn: level.head, brake: level.brake, hazards: !!lamps.signal });
      this.light(level.head);
      this.table.rotation.y = turn;
      if (turn !== this.turn) this.sun.shadow.needsUpdate = true;
      this.turn = turn;
      this.floorTable.rotation.y = turn;
      if (ink) this.disc.material.color.set(ink);
      this.pool.material.opacity = 0.5 * level.head;
      this.pool.position.x = u.headlampPosition.x + u.stand + 1.3;
      // (a lamp glares toward whoever it points at)
      const facing = Math.max(0, -Math.sin(turn)),
        leaving = Math.max(0, Math.sin(turn));
      this.car.traverse((o) => {
        if (o.isSprite && !this.glows.includes(o)) o.material.opacity *= leaving ** 0.6;
      });
      for (const glow of this.glows) {
        glow.material.opacity = 0.85 * level.head * facing ** 0.6;
        glow.scale.setScalar(0.35 + 0.75 * facing);
        glow.visible = glow.material.opacity > 0.02;
      }
      this.copyTo(r, canvas, width, height, { car: this.car, shine: true });
    });
    const settled = (name) => level[name] === (lamps[name] ? 1 : 0);
    const rocking = Math.abs(u.pitchRate ?? 0) > 2e-4 || Math.abs(u.pitch - dip) > 2e-4;
    return !settled("head") || !settled("brake") || !!lamps.signal || rocking;
  }

  // A small picture of one car for its tile, at the same scale as the others.
  portrait(canvas, modelId, paint, { width, height, turn }) {
    const car = this.build(modelId, paint);
    const shown = this.car;
    if (shown) shown.visible = false;
    this.table.add(car);
    try {
      this.borrow((r) => {
        syncCarLights(0);
        this.pose(car, 0);
        this.light(0);
        this.table.rotation.y = turn;
        this.sun.shadow.needsUpdate = true;
        this.copyTo(r, canvas, width, height, { car, shine: false });
      });
    } finally {
      retireActor(car);
      if (shown) shown.visible = true;
      this.sun.shadow.needsUpdate = true;
      this.turn = null;
    }
  }

  // Everything the stage made goes, and with it what the garage's cars put on the graphics card, except
  // for what the street draws too (the car being driven shares its shapes and paint with its twin here).
  dispose() {
    this.removeCar();
    const street = { geometries: new Set(), materials: new Set(), textures: new Set() };
    for (const root of [this.view.scene, this.view.later]) {
      root?.traverse((o) => {
        if (o.geometry) street.geometries.add(o.geometry);
        if (!o.material) return;
        for (const material of [o.material].flat()) {
          street.materials.add(material);
          if (material?.map) street.textures.add(material.map);
        }
      });
    }
    for (const geometry of this.seen.geometries) if (!street.geometries.has(geometry)) geometry.dispose();
    for (const material of this.seen.materials) {
      if (street.materials.has(material)) continue;
      // (a contact shadow's own picture; the glows and the number plate are the street's as well)
      if (material.map?.isDataTexture && !street.textures.has(material.map)) material.map.dispose();
      if (material.userData.batchTint === "car-paint" || material.map?.isDataTexture) material.dispose();
    }
    this.seen.geometries.clear();
    this.seen.materials.clear();
    this.dropStandIns();
    for (const light of this.shadowed) light.dispose();
    this.environment.dispose();
    this.target?.dispose();
    this.disc.material.map.dispose();
    for (const { geometry, material } of [this.disc, this.pool]) {
      geometry.dispose();
      material.dispose();
    }
    for (const glow of this.glows) glow.material.dispose();
    this.fade.geometry.dispose();
    this.fade.material.dispose();
    this.picture.material.dispose();
    this.scene.clear();
    this.floor.clear();
    this.target = null;
    this.streetLights = null;
  }
}
