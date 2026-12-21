// Tau Ceti IV and the UESC Marathon for the Remastered hero.
// Textures come from tools/bake_planet.py, the ship from the game's menu scene through tools/export_colony.py.
import * as THREE from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";

const canvas = document.getElementById("planet-hd");
const modern = document.getElementById("modern");
const rot = document.getElementById("rot");
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;

const RADIUS = 10;
const SUN = new THREE.Vector3(-0.62, 0.5, 0.6).normalize();
const SPIN = 0.035; // radians per second, same pace as the Classic ASCII planet

const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.92;
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 1, 400);

// Stars and the glare of Tau Ceti, drawn behind everything in screen space
const sky = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  depthTest: false,
  depthWrite: false,
  uniforms: { res: { value: new THREE.Vector2() }, sun: { value: new THREE.Vector2() } },
  vertexShader: "void main() { gl_Position = vec4(position.xy, 0.999, 1.0); }",
  fragmentShader: `
    uniform vec2 res, sun;
    float hash(vec3 p) { p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
    void main() {
      vec2 uv = (gl_FragCoord.xy - 0.5 * res) / res.y;
      vec2 cell = floor(gl_FragCoord.xy / max(1.0, res.y / 520.0));
      float star = step(0.9968, hash(vec3(cell, 3.0)));
      vec3 col = star * mix(vec3(0.55, 0.68, 0.8), vec3(1.0, 0.9, 0.78), hash(vec3(cell, 5.0))) * pow(hash(vec3(cell, 7.0)), 2.0) * 1.4;
      vec2 ds = uv - sun;
      col += vec3(1.0, 0.86, 0.64) * (0.0014 / (dot(ds, ds) + 0.00025));
      col += vec3(1.0, 0.8, 0.56) * 0.45 * exp(-abs(ds.y) * 300.0) * exp(-abs(ds.x) * 4.5);
      col += vec3(0.4, 0.65, 1.0) * 0.06 * exp(-length(ds) * 2.6);
      gl_FragColor = vec4(col, 1.0);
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
  uniforms: {
    albedo: { value: null }, surface: { value: null }, clouds: { value: null },
    sun: { value: SUN }, texel: { value: new THREE.Vector2(1 / 4096, 1 / 2048) }, cloudShift: { value: 0 },
  },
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
    uniform sampler2D albedo, surface, clouds;
    uniform vec3 sun;
    uniform vec2 texel;
    uniform float cloudShift;
    varying vec2 vUv;
    varying vec3 vNormal, vView;
    void main() {
      vec3 n = normalize(vNormal);
      vec4 s = texture2D(surface, vUv);
      // Relief from the height channel, along the longitude and latitude tangents
      float hx = texture2D(surface, vUv + vec2(texel.x, 0.0)).r - texture2D(surface, vUv - vec2(texel.x, 0.0)).r;
      float hy = texture2D(surface, vUv + vec2(0.0, texel.y)).r - texture2D(surface, vUv - vec2(0.0, texel.y)).r;
      vec3 east = normalize(cross(vec3(0.0, 1.0, 0.0), n) + 1e-4);
      vec3 north = cross(n, east);
      vec3 bump = normalize(n - (east * hx + north * hy) * 9.0);
      float geo = dot(n, sun);
      float day = smoothstep(-0.12, 0.3, geo);
      float lit = max(dot(bump, sun), 0.0) * day;
      vec3 base = texture2D(albedo, vUv).rgb;
      float shade = 1.0 - 0.55 * texture2D(clouds, vUv + vec2(cloudShift - 0.0025, -0.002)).r;
      vec3 sunlight = mix(vec3(1.0, 0.55, 0.3), vec3(1.0, 0.95, 0.88), smoothstep(0.0, 0.35, geo)) * 1.7;
      vec3 col = base * lit * shade * sunlight;
      // Oceans mirror the sun, stronger toward the limb
      vec3 h = normalize(sun + vView);
      float fresnel = 0.02 + 0.98 * pow(1.0 - max(dot(n, vView), 0.0), 5.0);
      float glint = pow(max(dot(n, h), 0.0), 260.0) * 9.0 + pow(max(dot(n, h), 0.0), 36.0) * 0.35;
      col += s.g * shade * day * (glint * vec3(1.0, 0.9, 0.75) + fresnel * vec3(0.25, 0.45, 0.7) * 0.6);
      // Colony lights on the night side
      float night = smoothstep(0.06, -0.18, geo);
      col += s.b * night * (1.0 - texture2D(clouds, vUv + vec2(cloudShift, 0.0)).r) * vec3(1.0, 0.62, 0.28) * 2.2;
      // Thin blue air over the disc, brighter at grazing angles
      float rim = pow(1.0 - max(dot(n, vView), 0.0), 2.6);
      col += vec3(0.25, 0.55, 1.0) * rim * smoothstep(-0.3, 0.5, geo) * 0.8 + vec3(0.04, 0.09, 0.18) * day * 0.35;
      gl_FragColor = vec4(col, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const ground = new THREE.Mesh(new THREE.SphereGeometry(RADIUS, 256, 128), surfaceMaterial);
planet.add(ground);

const cloudMaterial = new THREE.ShaderMaterial({
  transparent: true,
  depthWrite: false,
  uniforms: { clouds: { value: null }, sun: { value: SUN } },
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
    uniform sampler2D clouds;
    uniform vec3 sun;
    varying vec2 vUv;
    varying vec3 vNormal, vView;
    void main() {
      vec3 n = normalize(vNormal);
      float c = texture2D(clouds, vUv).r;
      float geo = dot(n, sun);
      float lit = smoothstep(-0.1, 0.35, geo) * (0.35 + 0.65 * max(geo, 0.0));
      vec3 tint = mix(vec3(1.0, 0.6, 0.38), vec3(1.0), smoothstep(0.0, 0.3, geo));
      float edge = smoothstep(0.0, 0.25, dot(n, vView));
      gl_FragColor = vec4(tint * lit * 1.35, c * 0.85 * edge);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
});
const cloudLayer = new THREE.Mesh(new THREE.SphereGeometry(RADIUS * 1.008, 192, 96), cloudMaterial);
planet.add(cloudLayer);

// Atmosphere halo, a back-faced shell that glows where the limb faces Tau Ceti
const halo = new THREE.Mesh(new THREE.SphereGeometry(RADIUS * 1.09, 128, 64), new THREE.ShaderMaterial({
  side: THREE.BackSide,
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  uniforms: { sun: { value: SUN }, inner: { value: RADIUS } },
  vertexShader: `
    varying vec3 vWorld, vCenter;
    void main() {
      vec4 world = modelMatrix * vec4(position, 1.0);
      vWorld = world.xyz;
      vCenter = (modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
      gl_Position = projectionMatrix * viewMatrix * world;
    }`,
  fragmentShader: `
    uniform vec3 sun;
    uniform float inner;
    varying vec3 vWorld, vCenter;
    void main() {
      vec3 center = vCenter;
      vec3 ray = normalize(vWorld - cameraPosition);
      vec3 oc = cameraPosition - center;
      float closest = length(oc - ray * dot(oc, ray)); // distance of the sight line to the planet center
      float height = (closest - inner) / (inner * 0.09);
      float glow = exp(-max(height, 0.0) * 4.2) * smoothstep(-0.6, 0.0, -height + 0.6);
      vec3 toward = normalize(oc - ray * dot(oc, ray));
      float side = smoothstep(-0.35, 0.7, dot(toward, sun));
      gl_FragColor = vec4(vec3(0.3, 0.62, 1.0) * glow * side * 1.7, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }`,
}));
world.add(halo);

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
      void main() {
        vec3 n = normalize(vNormal);
        vec3 col = paint;
        float lights = 0.;
        if (rock) {
          float h = noise(local * 3.) + .35 * noise(local * 14.) + .15 * noise(local * 60.);
          if (abs(local.y + .085 * local.x) < .42 + .31 * (h - .65) || (local.z > .15 && abs(local.x + .22) < .085)) discard;
          n = normalize(cross(dFdx(vViewPos), dFdy(vViewPos)));
          if (n.z < 0.) n = -n;
          col = mix(vec3(.055, .055, .066), vec3(.23, .21, .19), smoothstep(.56, .69, h)) * (.65 + .33 * hash(floor(local * 180.)));
          if (!gl_FrontFacing) col *= .08;
        } else {
          vec2 uv = vec2(local.x * 3., (local.z + local.y) * 13.);
          col *= .3 + .48 * hash(vec3(floor(uv), 0.));
          if (fract(uv.x) < .022 || fract(uv.y) < .055) col *= .18;
          if (fract(uv.y) < .14 && hash(vec3(floor(uv * vec2(7., 1.)), 1.)) > .76) lights = .85;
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
function place(seconds) {
  planet.rotation.y = seconds * SPIN;
  cloudLayer.rotation.y = seconds * SPIN * 0.18;
  surfaceMaterial.uniforms.cloudShift.value = -(seconds * SPIN * 0.18) / (Math.PI * 2);
  const angle = 4.15 + seconds * 0.03;
  ship.position.set(Math.cos(angle) * ORBIT, 0, -Math.sin(angle) * ORBIT);
  ship.rotation.set(0.12, angle + Math.PI / 2, 0.18 + 0.04 * Math.sin(seconds * 0.4)); // keel along the orbit, a slow roll
  const center = world.getWorldPosition(new THREE.Vector3());
  for (const m of ship.userData.materials || []) m.uniforms.center.value.copy(center);
  rot.textContent = `Rot ${((THREE.MathUtils.radToDeg(planet.rotation.y)) % 360).toFixed(1).padStart(5, "0")}°`;
}

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.32, 0.55, 0.9);
composer.addPass(bloom);
composer.addPass(new OutputPass());

function resize() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (!w || !h) return;
  const ratio = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(ratio);
  renderer.setSize(w, h, false);
  composer.setPixelRatio(ratio);
  composer.setSize(w, h);
  const aspect = w / h, wide = aspect > 1.1;
  camera.aspect = aspect;
  // Keep the framing of the hero: planet right of the green card on wide screens, centred on phones
  const share = Math.min(0.36, 0.4 * aspect);
  const visible = RADIUS / share;
  camera.position.set(0, 0, visible / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
  camera.updateProjectionMatrix();
  world.position.set((wide ? 0.16 * aspect - 0.05 : 0) * visible, (wide ? 0.06 : 0.02) * visible, 0);
  sky.material.uniforms.res.value.set(w * ratio, h * ratio);
  sky.material.uniforms.sun.value.set(-0.5 * aspect + 0.1, 0.28);
}

const loader = new THREE.TextureLoader();
const size = Math.max(canvas.clientWidth, canvas.clientHeight) * Math.min(devicePixelRatio || 1, 2) > 1400 ? "4k" : "2k";
const texture = name => loader.loadAsync(`planet/${name}-${size}.webp`).then(t => {
  t.colorSpace = name === "albedo" ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.wrapS = THREE.RepeatWrapping;
  return t;
});
planet.visible = false;
ship.visible = false;
const [albedo, surface, clouds, colony] = await Promise.all([
  texture("albedo"), texture("surface"), texture("clouds"), fetch("planet/colony.json").then(r => r.json()),
]);
Object.assign(surfaceMaterial.uniforms, { albedo: { value: albedo }, surface: { value: surface }, clouds: { value: clouds } });
surfaceMaterial.uniforms.texel.value.set(1 / surface.image.width, 1 / surface.image.height);
cloudMaterial.uniforms.clouds.value = clouds;
buildShip(colony);
planet.visible = ship.visible = true;

let onScreen = true;
new IntersectionObserver(([entry]) => (onScreen = entry.isIntersecting)).observe(canvas);
addEventListener("resize", () => { resize(); if (reduced) frame(20); });
resize();
const frame = seconds => { place(seconds); composer.render(); };
frame(reduced ? 20 : performance.now() / 1000);
if (!reduced) renderer.setAnimationLoop(now => { if (onScreen && !modern.hidden) frame(now / 1000); });
