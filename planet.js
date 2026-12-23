// Tau Ceti IV and the UESC Marathon for the Remastered hero.
// Textures come from tools/bake_planet.py, the ship from the game's menu scene through tools/export_colony.py.
// Everything that does not change per frame is baked: clouds and their shadows sit in the albedo,
// relief is a normal map, and the atmosphere halo is drawn in the sky pass. One sphere, two texture reads.
import * as THREE from "three";

const canvas = document.getElementById("planet-hd");
const modern = document.getElementById("modern");
const rot = document.getElementById("rot");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const RADIUS = 10;
const SUN_START = new THREE.Vector3(-0.62, 0.5, 0.6).normalize();
const SUN = SUN_START.clone(); // shared by every material, follows the camera orbit in place()
const UP = new THREE.Vector3(0, 1, 0);
const SPIN = 0.035; // radians per second, same pace as the Classic ASCII planet
const FPS = 30; // the planet turns a fraction of a degree per frame, 30 is plenty
const MAX_RATIO = 1.5;

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 1, 400);
const VIEW = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)); // screen height at distance 1

// Stars, the glare of Tau Ceti and the planet's atmosphere halo, in one screen-space pass behind everything
const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: {
    res: { value: new THREE.Vector2() }, sun: { value: new THREE.Vector2() },
    planet: { value: new THREE.Vector2() }, radius: { value: 0.3 }, light: { value: new THREE.Vector2() },
    turn: { value: 0 }, view: { value: VIEW },
  },
  vertexShader: "void main() { gl_Position = vec4(position.xy, 0.999, 1.0); }",
  fragmentShader: `
    uniform vec2 res, sun, planet, light;
    uniform float radius, turn, view;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
      // Stars sit on a cylinder around the camera, 610 cells per lap with at most one round star each
      vec3 dir = vec3(uv * view, -1.0);
      vec2 grid = vec2(mod(atan(dir.x, dir.z) - turn, 6.2831853) / 6.2831853 * 610.0, dir.y / length(dir.xz) * 97.0);
      vec2 cell = floor(grid);
      vec2 spot = 0.15 + 0.7 * vec2(hash(vec3(cell, 11.0)), hash(vec3(cell, 13.0)));
      float px = length(fract(grid) - spot) * res.y / (97.0 * view);
      float size = max(1.0, res.y / 520.0) * 0.6;
      float star = step(0.68, hash(vec3(cell, 3.0))) * (1.0 - smoothstep(size - 0.5, size + 0.5, px));
      vec3 col = star * mix(vec3(0.55, 0.68, 0.8), vec3(1.0, 0.9, 0.78), hash(vec3(cell, 5.0))) * pow(hash(vec3(cell, 7.0)), 2.0) * 1.4;
      vec2 ds = uv - sun;
      col += vec3(1.0, 0.86, 0.64) * (0.0014 / (dot(ds, ds) + 0.00025));
      col += vec3(1.0, 0.8, 0.56) * 0.45 * exp(-abs(ds.y) * 300.0) * exp(-abs(ds.x) * 4.5);
      col += vec3(0.4, 0.65, 1.0) * 0.06 * exp(-length(ds) * 2.6);
      vec2 dp = uv - planet;
      float height = (length(dp) - radius) / (radius * 0.09);
      float side = smoothstep(-0.35, 0.7, dot(normalize(dp), light));
      col *= smoothstep(-0.02, 0.4, height); // stars do not shine through the air
      col += vec3(0.28, 0.72, 0.85) * exp(-max(height, 0.0) * 4.2) * side * 1.5;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
sky.frustumCulled = false;
sky.renderOrder = -1;
scene.add(sky);

const world = new THREE.Group();
scene.add(world);
const planet = new THREE.Group();
world.add(planet);

const surfaceMaterial = new THREE.ShaderMaterial({
  uniforms: { albedo: { value: null }, surface: { value: null }, sun: { value: SUN } },
  vertexShader: `
    varying vec2 vUv;
    varying vec3 vNormal, vView;
    void main() {
      vUv = uv;
      vec4 world = modelMatrix * vec4(position, 1.0);
      vNormal = normalize(mat3(modelMatrix) * normal);
      vView = normalize(cameraPosition - world.xyz);
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: `
    uniform sampler2D albedo, surface;
    uniform vec3 sun;
    varying vec2 vUv;
    varying vec3 vNormal, vView;
    void main() {
      vec3 n = normalize(vNormal);
      vec4 s = texture2D(surface, vUv); // normal xy, ocean, city lights
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), n) + 1e-4);
      vec3 north = cross(n, east);
      vec2 t = s.xy * 2.0 - 1.0;
      vec3 bump = normalize(east * t.x + north * t.y + n * sqrt(max(1.0 - dot(t, t), 0.0)));
      float geo = dot(n, sun);
      float day = smoothstep(-0.12, 0.3, geo);
      vec3 sunlight = mix(vec3(1.0, 0.55, 0.3), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 0.35, geo)) * 1.7;
      vec3 col = texture2D(albedo, vUv).rgb * max(dot(bump, sun), 0.0) * day * sunlight;
      // Oceans mirror the sun, stronger toward the limb
      float facing = max(dot(n, vView), 0.0);
      float spec = max(dot(n, normalize(sun + vView)), 0.0);
      float glint = pow(spec, 260.0) * 9.0 + pow(spec, 36.0) * 0.35;
      col += s.b * day * (glint * vec3(1.0, 0.9, 0.75) + (0.02 + 0.98 * pow(1.0 - facing, 5.0)) * vec3(0.08, 0.22, 0.24));
      // Colony lights on the night side
      col += s.a * smoothstep(0.06, -0.18, geo) * vec3(1.0, 0.62, 0.28) * 2.2;
      // Thin teal air over the disc, brighter at grazing angles
      col += vec3(0.2, 0.6, 0.7) * pow(1.0 - facing, 3.2) * smoothstep(-0.3, 0.5, geo) * 0.6 + vec3(0.03, 0.09, 0.1) * day * 0.15;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
planet.add(new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 160, 80), surfaceMaterial));

// The UESC Marathon, rebuilt from the menu scene of the game (Marathon/view/colony.tscn)
const orbit = new THREE.Group();
orbit.rotation.set(-0.34, 0, 0.22);
world.add(orbit);
const ship = new THREE.Group();
orbit.add(ship);

function hullMaterial({ rock, paint }) {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    uniforms: {
      rock: { value: rock }, paint: { value: new THREE.Color().setRGB(...paint, THREE.SRGBColorSpace) },
      sun: { value: SUN }, center: { value: new THREE.Vector3() }, radius: { value: RADIUS },
    },
    vertexShader: `
      uniform bool rock;
      varying vec3 local, vViewPos, vWorld, vNormal;
      float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      float noise(vec3 p) {
        vec3 i = floor(p), f = smoothstep(vec3(0.), vec3(1.), fract(p));
        vec4 a = vec4(hash(i), hash(i + vec3(1,0,0)), hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)));
        i.z += 1.;
        vec4 b = vec4(hash(i), hash(i + vec3(1,0,0)), hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)));
        vec4 v = mix(a, b, f.z);
        return mix(mix(v.x, v.y, f.x), mix(v.z, v.w, f.x), f.y);
      }
      void main() {
        local = position;
        vec3 p = position;
        if (rock) p *= .93 + .11 * noise(local * 2.) + .04 * noise(local * 9.) + .016 * noise(local * 24.);
        vec4 world = modelMatrix * vec4(p, 1.0);
        vWorld = world.xyz;
        vec4 view = viewMatrix * world;
        vViewPos = view.xyz;
        vNormal = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * view;
      }`,
    fragmentShader: `
      uniform bool rock;
      uniform vec3 paint, sun, center;
      uniform float radius;
      varying vec3 local, vViewPos, vWorld, vNormal;
      float hash(vec3 p) { p = fract(p * .1031); p += dot(p, p.yzx + 33.33); return fract((p.x + p.y) * p.z); }
      float noise(vec3 p) {
        vec3 i = floor(p), f = smoothstep(vec3(0.), vec3(1.), fract(p));
        vec4 a = vec4(hash(i), hash(i + vec3(1,0,0)), hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)));
        i.z += 1.;
        vec4 b = vec4(hash(i), hash(i + vec3(1,0,0)), hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)));
        vec4 v = mix(a, b, f.z);
        return mix(mix(v.x, v.y, f.x), mix(v.z, v.w, f.x), f.y);
      }
      float lod(float cellsPerPixel) { return 1. - smoothstep(.3, .7, cellsPerPixel); }
      void main() {
        vec3 n = normalize(vNormal);
        vec3 col = paint;
        float lights = 0.;
        if (rock) {
          float fw = length(fwidth(local));
          float h = noise(local * 3.) + .35 * mix(.5, noise(local * 14.), lod(fw * 14.)) + .15 * mix(.5, noise(local * 60.), lod(fw * 60.));
          if (abs(local.y + .085 * local.x) < .42 + .31 * (h - .65) || (local.z > .15 && abs(local.x + .22) < .085)) discard;
          n = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
          if (n.z < 0.) n = -n;
          col = mix(vec3(.055, .055, .066), vec3(.23, .21, .19), smoothstep(.56, .69, h)) * (.65 + .33 * mix(.5, hash(floor(local * 180.)), lod(fw * 180.)));
          if (!gl_FrontFacing) col *= .08;
        } else {
          vec2 uv = vec2(local.x * 3., (local.z + local.y) * 13.);
          // Detail smaller than a pixel fades to its average instead of shimmering
          vec2 duv = fwidth(uv);
          col *= .3 + .48 * mix(.5, hash(vec3(floor(uv), 0.)), lod(max(duv.x, duv.y)));
          vec2 f = fract(uv);
          float seam = max(mix(.022, 1. - smoothstep(.022 - duv.x, .022 + duv.x, f.x), lod(duv.x * 4.)),
                           mix(.055, 1. - smoothstep(.055 - duv.y, .055 + duv.y, f.y), lod(duv.y * 4.)));
          col *= mix(1., .18, seam);
          float window = (1. - smoothstep(.14 - duv.y, .14 + duv.y, f.y)) * step(.76, hash(vec3(floor(uv * vec2(7., 1.)), 1.)));
          lights = .85 * mix(.034, window, lod(max(duv.x * 7., duv.y * 4.)));
        }
        // Same lighting as the game menu, with the light following Tau Ceti and the planet casting its shadow
        vec3 light = normalize((viewMatrix * vec4(sun, 0.0)).xyz);
        vec3 oc = vWorld - center;
        float b = dot(oc, sun), c = dot(oc, oc) - radius * radius;
        float shadow = (b < 0.0 && b * b - c > 0.0) ? 0.12 : 1.0;
        float diffuse = max(0., dot(n, light)) * shadow;
        float edge = pow(1. - abs(dot(n, normalize(-vViewPos))), 3.);
        gl_FragColor = vec4(col * (vec3(.085, .13, .26) + diffuse * 1.55) + vec3(.15, .38, .85) * edge * .36 + lights * vec3(.75, .92, 1.), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  });
}

function buildShip({ meshes, materials, nodes }) {
  const geometry = {};
  for (const [id, mesh] of Object.entries(meshes)) {
    if (mesh.type === "SphereMesh") geometry[id] = new THREE.SphereGeometry(mesh.radius, mesh.radial_segments, mesh.rings);
    else if (mesh.type === "TorusMesh") geometry[id] = new THREE.TorusGeometry((mesh.inner_radius + mesh.outer_radius) / 2, (mesh.outer_radius - mesh.inner_radius) / 2, 16, 128).rotateX(Math.PI / 2); // Godot tori lie flat around Y
    else geometry[id] = new THREE.BoxGeometry(1, 1, 1);
  }
  const material = Object.fromEntries(Object.entries(materials).map(([id, m]) => [id, hullMaterial(m)]));
  for (const node of nodes) {
    const part = new THREE.Mesh(geometry[node.mesh], material[node.material]);
    part.position.fromArray(node.position);
    part.rotation.set(...node.rotation, "YXZ"); // Godot's default Euler order
    part.scale.fromArray(node.scale);
    ship.add(part);
  }
  ship.scale.setScalar(0.55);
  ship.userData.materials = Object.values(material);
}

const ORBIT = RADIUS * 1.42;
const center = new THREE.Vector3();
const sunView = new THREE.Vector3(); // where the sun disc is drawn before any drag, set in resize()
const disc = new THREE.Vector3();
let turn = 0; // radians the visitor orbited the camera by dragging
// The camera stays put and the whole universe turns around the planet, which looks the same and keeps the framing
function orbitCamera() {
  world.rotation.y = turn;
  // The opening shot cheats: the disc is behind the planet yet lights its front, 1.9 rad apart.
  // That gap closes along the orbit, so the planet goes dark when the sun passes behind it.
  const lap = THREE.MathUtils.euclideanModulo(turn, 2 * Math.PI), { smoothstep } = THREE.MathUtils;
  const gap = 1.9 * (smoothstep(lap, 0, 5.24) - smoothstep(lap, 5.24, 2 * Math.PI));
  SUN.copy(SUN_START).applyAxisAngle(UP, turn - gap);
  const u = sky.material.uniforms;
  u.turn.value = lap;
  u.light.value.set(SUN.x, SUN.y).normalize();
  disc.copy(sunView).applyAxisAngle(UP, turn);
  if (disc.z < -0.01) u.sun.value.set(disc.x, disc.y).divideScalar(-disc.z * VIEW);
  else u.sun.value.set(100, 0); // behind the camera
}
function place(seconds) {
  orbitCamera();
  planet.rotation.y = seconds * SPIN;
  const angle = 4.15 + seconds * 0.03;
  ship.position.set(Math.cos(angle) * ORBIT, 0, -Math.sin(angle) * ORBIT);
  ship.rotation.set(0.12, angle + Math.PI / 2, 0.18 + 0.04 * Math.sin(seconds * 0.4)); // keel along the orbit, a slow roll
  world.getWorldPosition(center);
  for (const m of ship.userData.materials || []) m.uniforms.center.value.copy(center);
  rot.textContent = `Rot ${THREE.MathUtils.euclideanModulo(THREE.MathUtils.radToDeg(planet.rotation.y + turn), 360).toFixed(1).padStart(5, "0")}°`;
}

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = Math.min(devicePixelRatio || 1, MAX_RATIO);
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  const aspect = w / h, wide = aspect > 1.1;
  camera.aspect = aspect;
  // Keep the framing of the hero: planet right of the green card on wide screens, centred on phones
  const share = Math.min(0.36, 0.4 * aspect);
  const visible = RADIUS / share;
  camera.position.set(0, 0, visible / VIEW);
  camera.updateProjectionMatrix();
  camera.updateMatrixWorld();
  world.position.set((wide ? 0.16 * aspect - 0.05 : 0) * visible, (wide ? 0.06 : 0.02) * visible, 0);
  const u = sky.material.uniforms;
  u.res.value.set(w * ratio, h * ratio);
  sunView.set((-0.5 * aspect + 0.1) * VIEW, 0.28 * VIEW, -1);
  // Where the planet lands on screen, in the sky pass units (screen height = 1)
  const ndc = world.position.clone().project(camera);
  u.planet.value.set(ndc.x * 0.5 * aspect, ndc.y * 0.5);
  const distance = camera.position.distanceTo(world.position);
  u.radius.value = Math.tan(Math.asin(RADIUS / distance)) / VIEW;
}

const loader = new THREE.TextureLoader();
// 4K takes four times the memory and download of 2K: only for large canvases on machines that can afford it
const strong = (navigator.deviceMemory ?? 8) >= 8 && (navigator.hardwareConcurrency ?? 4) >= 8 && !navigator.connection?.saveData;
const size = strong && Math.max(canvas.clientWidth, canvas.clientHeight) * Math.min(devicePixelRatio || 1, MAX_RATIO) > 1200 ? "4k" : "2k";
const texture = name => loader.loadAsync(`planet/${name}-${size}.webp`).then(t => {
  t.colorSpace = name === "albedo" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  t.wrapS = THREE.RepeatWrapping;
  return t;
});
planet.visible = false;
ship.visible = false;
const [albedo, surface, colony] = await Promise.all([texture("albedo"), texture("surface"), fetch("planet/colony.json").then(r => r.json())]);
surfaceMaterial.uniforms.albedo.value = albedo;
surfaceMaterial.uniforms.surface.value = surface;
buildShip(colony);
planet.visible = ship.visible = true;

let onScreen = true;
new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting)).observe(canvas);
const frame = seconds => { place(seconds); renderer.render(scene, camera); };
addEventListener("resize", () => { resize(); frame(reduced ? 20 : performance.now() / 1000); });
resize();
frame(reduced ? 20 : performance.now() / 1000);

// Drag to orbit, sideways only: vertical swipes keep scrolling the page
let grabX = null, velocity = 0, lastTurn = 0;
canvas.addEventListener("pointerdown", e => {
  if (!e.isPrimary || e.button !== 0) return;
  canvas.setPointerCapture(e.pointerId);
  grabX = e.clientX;
});
canvas.addEventListener("pointermove", e => {
  if (grabX === null || !e.isPrimary) return;
  turn += (e.clientX - grabX) / (sky.material.uniforms.radius.value * canvas.clientHeight); // the ground follows the pointer
  grabX = e.clientX;
  if (reduced) frame(20);
});
canvas.addEventListener("lostpointercapture", e => { if (e.isPrimary) grabX = null; });

let last = 0;
if (!reduced) renderer.setAnimationLoop(now => {
  const moving = grabX !== null || Math.abs(velocity) > 0.01; // full frame rate only while the visitor orbits
  if (!onScreen || modern.hidden || (!moving && now - last < 1000 / FPS - 2)) return;
  const dt = Math.min(Math.max(now - last, 1) / 1000, 0.1);
  last = now;
  if (grabX !== null) velocity += ((turn - lastTurn) / dt - velocity) * (1 - Math.exp(-dt * 20));
  else if (moving) { turn += velocity * dt; velocity *= Math.exp(-dt * 1.8); }
  lastTurn = turn;
  frame(now / 1000);
});
