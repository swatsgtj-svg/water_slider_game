import * as THREE from './vendor/three.module.js';
import {
  G, COURSES, POSTURES, ROUTE, USA_KM, VIS_M_PER_KM,
  buildTrack, sampleTrack, SliderSim, WaterSim, judgeStart, splashSpeed, rankTitle, makeRng,
} from './physics.js';
import { drawMap } from './minimap.js';
import { Sfx } from './audio.js';
import { isOnline, fetchTop, submitScore, getPlayerName, setPlayerName, cleanName } from './leaderboard.js';

// ============================================================
//  基本セットアップ
// ============================================================
const canvas = document.getElementById('game');
// スマホ（タッチ端末）を前提に、描画の重さもここで調整する
const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
if (isTouch) document.body.classList.add('touch');
const buzz = (ms) => { try { if (isTouch && navigator.vibrate) navigator.vibrate(ms); } catch { /* 非対応 */ } };
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, isTouch ? 1.5 : 2));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xbfe3ff, 250, 2600);
const camera = new THREE.PerspectiveCamera(68, window.innerWidth / window.innerHeight, 0.05, 7000);
scene.add(camera);

const hemi = new THREE.HemisphereLight(0xdff3ff, 0x4a7a4a, 1.25);
scene.add(hemi);
const sun = new THREE.DirectionalLight(0xfff2d6, 2.2);
sun.position.set(-300, 500, 200);
scene.add(sun);

const sfx = new Sfx();
const $ = (id) => document.getElementById(id);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// ---- 空 ----------------------------------------------------
const skyUniforms = { top: { value: new THREE.Color(0x2a8cf0) }, bottom: { value: new THREE.Color(0xbfe3ff) } };
const sky = new THREE.Mesh(
  new THREE.SphereGeometry(5000, 32, 16),
  new THREE.ShaderMaterial({
    uniforms: skyUniforms, side: THREE.BackSide, depthWrite: false, fog: false,
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 bottom; varying vec3 vP;
      void main(){
        float h = clamp(vP.y * 1.8 + 0.04, 0.0, 1.0);
        gl_FragColor = vec4(mix(bottom, top, pow(h, 0.6)), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }),
);
sky.renderOrder = -1;
scene.add(sky);

const SKY_DAY = { top: new THREE.Color(0x2a8cf0), bottom: new THREE.Color(0xc4e6ff), hemi: 1.25, sun: 2.2 };
const SKY_SET = { top: new THREE.Color(0x3b3f8f), bottom: new THREE.Color(0xff9a5a), hemi: 0.8, sun: 1.2 };
const SKY_NIGHT = { top: new THREE.Color(0x050b24), bottom: new THREE.Color(0x1a2a55), hemi: 0.42, sun: 0.25 };
const tmpC1 = new THREE.Color(), tmpC2 = new THREE.Color();
// elev: 1 = 真昼, 0 = 夕方/朝, -1 = 真夜中
function setSky(elev) {
  let a, b, t;
  if (elev >= 0) { a = SKY_SET; b = SKY_DAY; t = Math.min(1, elev * 2.2); } else { a = SKY_SET; b = SKY_NIGHT; t = Math.min(1, -elev * 2.5); }
  skyUniforms.top.value.copy(tmpC1.copy(a.top).lerp(b.top, t));
  skyUniforms.bottom.value.copy(tmpC2.copy(a.bottom).lerp(b.bottom, t));
  scene.fog.color.copy(skyUniforms.bottom.value);
  hemi.intensity = a.hemi + (b.hemi - a.hemi) * t;
  sun.intensity = a.sun + (b.sun - a.sun) * t;
}
setSky(1);

// ============================================================
//  共通ユーティリティ
// ============================================================
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const up = V(0, 1, 0);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const lerp = (a, b, t) => a + (b - a) * t;
const mats = {};
function mat(color, opts = {}) {
  const key = color + JSON.stringify(opts);
  if (!mats[key]) mats[key] = new THREE.MeshLambertMaterial({ color, ...opts });
  return mats[key];
}

// a から b へ伸びるカプセル
const capCache = new Map();
function limb(a, b, r, material) {
  const len = a.distanceTo(b);
  const key = `${r.toFixed(3)}_${len.toFixed(2)}`;
  if (!capCache.has(key)) capCache.set(key, new THREE.CapsuleGeometry(r, Math.max(0.01, len), 4, 8));
  const m = new THREE.Mesh(capCache.get(key), material);
  m.position.copy(a).add(b).multiplyScalar(0.5);
  m.quaternion.setFromUnitVectors(up, b.clone().sub(a).normalize());
  return m;
}
function ball(p, r, material) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), material);
  m.position.copy(p);
  return m;
}

function textTexture(lines, { w = 1024, h = 256, bg = '#ffffff', fg = '#d0102a', font = 'bold 120px sans-serif', stroke = null } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  const ctx = c.getContext('2d');
  if (bg) { ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h); }
  ctx.fillStyle = fg; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  const arr = Array.isArray(lines) ? lines : [lines];
  arr.forEach((ln, i) => {
    ctx.font = typeof font === 'function' ? font(i) : font;
    const y = h / 2 + (i - (arr.length - 1) / 2) * (h / arr.length);
    if (stroke) { ctx.lineWidth = 10; ctx.strokeStyle = stroke; ctx.strokeText(ln, w / 2, y); }
    ctx.fillText(ln, w / 2, y);
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function signPlane(lines, width, height, opts) {
  const tex = textTexture(lines, opts);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(width, height), new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, transparent: !opts || !opts.bg ? true : false, fog: true }));
  return m;
}

// ============================================================
//  海
// ============================================================
const OCEAN_SIZE = 1400, OCEAN_SEG = isTouch ? 72 : 110;
const oceanGeo = new THREE.PlaneGeometry(OCEAN_SIZE, OCEAN_SIZE, OCEAN_SEG, OCEAN_SEG);
oceanGeo.rotateX(-Math.PI / 2);
const oceanBase = oceanGeo.attributes.position.array.slice();
const ocean = new THREE.Mesh(oceanGeo, new THREE.MeshPhongMaterial({ color: 0x1680c4, specular: 0xbfe6ff, shininess: 80, emissive: 0x03263f }));
scene.add(ocean);
// 遠くの海（平面）
const farOcean = new THREE.Mesh(new THREE.PlaneGeometry(12000, 12000).rotateX(-Math.PI / 2), new THREE.MeshPhongMaterial({ color: 0x1680c4, specular: 0x88bbdd, shininess: 40, emissive: 0x03263f }));
farOcean.position.y = -0.15;
scene.add(farOcean);

let waveAmp = 0.28;
function waveHeight(x, z, t) {
  return waveAmp * (
    0.55 * Math.sin(x * 0.055 + t * 1.1) +
    0.45 * Math.sin(z * 0.071 - t * 1.4 + x * 0.02) +
    0.30 * Math.sin((x + z) * 0.13 + t * 2.1) +
    0.18 * Math.sin((x - z * 0.7) * 0.31 - t * 2.9));
}
function updateOcean(cx, cz, t) {
  const step = OCEAN_SIZE / OCEAN_SEG;
  const ox = Math.round(cx / step) * step, oz = Math.round(cz / step) * step;
  ocean.position.set(ox, 0, oz);
  farOcean.position.x = ox; farOcean.position.z = oz;
  const p = oceanGeo.attributes.position.array;
  for (let i = 0; i < p.length; i += 3) {
    const x = oceanBase[i] + ox, z = oceanBase[i + 2] + oz;
    p[i + 1] = waveHeight(x, z, t);
  }
  oceanGeo.attributes.position.needsUpdate = true;
  oceanGeo.computeVertexNormals();
}

// 波しぶき・泡
const foamCount = 260;
const foam = new THREE.InstancedMesh(new THREE.CircleGeometry(0.6, 8).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.7 }), foamCount);
const foamPts = [];
{
  const r = makeRng(7);
  for (let i = 0; i < foamCount; i++) foamPts.push([r.rand() * 240 - 120, r.rand() * 240 - 120, 0.4 + r.rand() * 1.4]);
}
foam.frustumCulled = false;
scene.add(foam);
const dummy = new THREE.Object3D();
function updateFoam(cx, cz, t) {
  for (let i = 0; i < foamCount; i++) {
    const f = foamPts[i];
    const x = cx + (((f[0] - cx) % 240) + 360) % 240 - 120;
    const z = cz + (((f[1] - cz) % 240) + 360) % 240 - 120;
    dummy.position.set(x, waveHeight(x, z, t) + 0.05, z);
    dummy.scale.set(f[2], 1, f[2] * 1.8);
    dummy.rotation.set(0, f[2] * 3, 0);
    dummy.updateMatrix();
    foam.setMatrixAt(i, dummy.matrix);
  }
  foam.instanceMatrix.needsUpdate = true;
}

// 水しぶきパーティクル
const SPRAY_N = 500;
const sprayGeo = new THREE.BufferGeometry();
const sprayPos = new Float32Array(SPRAY_N * 3);
const sprayVel = new Float32Array(SPRAY_N * 3);
const sprayLife = new Float32Array(SPRAY_N);
sprayGeo.setAttribute('position', new THREE.BufferAttribute(sprayPos, 3));
const dotTex = (() => {
  const c = document.createElement('canvas'); c.width = c.height = 64;
  const x = c.getContext('2d'); const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(235,250,255,0.8)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return new THREE.CanvasTexture(c);
})();
const spray = new THREE.Points(sprayGeo, new THREE.PointsMaterial({ map: dotTex, color: 0xffffff, size: 0.45, transparent: true, opacity: 0.9, depthWrite: false }));
spray.frustumCulled = false;
scene.add(spray);
let sprayIdx = 0;
for (let i = 0; i < SPRAY_N; i++) sprayPos[i * 3 + 1] = -999;
function emitSpray(p, vel, spread, n) {
  for (let k = 0; k < n; k++) {
    const i = sprayIdx = (sprayIdx + 1) % SPRAY_N;
    sprayPos[i * 3] = p.x + (Math.random() - 0.5) * 0.6;
    sprayPos[i * 3 + 1] = p.y + Math.random() * 0.3;
    sprayPos[i * 3 + 2] = p.z + (Math.random() - 0.5) * 0.6;
    sprayVel[i * 3] = vel.x + (Math.random() - 0.5) * spread;
    sprayVel[i * 3 + 1] = vel.y + Math.random() * spread;
    sprayVel[i * 3 + 2] = vel.z + (Math.random() - 0.5) * spread;
    sprayLife[i] = 0.6 + Math.random() * 0.8;
  }
}
function updateSpray(dt) {
  for (let i = 0; i < SPRAY_N; i++) {
    if (sprayLife[i] <= 0) continue;
    sprayLife[i] -= dt;
    sprayVel[i * 3 + 1] -= G * dt;
    sprayPos[i * 3] += sprayVel[i * 3] * dt;
    sprayPos[i * 3 + 1] += sprayVel[i * 3 + 1] * dt;
    sprayPos[i * 3 + 2] += sprayVel[i * 3 + 2] * dt;
    if (sprayLife[i] <= 0 || sprayPos[i * 3 + 1] < -1) { sprayLife[i] = 0; sprayPos[i * 3 + 1] = -999; }
  }
  sprayGeo.attributes.position.needsUpdate = true;
}

// ============================================================
//  キャラクター（3人称用）
// ============================================================
const skin = mat(0xffc79a), suit = mat(0xff2d55), cap = mat(0xffe14d), goggle = mat(0x222244);
function buildPose(def) {
  const g = new THREE.Group();
  const P = (a) => V(a[0], a[1], a[2]);
  g.add(limb(P(def.hips), P(def.shoulders), 0.17, skin));
  g.add(ball(P(def.hips), 0.2, suit));
  const head = ball(P(def.head), 0.13, skin); g.add(head);
  const capM = ball(P(def.head).add(V(0, 0.02, 0)), 0.135, cap); capM.scale.set(1, 0.8, 1); g.add(capM);
  for (const s of [-1, 1]) {
    const hip = P(def.hips).add(V(0.1 * s, 0, 0));
    if (def.knee) {
      const knee = P(def.knee).multiply(V(s, 1, 1));
      g.add(limb(hip, knee, 0.08, skin));
      g.add(limb(knee, P(def.foot).multiply(V(s, 1, 1)), 0.07, skin));
    } else g.add(limb(hip, P(def.foot).multiply(V(s, 1, 1)), 0.08, skin));
    const sh = P(def.shoulders).add(V(0.2 * s, 0, 0));
    g.add(limb(sh, P(def.hand).multiply(V(s, 1, 1)), 0.06, skin));
  }
  // 浮き輪の代わりにボード
  const board = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.06, 1.3), mat(0x3ad1ff));
  board.position.set(0, 0.03, def.board || 0);
  g.add(board);
  return g;
}
const POSE_DEFS = [
  { hips: [0, 0.2, 0.25], shoulders: [0, 0.22, -0.35], head: [0, 0.26, -0.62], foot: [0.1, 0.16, 1.05], hand: [0.12, 0.24, -1.25], board: -0.3 }, // dive
  { hips: [0, 0.2, 0], shoulders: [0, 0.24, 0.55], head: [0, 0.3, 0.8], foot: [0.12, 0.16, -0.9], hand: [0.12, 0.34, 0.15], board: 0.1 }, // lie
  { hips: [0, 0.2, 0.1], shoulders: [0, 0.75, 0.16], head: [0, 0.98, 0.18], knee: [0.12, 0.45, -0.35], foot: [0.12, 0.14, -0.78], hand: [0.32, 0.2, 0.1], board: 0 }, // sit
  { hips: [0, 0.2, 0], shoulders: [0, 0.24, 0.55], head: [0, 0.3, 0.8], foot: [0.55, 0.16, -0.8], hand: [0.95, 0.2, 0.6], board: 0.1 }, // star
];
const rider = new THREE.Group();
const riderPoses = POSE_DEFS.map((d) => { const p = buildPose(d); rider.add(p); return p; });
rider.visible = false;
scene.add(rider);
function setRiderPose(i) { riderPoses.forEach((p, k) => { p.visible = k === i; }); }

// ---- 一人称で見える手足 ------------------------------------------
const fpBody = new THREE.Group();
camera.add(fpBody);
const fpSkin = new THREE.MeshLambertMaterial({ color: 0xffc79a, depthTest: true });
const fpPoses = [
  (g) => { // dive: 両手を前に
    for (const s of [-1, 1]) { g.add(limb(V(0.28 * s, -0.42, 0.05), V(0.16 * s, -0.28, -0.95), 0.06, fpSkin)); g.add(ball(V(0.15 * s, -0.27, -1.0), 0.07, fpSkin)); }
  },
  (g) => { // lie: 足先が見える
    for (const s of [-1, 1]) { g.add(limb(V(0.16 * s, -0.72, -0.1), V(0.16 * s, -0.56, -1.3), 0.1, fpSkin)); g.add(limb(V(0.16 * s, -0.55, -1.34), V(0.17 * s, -0.42, -1.39), 0.065, fpSkin)); }
    g.add(ball(V(0, -0.66, -0.25), 0.24, suit));
  },
  (g) => { // sit: ひざと足
    for (const s of [-1, 1]) {
      g.add(limb(V(0.15 * s, -0.95, -0.05), V(0.15 * s, -0.55, -0.55), 0.09, fpSkin));
      g.add(limb(V(0.15 * s, -0.55, -0.55), V(0.15 * s, -0.95, -1.0), 0.075, fpSkin));
      g.add(limb(V(0.35 * s, -0.55, -0.05), V(0.42 * s, -0.95, -0.35), 0.055, fpSkin));
    }
  },
  (g) => { // star: 手足を大きく広げる
    for (const s of [-1, 1]) {
      g.add(limb(V(0.3 * s, -0.45, 0.1), V(1.05 * s, -0.5, -0.35), 0.06, fpSkin));
      g.add(ball(V(1.08 * s, -0.5, -0.38), 0.07, fpSkin));
      g.add(limb(V(0.16 * s, -0.7, -0.1), V(0.55 * s, -0.55, -1.4), 0.085, fpSkin));
    }
  },
].map((fn) => { const g = new THREE.Group(); fn(g); fpBody.add(g); return g; });
function setFpPose(i) { fpPoses.forEach((p, k) => { p.visible = k === i; }); }
const EYE_HEIGHT = [0.32, 0.42, 0.92, 0.42];

// ============================================================
//  コースの世界を作る
// ============================================================
let world = null;

function stripeTexture(base, stripe) {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const ctx = c.getContext('2d');
  const b = new THREE.Color(base);
  ctx.fillStyle = '#' + b.getHexString(); ctx.fillRect(0, 0, 64, 256);
  // 端を少し暗く
  const gr = ctx.createLinearGradient(0, 0, 64, 0);
  gr.addColorStop(0, 'rgba(0,0,0,0.35)'); gr.addColorStop(0.2, 'rgba(0,0,0,0)'); gr.addColorStop(0.8, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(0,0,0,0.35)');
  ctx.fillStyle = gr; ctx.fillRect(0, 0, 64, 256);
  ctx.fillStyle = '#' + new THREE.Color(stripe).getHexString();
  ctx.fillRect(0, 0, 64, 26);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  ctx.fillRect(0, 128, 64, 8);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}
function streakTexture() {
  const c = document.createElement('canvas'); c.width = 64; c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = 'rgba(180,235,255,0.35)'; ctx.fillRect(0, 0, 64, 256);
  const r = makeRng(3);
  for (let i = 0; i < 40; i++) {
    ctx.fillStyle = `rgba(255,255,255,${0.3 + r.rand() * 0.5})`;
    ctx.fillRect(r.rand() * 64, r.rand() * 256, 1 + r.rand() * 2, 10 + r.rand() * 40);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

function buildWorld(course) {
  if (world) { scene.remove(world.group); world.group.traverse((o) => { if (o.geometry && !o.userData.shared) o.geometry.dispose(); }); }
  const tr = buildTrack(course);
  const group = new THREE.Group();
  const rad = course.radius, lipV = course.lip + 0.08;
  const sm = {};

  // ---- 滑り台本体 ----
  const ringN = 26, step = 2; // 1m ごと
  const rings = Math.floor((tr.n - 1) / step) + 1;
  const posArr = new Float32Array(rings * (ringN + 1) * 3);
  const uvArr = new Float32Array(rings * (ringN + 1) * 2);
  const idx = [];
  const leftEdge = [], rightEdge = [];
  for (let i = 0; i < rings; i++) {
    const s = Math.min(tr.length, i * step * tr.ds);
    sampleTrack(tr, s, sm);
    for (let j = 0; j <= ringN; j++) {
      const th = -lipV + 2 * lipV * j / ringN;
      const sn = Math.sin(th), c = Math.cos(th);
      const k = (i * (ringN + 1) + j);
      for (let a = 0; a < 3; a++) posArr[k * 3 + a] = sm.pos[a] + (sm.R[a] * sn - sm.N[a] * c) * rad;
      uvArr[k * 2] = j / ringN; uvArr[k * 2 + 1] = s / 5;
      if (j === 0 && i % 2 === 0) leftEdge.push(V(posArr[k * 3], posArr[k * 3 + 1], posArr[k * 3 + 2]));
      if (j === ringN && i % 2 === 0) rightEdge.push(V(posArr[k * 3], posArr[k * 3 + 1], posArr[k * 3 + 2]));
    }
    if (i < rings - 1) for (let j = 0; j < ringN; j++) {
      const a = i * (ringN + 1) + j, b = a + ringN + 1;
      idx.push(a, b, a + 1, a + 1, b, b + 1);
    }
  }
  const tg = new THREE.BufferGeometry();
  tg.setAttribute('position', new THREE.BufferAttribute(posArr, 3));
  tg.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2));
  tg.setIndex(idx);
  tg.computeVertexNormals();
  const trackMesh = new THREE.Mesh(tg, new THREE.MeshLambertMaterial({ map: stripeTexture(course.color, course.stripe), side: THREE.DoubleSide }));
  group.add(trackMesh);

  // ふち
  const rimMat = mat(0xffffff);
  for (const edge of [leftEdge, rightEdge]) {
    const curve = new THREE.CatmullRomCurve3(edge);
    group.add(new THREE.Mesh(new THREE.TubeGeometry(curve, edge.length * 2, 0.11, 6, false), rimMat));
  }

  // 水の膜（流れるテクスチャ）
  {
    const wN = 8, wTh = 0.5;
    const wp = new Float32Array(rings * (wN + 1) * 3), wu = new Float32Array(rings * (wN + 1) * 2), wi = [];
    for (let i = 0; i < rings; i++) {
      const s = Math.min(tr.length, i * step * tr.ds);
      sampleTrack(tr, s, sm);
      for (let j = 0; j <= wN; j++) {
        const th = -wTh + 2 * wTh * j / wN; const sn = Math.sin(th), c = Math.cos(th);
        const k = i * (wN + 1) + j;
        for (let a = 0; a < 3; a++) wp[k * 3 + a] = sm.pos[a] + (sm.R[a] * sn - sm.N[a] * c) * (rad - 0.025);
        wu[k * 2] = j / wN; wu[k * 2 + 1] = s / 6;
      }
      if (i < rings - 1) for (let j = 0; j < wN; j++) { const a = i * (wN + 1) + j, b = a + wN + 1; wi.push(a, b, a + 1, a + 1, b, b + 1); }
    }
    const wg = new THREE.BufferGeometry();
    wg.setAttribute('position', new THREE.BufferAttribute(wp, 3));
    wg.setAttribute('uv', new THREE.BufferAttribute(wu, 2));
    wg.setIndex(wi);
    const wtex = streakTexture();
    const waterFilm = new THREE.Mesh(wg, new THREE.MeshBasicMaterial({ map: wtex, transparent: true, depthWrite: false, side: THREE.DoubleSide }));
    group.add(waterFilm);
    group.userData.waterTex = wtex;
  }

  // ---- 出口の向き・陸地フレーム ----
  const last = tr.n - 1;
  const E = V(tr.pos[last * 3], tr.pos[last * 3 + 1], tr.pos[last * 3 + 2]);
  const H = V(tr.tan[last * 3], 0, tr.tan[last * 3 + 2]).normalize();
  const ry = Math.atan2(-H.x, -H.z);
  const land = new THREE.Group();
  land.position.set(E.x, 0, E.z);
  land.rotation.y = ry;
  group.add(land);
  land.updateMatrixWorld();
  const toLocal = (p) => land.worldToLocal(p.clone());
  const isLand = (wx, wz) => toLocal(V(wx, 0, wz)).z > -1.5;

  // 支柱
  {
    const sup = [];
    for (let s = 3; s < tr.length - 2; s += 7) {
      sampleTrack(tr, s, sm);
      const b = V(sm.pos[0] - sm.N[0] * (rad + 0.1), sm.pos[1] - sm.N[1] * (rad + 0.1), sm.pos[2] - sm.N[2] * (rad + 0.1));
      const ground = isLand(b.x, b.z) ? 0.5 : -1;
      if (b.y - ground > 0.4) sup.push([b, ground]);
    }
    const im = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.22, 0.28, 1, 8), mat(0xe8e8e8), sup.length);
    sup.forEach(([b, gnd], i) => {
      dummy.position.set(b.x, (b.y + gnd) / 2, b.z); dummy.scale.set(1, b.y - gnd, 1); dummy.rotation.set(0, 0, 0); dummy.updateMatrix();
      im.setMatrixAt(i, dummy.matrix);
    });
    group.add(im);
  }

  // スタートのやぐら + 鳥居
  {
    sampleTrack(tr, 0, sm);
    const p0 = v3(sm.pos), T0 = v3(sm.tan);
    const towerH = p0.y - rad;
    const plat = new THREE.Mesh(new THREE.BoxGeometry(7, 0.6, 7), mat(0x9c6b3c));
    const back = V(T0.x, 0, T0.z).normalize();
    plat.position.set(p0.x - back.x * 5.2, p0.y - rad - 0.7, p0.z - back.z * 5.2);
    group.add(plat);
    for (const [dx, dz] of [[-3, -3], [3, -3], [-3, 3], [3, 3]]) {
      const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.45, towerH, 8), mat(0x8a5a2b));
      leg.position.set(plat.position.x + dx, towerH / 2, plat.position.z + dz);
      group.add(leg);
    }
    const roof = new THREE.Mesh(new THREE.ConeGeometry(6, 2.5, 4), mat(0x2f3b4f));
    roof.position.set(plat.position.x, p0.y + 3.2, plat.position.z); roof.rotation.y = Math.PI / 4;
    group.add(roof);
    // 鳥居（スタート直後をくぐる）
    sampleTrack(tr, 9, sm);
    const tp = v3(sm.pos), tT = v3(sm.tan), tR = v3(sm.R);
    const torii = new THREE.Group();
    const red = mat(0xe0352b), blk = mat(0x222222);
    for (const s of [-1, 1]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.26, 6, 10), red);
      post.position.set(s * (rad + 0.9), 0.8, 0); torii.add(post);
    }
    const kasagi = new THREE.Mesh(new THREE.BoxGeometry((rad + 0.9) * 2 + 2.2, 0.45, 0.6), blk); kasagi.position.y = 3.95; torii.add(kasagi);
    const kasagi2 = new THREE.Mesh(new THREE.BoxGeometry((rad + 0.9) * 2 + 1.6, 0.35, 0.5), red); kasagi2.position.y = 3.55; torii.add(kasagi2);
    const nuki = new THREE.Mesh(new THREE.BoxGeometry((rad + 0.9) * 2 + 0.6, 0.25, 0.3), red); nuki.position.y = 2.6; torii.add(nuki);
    const gaku = signPlane(['いざ', 'アメリカ'], 0.9, 1.1, { w: 256, h: 320, bg: '#1b1b1b', fg: '#ffd84d', font: 'bold 100px serif' });
    gaku.position.set(0, 3.1, 0.2); torii.add(gaku);
    torii.position.copy(tp);
    torii.lookAt(tp.clone().sub(tT.clone().setY(0)));
    group.add(torii);
    void tR;
  }

  // ---- 陸（ローカル座標：-Z が海, +Z が陸） ----
  {
    const grass = new THREE.Mesh(new THREE.PlaneGeometry(6000, 3000).rotateX(-Math.PI / 2), mat(0x5fae4e));
    grass.position.set(0, 0.55, 1520); land.add(grass);
    const sand = new THREE.Mesh(new THREE.BoxGeometry(6000, 1, 24), mat(0xf0dca0));
    sand.position.set(0, -0.05, 10.5); land.add(sand);
    // 富士山
    const fuji = new THREE.Mesh(new THREE.ConeGeometry(1300, 760, 48, 1, true), mat(0x4f6a96));
    fuji.position.set(-500, 380, 2000); land.add(fuji);
    const snow = new THREE.Mesh(new THREE.ConeGeometry(420, 250, 48), mat(0xffffff));
    snow.position.set(-500, 760 - 120, 2000); land.add(snow);
    // 山並み
    const r = makeRng(course.level * 17);
    for (let i = 0; i < 14; i++) {
      const hill = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), mat(i % 2 ? 0x4b8f43 : 0x3f7d3c));
      hill.scale.set(150 + r.rand() * 250, 60 + r.rand() * 140, 120 + r.rand() * 150);
      hill.position.set(-1600 + i * 240 + r.rand() * 80, 0, 900 + r.rand() * 700);
      land.add(hill);
    }
    // 建物と木（トラックを避ける）
    const trackLocal = [];
    for (let i = 0; i < tr.n; i += 6) trackLocal.push(toLocal(V(tr.pos[i * 3], 0, tr.pos[i * 3 + 2])));
    const free = (x, z, d) => trackLocal.every((p) => (p.x - x) ** 2 + (p.z - z) ** 2 > d * d);
    const bColors = [0xf2f2f2, 0xe8d9c4, 0xc8d6e8, 0xf6c9b8, 0xd9e8c8, 0xbfbfbf];
    for (let i = 0; i < 110; i++) {
      const x = r.rand() * 900 - 450, z = 70 + r.rand() * 650;
      if (!free(x, z, 18)) continue;
      const hgt = 6 + r.rand() * r.rand() * 60;
      const b = new THREE.Mesh(new THREE.BoxGeometry(8 + r.rand() * 14, hgt, 8 + r.rand() * 14), mat(bColors[i % bColors.length]));
      b.position.set(x, hgt / 2 + 0.5, z); b.rotation.y = r.rand() * 0.4; land.add(b);
    }
    const leaf = mat(0x2f7a35), trunk = mat(0x7a5230), palm = mat(0x3c9a3c);
    for (let i = 0; i < 160; i++) {
      const x = r.rand() * 700 - 350, z = 22 + r.rand() * 300;
      if (!free(x, z, 6)) continue;
      const t = new THREE.Group();
      const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.25, 0.35, 2.5, 6), trunk); tk.position.y = 1.25; t.add(tk);
      const lf = new THREE.Mesh(new THREE.ConeGeometry(2 + r.rand(), 5 + r.rand() * 3, 7), z < 40 ? palm : leaf); lf.position.y = 5; t.add(lf);
      t.position.set(x, 0.5, z); land.add(t);
    }
    // 浜辺の大鳥居
    const red = mat(0xe0352b);
    const big = new THREE.Group();
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 0.9, 16, 12), red); p.position.set(s * 7, 8, 0); big.add(p); }
    const k1 = new THREE.Mesh(new THREE.BoxGeometry(20, 1.4, 1.8), mat(0x222222)); k1.position.y = 16.5; big.add(k1);
    const k2 = new THREE.Mesh(new THREE.BoxGeometry(18.5, 1, 1.5), red); k2.position.y = 15.4; big.add(k2);
    const nk = new THREE.Mesh(new THREE.BoxGeometry(16, 0.7, 0.9), red); nk.position.y = 12; big.add(nk);
    big.position.set(-38, -2, -22); land.add(big);

    // 海の上の案内看板
    const sign = signPlane(['→ アメリカまで', '10,300 km'], 9, 4.5, { w: 768, h: 384, bg: '#ffffff', fg: '#0b4f9c', font: (i) => (i ? 'bold 150px sans-serif' : 'bold 90px sans-serif') });
    sign.position.set(14, 6.5, -40); land.add(sign);
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 7, 8), mat(0x999999)); pole.position.set(14, 1.5, -40); land.add(pole);
    const buoy = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.4, 1.2, 12), mat(0xff6a00)); buoy.position.set(14, 0, -40); land.add(buoy);
  }

  // ---- 太平洋の名所（スプラッシュ地点からの距離で配置）----
  const oceanGroup = new THREE.Group();
  oceanGroup.position.copy(land.position);
  oceanGroup.rotation.y = ry;
  group.add(oceanGroup);
  const anim = [];
  buildPacific(oceanGroup, anim, course);

  scene.add(group);
  oceanGroup.visible = false;
  world = { course, tr, group, land, oceanGroup, E, H, ry, anim, isLand, waterTex: group.userData.waterTex, perp: V(-H.z, 0, H.x) };
  return world;
}

const zAt = (km) => -km * VIS_M_PER_KM;

function buildPacific(g, anim, course) {
  const r = makeRng(1234 + course.level);
  const island = (x, z, sx, sy, sz, color = 0x4f9a46) => {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 12), mat(color));
    m.scale.set(sx, sy, sz); m.position.set(x, -sy * 0.25, z); g.add(m); return m;
  };
  const beach = (x, z, rr) => { const m = new THREE.Mesh(new THREE.CylinderGeometry(rr, rr * 1.08, 1, 28), mat(0xf3e1a6)); m.position.set(x, 0, z); g.add(m); };
  const palmTree = (x, z, s = 1) => {
    const t = new THREE.Group();
    const tk = new THREE.Mesh(new THREE.CylinderGeometry(0.25 * s, 0.4 * s, 7 * s, 6), mat(0x8b5a2b)); tk.position.y = 3.5 * s; tk.rotation.z = 0.15; t.add(tk);
    for (let i = 0; i < 6; i++) {
      const lf = new THREE.Mesh(new THREE.BoxGeometry(4 * s, 0.1, 0.9 * s), mat(0x2e9b3a));
      lf.position.set(Math.cos(i) * 1.6 * s + 0.6 * s, 7 * s, Math.sin(i) * 1.6 * s); lf.rotation.set(0, -i, -0.35); t.add(lf);
    }
    t.position.set(x, 0.4, z); g.add(t);
  };

  // 伊豆・小笠原
  { const z = zAt(1000); island(70, z, 45, 26, 35); const lh = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 12, 10), mat(0xffffff)); lh.position.set(48, 10, z + 10); g.add(lh); }

  // 日付変更線：ブイの列とゲート
  {
    const z = zAt(3900);
    for (let x = -260; x <= 260; x += 6) {
      if (Math.abs(x) < 9) continue;
      const b = new THREE.Mesh(new THREE.SphereGeometry(0.7, 10, 8), mat(x % 12 === 0 ? 0xffd200 : 0xff3030)); b.position.set(x, 0.2, z); g.add(b);
    }
    const gate = new THREE.Group();
    for (const s of [-1, 1]) { const p = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.4, 12, 8), mat(0xffd200)); p.position.set(s * 10, 5, 0); gate.add(p); }
    const banner = signPlane(['日付変更線', 'INTERNATIONAL DATE LINE'], 20, 4.5, { w: 1024, h: 230, bg: '#ffd200', fg: '#1a1a1a', font: (i) => (i ? 'bold 64px sans-serif' : 'bold 110px sans-serif') });
    banner.position.y = 9.5; gate.add(banner);
    gate.position.z = z; g.add(gate);
  }

  // ミッドウェー（環礁）
  { const z = zAt(4150); beach(-70, z, 32); island(-70, z, 18, 6, 18, 0x7fbf5a); for (let i = 0; i < 6; i++) palmTree(-70 + Math.cos(i) * 20, z + Math.sin(i) * 20); }

  // ハワイ：火山と虹
  {
    const z = zAt(6250);
    const volcano = new THREE.Mesh(new THREE.ConeGeometry(110, 140, 32), mat(0x3f8f46)); volcano.position.set(150, 55, z - 40); g.add(volcano);
    const top = new THREE.Mesh(new THREE.ConeGeometry(30, 36, 24), mat(0x6b4a3a)); top.position.set(150, 112, z - 40); g.add(top);
    beach(70, z, 26);
    for (let i = 0; i < 9; i++) palmTree(58 + r.rand() * 30, z - 18 + r.rand() * 36, 1.3);
    const rainbowCols = [0xff3b30, 0xff9500, 0xffcc00, 0x34c759, 0x007aff, 0x5856d6];
    rainbowCols.forEach((c, i) => {
      const t = new THREE.Mesh(new THREE.TorusGeometry(90 - i * 3, 1.5, 6, 48, Math.PI), new THREE.MeshBasicMaterial({ color: c, transparent: true, opacity: 0.55, fog: true }));
      t.position.set(40, 0, z - 120); g.add(t);
    });
    const aloha = signPlane('ALOHA!', 16, 5, { w: 768, h: 240, bg: null, fg: '#ff5fa2', font: 'bold 200px sans-serif', stroke: '#ffffff' });
    aloha.position.set(30, 8, z); g.add(aloha);
  }

  // アメリカ西海岸
  {
    const z = zAt(USA_KM);
    const sand = new THREE.Mesh(new THREE.BoxGeometry(3000, 1.4, 60), mat(0xf3e1a6)); sand.position.set(0, -0.2, z - 26); g.add(sand);
    const ground = new THREE.Mesh(new THREE.BoxGeometry(3000, 2, 1500), mat(0xc9b27a)); ground.position.set(0, 0, z - 805); g.add(ground);
    const cols = [0x9fb6cc, 0xc4ccd6, 0x7f93a8, 0xd9dde3, 0xaebfd0];
    for (let i = 0; i < 70; i++) {
      const hgt = 20 + r.rand() * r.rand() * 180;
      const b = new THREE.Mesh(new THREE.BoxGeometry(14 + r.rand() * 18, hgt, 14 + r.rand() * 18), mat(cols[i % cols.length]));
      b.position.set(-400 + r.rand() * 800, hgt / 2, z - 140 - r.rand() * 500); g.add(b);
    }
    for (let i = 0; i < 26; i++) palmTree(-200 + i * 16, z - 50, 1.4);
    const welcome = signPlane(['WELCOME TO', 'AMERICA'], 34, 12, { w: 1024, h: 360, bg: null, fg: '#ffffff', font: 'bold 150px sans-serif', stroke: '#c8102e' });
    welcome.position.set(0, 26, z - 90); g.add(welcome);
    // 星条旗っぽいストライプの旗
    const flagTex = (() => {
      const c = document.createElement('canvas'); c.width = 190; c.height = 100; const x = c.getContext('2d');
      for (let i = 0; i < 13; i++) { x.fillStyle = i % 2 ? '#ffffff' : '#b22234'; x.fillRect(0, i * 100 / 13, 190, 100 / 13 + 1); }
      x.fillStyle = '#3c3b6e'; x.fillRect(0, 0, 76, 54);
      x.fillStyle = '#fff'; for (let a = 0; a < 5; a++) for (let b = 0; b < 6; b++) x.fillRect(5 + b * 12, 4 + a * 10, 3, 3);
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    })();
    for (const x of [-28, 28]) {
      const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 22, 8), mat(0xdddddd)); pole.position.set(x, 11, z - 30); g.add(pole);
      const fl = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.7), new THREE.MeshLambertMaterial({ map: flagTex, side: THREE.DoubleSide })); fl.position.set(x + 4.6, 19.5, z - 30); g.add(fl);
      anim.push({ obj: fl, type: 'flag', base: fl.position.clone() });
    }
  }

  // 道中の賑やかし（クジラ・貨物船・サメ・ヨット・ブイ）
  const makers = {
    whale: () => {
      const w = new THREE.Group();
      const body = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), mat(0x2b3f5c)); body.scale.set(4, 2.2, 9); w.add(body);
      const belly = new THREE.Mesh(new THREE.SphereGeometry(1, 12, 8), mat(0xdfe6ee)); belly.scale.set(3.4, 1.4, 7.5); belly.position.set(0, -0.8, -0.5); w.add(belly);
      const tail = new THREE.Mesh(new THREE.BoxGeometry(6, 0.3, 2), mat(0x2b3f5c)); tail.position.set(0, 1.2, 9.5); tail.rotation.x = -0.4; w.add(tail);
      const spout = new THREE.Mesh(new THREE.ConeGeometry(1.4, 6, 10, 1, true), new THREE.MeshBasicMaterial({ color: 0xdff6ff, transparent: true, opacity: 0.75 })); spout.position.set(0, 4.5, -4); spout.rotation.x = Math.PI; w.add(spout);
      return { obj: w, type: 'whale', spout };
    },
    ship: () => {
      const s = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(12, 5, 60), mat(0x8c1d1d)); hull.position.y = 1; s.add(hull);
      const deck = new THREE.Mesh(new THREE.BoxGeometry(12.2, 1, 60.2), mat(0x222222)); deck.position.y = 3.6; s.add(deck);
      const cc = [0x1f77b4, 0xff7f0e, 0x2ca02c, 0xd62728, 0x9467bd, 0xe0c020];
      for (let i = 0; i < 9; i++) for (let k = 0; k < 2; k++) { const c = new THREE.Mesh(new THREE.BoxGeometry(5.5, 2.6, 5.6), mat(cc[(i * 3 + k * 2) % 6])); c.position.set(k ? 2.9 : -2.9, 5.4 + (i % 3 === 0 ? 2.6 : 0), -22 + i * 5.6); s.add(c); }
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(11, 8, 6), mat(0xffffff)); bridge.position.set(0, 8, 26); s.add(bridge);
      return { obj: s, type: 'ship' };
    },
    shark: () => {
      const f = new THREE.Mesh(new THREE.ConeGeometry(1, 2.4, 3), mat(0x56677a)); f.scale.set(0.35, 1, 1.4); f.position.y = 0.8;
      const g2 = new THREE.Group(); g2.add(f); return { obj: g2, type: 'shark' };
    },
    yacht: () => {
      const y = new THREE.Group();
      const hull = new THREE.Mesh(new THREE.BoxGeometry(2.5, 1.4, 9), mat(0xffffff)); hull.position.y = 0.4; y.add(hull);
      const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 11, 6), mat(0xdddddd)); mast.position.y = 6; y.add(mast);
      const sail = new THREE.Mesh(new THREE.BufferGeometry().setFromPoints([V(0, 1.4, -0.2), V(0, 11, -0.2), V(0, 1.4, 4.2)]), new THREE.MeshLambertMaterial({ color: 0xfff6e0, side: THREE.DoubleSide }));
      sail.geometry.computeVertexNormals(); y.add(sail);
      return { obj: y, type: 'bob' };
    },
    buoy: () => {
      const b = new THREE.Group();
      const c = new THREE.Mesh(new THREE.CylinderGeometry(0.8, 1, 1.4, 10), mat(0xff5a00)); b.add(c);
      const t = new THREE.Mesh(new THREE.ConeGeometry(0.5, 2, 8), mat(0xffd200)); t.position.y = 1.6; b.add(t);
      return { obj: b, type: 'bob' };
    },
  };
  const kinds = ['whale', 'ship', 'shark', 'yacht', 'buoy', 'whale', 'shark'];
  for (let km = 250; km < USA_KM - 200; km += 140 + r.rand() * 260) {
    const kind = kinds[Math.floor(r.rand() * kinds.length)];
    const it = makers[kind]();
    const side = r.rand() < 0.5 ? -1 : 1;
    const dist = kind === 'ship' ? 45 + r.rand() * 80 : 8 + r.rand() * 40;
    it.obj.position.set(side * dist, 0, zAt(km));
    it.obj.rotation.y = kind === 'ship' ? r.rand() * 0.6 - 0.3 + (r.rand() < 0.5 ? Math.PI : 0) : r.rand() * Math.PI * 2;
    it.base = it.obj.position.clone();
    it.phase = r.rand() * 10;
    g.add(it.obj);
    anim.push(it);
  }
}

// ============================================================
//  HUD 構築
// ============================================================
const BEST_KEY = 'pacificSlider.best.';
const getBest = (id) => parseFloat(localStorage.getItem(BEST_KEY + id) || '0') || 0;
const fmtKm = (km) => Math.round(km).toLocaleString('ja-JP');

function buildMenu() {
  const box = $('courses');
  box.innerHTML = '';
  COURSES.forEach((c, i) => {
    const tr = buildTrack(c);
    const b = document.createElement('button');
    b.className = 'course';
    const best = getBest(c.id);
    b.innerHTML = `<div class="swatch" style="background:#${new THREE.Color(c.color).getHexString()}"></div>
      <div class="ckey">[${i + 1}]</div>
      <div class="stars">${c.stars}</div>
      <div class="cname">${c.name}</div>
      <div class="cdesc">${c.desc}</div>
      <div class="cmeta">高さ ${Math.round(tr.startHeight)}m ／ 全長 ${Math.round(tr.length)}m</div>
      <div class="cbest">ベスト: ${best > 0 ? fmtKm(best) + ' km' : '---'}</div>`;
    b.addEventListener('click', () => startCourse(i));
    box.appendChild(b);
  });
}

function buildPostureButtons() {
  const box = $('postures');
  box.innerHTML = '';
  const maxDrag = Math.max(...POSTURES.map((p) => p.drag)), minDrag = Math.min(...POSTURES.map((p) => p.drag));
  const maxW = Math.max(...POSTURES.map((p) => p.wobble)), minW = Math.min(...POSTURES.map((p) => p.wobble));
  POSTURES.forEach((p, i) => {
    const acc = 0.15 + 0.85 * (maxDrag - p.drag) / (maxDrag - minDrag);
    const bal = 0.15 + 0.85 * (maxW - p.wobble) / (maxW - minW);
    const b = document.createElement('button');
    b.className = 'pbtn';
    b.innerHTML = `<span class="pk">${p.key}</span><span class="pn"><span class="pn-long">${p.name}</span><span class="pn-short">${p.short}</span></span>
      <span class="pbars">加速<span class="bar"><i style="width:${acc * 100}%;background:#ff7a3d"></i></span>
      安定<span class="bar"><i style="width:${bal * 100}%;background:#4dd2ff"></i></span></span>`;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); setPosture(i); });
    box.appendChild(b);
  });
}

// バランスメーターの危険ゾーン
function arcPath(a0, a1, r = 95) {
  // 角度: 0 = 真上, ±π/2 = 左右
  const p = (a) => `${(Math.sin(a) * r).toFixed(1)} ${(-Math.cos(a) * r).toFixed(1)}`;
  return `M ${p(a0)} A ${r} ${r} 0 0 ${a1 > a0 ? 1 : 0} ${p(a1)}`;
}
$('arcDangerL').setAttribute('d', arcPath(-Math.PI / 2, -Math.PI / 2 + 0.3));
$('arcDangerR').setAttribute('d', arcPath(Math.PI / 2 - 0.3, Math.PI / 2));

let msgTimer = 0, subMsgTimer = 0;
function showMessage(text, cls = 'info', dur = 1.4) {
  const m = $('message');
  m.textContent = text;
  m.className = 'show ' + cls;
  msgTimer = dur;
}
function showSub(text, dur = 2.5) {
  const m = $('subMessage');
  m.textContent = text; m.className = 'show'; subMsgTimer = dur;
}

// ============================================================
//  入力
// ============================================================
const keys = new Set();
let touchLeft = false, touchRight = false;
let steer = 0;
window.addEventListener('keydown', (e) => {
  // 名前入力中はゲーム操作にしない
  if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) { if (e.code === 'Escape') e.target.blur(); return; }
  if (e.repeat && (e.code === 'Space')) { e.preventDefault(); return; }
  keys.add(e.code);
  sfx.init();
  if (!$('rankScreen').classList.contains('hidden')) {
    if (e.code === 'Escape') closeRanking();
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= COURSES.length) showRankTab(n - 1);
    return;
  }
  if (state.mode === 'menu') {
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= COURSES.length) startCourse(n - 1);
    return;
  }
  if (state.mode === 'result') {
    if (e.code === 'KeyR' || e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); startCourse(state.courseIdx); }
    if (e.code === 'Escape') toMenu();
    return;
  }
  if (e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') { e.preventDefault(); action(); }
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= 4) setPosture(n - 1);
  if (e.code === 'KeyQ') setPosture((state.posture + 3) % 4);
  if (e.code === 'KeyE') setPosture((state.posture + 1) % 4);
  if (e.code === 'KeyR') startCourse(state.courseIdx);
  if (e.code === 'Escape') toMenu();
  if (e.code.startsWith('Arrow')) e.preventDefault();
});
window.addEventListener('keyup', (e) => keys.delete(e.code));
window.addEventListener('blur', () => { keys.clear(); touchLeft = touchRight = false; });

const hold = (el, on) => {
  el.addEventListener('pointerdown', (e) => { e.preventDefault(); sfx.init(); on(true); el.setPointerCapture(e.pointerId); });
  el.addEventListener('pointerup', (e) => { e.preventDefault(); on(false); });
  el.addEventListener('pointercancel', () => on(false));
};
hold($('tLeft'), (v) => { touchLeft = v; });
hold($('tRight'), (v) => { touchRight = v; });
$('tAction').addEventListener('pointerdown', (e) => { e.preventDefault(); sfx.init(); action(); });
// 画面タップでもアクション（カウントダウン中・水上）
canvas.addEventListener('pointerdown', () => { sfx.init(); if (state.mode === 'countdown' || state.mode === 'water') action(); });
$('countdown').addEventListener('pointerdown', () => { sfx.init(); action(); });
$('quitBtn').addEventListener('click', () => toMenu());
$('retryBtn').addEventListener('click', () => startCourse(state.courseIdx));
$('menuBtn').addEventListener('click', () => toMenu());
$('muteBtn').addEventListener('click', () => {
  sfx.init(); sfx.setMuted(!sfx.muted);
  $('muteBtn').textContent = sfx.muted ? '🔇 サウンド OFF' : '🔊 サウンド ON';
});

// ============================================================
//  ゲーム状態
// ============================================================
const state = {
  mode: 'menu', courseIdx: 0, posture: 1, t: 0,
  slider: null, water: null, cdTime: 0, startJudge: null,
  fly: null, camMode: 'fp', camBlend: 0, endTimer: 0,
  result: null, flyout: false, splash: null, lateral: 0, jumpT: -1, jumpH: 0,
  passed: new Set(), maxV: 0, exitV: 0, waterV0: 0,
};

function setPosture(i) {
  if (state.mode === 'menu' || state.mode === 'result') return;
  if (i !== state.posture) sfx.beep(880 + i * 110, 0.05, 'sine', 0.1);
  state.posture = i;
  if (state.slider) state.slider.setPosture(i);
  if (state.water) state.water.setPosture(i);
  [...$('postures').children].forEach((b, k) => b.classList.toggle('active', k === i));
  setFpPose(i); setRiderPose(i);
}

function toMenu() {
  state.mode = 'menu';
  $('menu').classList.remove('hidden');
  $('hud').classList.add('hidden');
  $('result').classList.add('hidden');
  $('touch').classList.add('hidden');
  sfx.rush(0);
  setSky(1);
  scene.fog.near = 250; scene.fog.far = 2600;
  if (world) { world.oceanGroup.visible = false; if (world.waveMesh) world.waveMesh.visible = false; }
  buildMenu();
  if (!world) buildWorld(COURSES[0]);
}

function startCourse(i) {
  sfx.init();
  state.courseIdx = i;
  const course = COURSES[i];
  if (!world || world.course !== course) buildWorld(course);
  world.oceanGroup.visible = false; // 太平洋の名所は着水してから
  state.slider = new SliderSim(world.tr);
  state.water = null;
  state.mode = 'countdown';
  state.cdTime = -1.0;
  state.cdBeep = -1;
  state.startJudge = null;
  state.fly = null; state.flyout = false; state.camMode = 'fp'; state.camBlend = 0;
  state.endTimer = 0; state.passed = new Set(); state.lateral = 0; state.jumpT = -1;
  state.maxV = 0; state.exitV = 0; state.waterV0 = 0; state.km = 0;
  state.waveRes = { perfect: 0, great: 0, good: 0, bad: 0 };
  state.fpRoll = 0;
  setPosture(state.posture);
  rider.visible = false; fpBody.visible = true;
  setSky(1);
  scene.fog.near = 250; scene.fog.far = 2600;
  $('menu').classList.add('hidden');
  $('result').classList.add('hidden');
  $('hud').classList.remove('hidden');
  if (isTouch) $('touch').classList.remove('hidden');
  $('countdown').classList.remove('hidden');
  $('balance').classList.add('hidden'); // スタートの合図と重ならないよう、滑り出してから出す
  $('progressWrap').classList.remove('hidden');
  $('tiltBar').classList.add('hidden');
  $('waveBar').classList.add('hidden');
  $('mapBox').classList.add('hidden');
  $('courseLabel').textContent = `${course.stars}  ${course.name}`;
  $('phaseLabel').textContent = 'スタート準備';
  $('tAction').textContent = 'GO!';
  $('tAction').classList.remove('off');
  $('message').className = ''; $('subMessage').className = '';
  if (!isTouch) showSub('1〜4 で姿勢を選んでおこう', 2.5);
}

function action() {
  if (state.mode === 'countdown') {
    if (state.cdTime < -0.2) return; // READY 表示中は無視
    const j = judgeStart(state.cdTime - 3);
    beginSlide(j);
  } else if (state.mode === 'water' && state.water) {
    const res = state.water.jump();
    if (res) {
      showMessage(res.label + (res.combo > 1 ? `  ×${res.combo}` : ''), res.cls, 0.9);
      state.waveRes[res.cls]++;
      if (res.boost > 0) {
        state.jumpT = 0; state.jumpH = res.cls === 'perfect' ? 2.4 : res.cls === 'great' ? 1.7 : 1.0;
        sfx.whoosh(); sfx.beep(res.cls === 'perfect' ? 1320 : 990, 0.1, 'triangle', 0.15); buzz(res.cls === 'perfect' ? 40 : 20);
      } else sfx.beep(220, 0.15, 'sawtooth', 0.1);
    }
  }
}

function beginSlide(j) {
  state.startJudge = j;
  state.slider.start(j.bonus, j.stumble);
  state.mode = 'slide';
  $('countdown').classList.add('hidden');
  $('balance').classList.remove('hidden');
  $('phaseLabel').textContent = 'スライダー';
  $('tAction').classList.add('off'); // スライダー中は使わない
  showMessage(j.label, j.cls, 1.2);
  if (j.cls === 'perfect') { sfx.beep(1568, 0.25, 'triangle', 0.2); flash(0.5); buzz(50); }
  else sfx.beep(j.cls === 'bad' ? 260 : 1046, 0.15, 'triangle', 0.15);
}

function flash(o = 0.7) { const f = $('flash'); f.style.transition = 'none'; f.style.opacity = o; requestAnimationFrame(() => { f.style.transition = 'opacity .5s'; f.style.opacity = 0; }); }

// ============================================================
//  メインループ
// ============================================================
let lastNow = performance.now();
const PHYS_DT = 1 / 120;
let acc = 0;
const tmpV = V(), tmpV2 = V(), camTarget = V(), camPos = V(), camUp = V(0, 1, 0);
const fpPos = V(), fpLook = V(), fpUp = V(0, 1, 0);

function loop() {
  const now = performance.now();
  const dt = Math.min(0.05, (now - lastNow) / 1000);
  lastNow = now;
  state.t += dt;
  const inp = (keys.has('ArrowLeft') || keys.has('KeyA') || touchLeft ? -1 : 0) + (keys.has('ArrowRight') || keys.has('KeyD') || touchRight ? 1 : 0);
  steer += clamp(inp - steer, -dt * 7, dt * 7);

  switch (state.mode) {
    case 'menu': updateMenu(dt); break;
    case 'countdown': updateCountdown(dt); break;
    case 'slide': acc += dt; while (acc >= PHYS_DT) { acc -= PHYS_DT; if (state.mode !== 'slide') break; const r = state.slider.step(PHYS_DT, steer); if (r) onSlideEvent(r); } if (state.mode === 'slide') updateSlideView(dt); break;
    case 'flyout': case 'launch': updateFlight(dt); break;
    case 'water': acc += dt; while (acc >= PHYS_DT) { acc -= PHYS_DT; if (state.mode !== 'water') break; const r = state.water.step(PHYS_DT, steer); if (r) onWaterEvent(r); } if (state.mode === 'water') updateWaterView(dt); break;
    case 'ending': updateEnding(dt); break;
    case 'result': updateMenu(dt * 0.5); break;
  }
  if (state.mode !== 'slide' && state.mode !== 'water') acc = 0;

  // 共通の演出
  if (world && world.waterTex && state.slider) world.waterTex.offset.y -= dt * (2 + state.slider.v * 0.35);
  updateSpray(dt);
  for (const a of world ? world.anim : []) {
    if (a.type === 'whale') { a.obj.position.y = a.base.y - 0.6 + Math.sin(state.t * 0.8 + a.phase) * 0.8; a.spout.scale.y = 0.6 + 0.5 * Math.abs(Math.sin(state.t * 1.3 + a.phase)); }
    else if (a.type === 'shark') { a.obj.position.x = a.base.x + Math.sin(state.t * 0.7 + a.phase) * 6; a.obj.position.z = a.base.z + Math.cos(state.t * 0.7 + a.phase) * 6; a.obj.rotation.y = -state.t * 0.7 - a.phase; }
    else if (a.type === 'bob' || a.type === 'ship') { a.obj.position.y = a.base.y + Math.sin(state.t * 1.2 + a.phase) * (a.type === 'ship' ? 0.3 : 0.4); a.obj.rotation.z = Math.sin(state.t * 0.9 + a.phase) * 0.06; }
    else if (a.type === 'flag') { a.obj.rotation.y = Math.sin(state.t * 3 + a.base.x) * 0.25; }
  }
  if (msgTimer > 0) { msgTimer -= dt; if (msgTimer <= 0) $('message').className = ''; }
  if (subMsgTimer > 0) { subMsgTimer -= dt; if (subMsgTimer <= 0) $('subMessage').className = ''; }

  sky.position.copy(camera.position);
  renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

// ---- メニュー背景：スライダーの周りをぐるっと ----
function updateMenu() {
  if (!world) return;
  const tr = world.tr;
  const t = state.t * 0.06;
  const mid = sampleTrack(tr, tr.length * 0.5, {});
  const cx = mid.pos[0], cz = mid.pos[2];
  const R = 140 + tr.startHeight * 0.6;
  camera.position.set(cx + Math.cos(t) * R, tr.startHeight * 0.55 + 40, cz + Math.sin(t) * R);
  camera.up.set(0, 1, 0);
  camera.lookAt(cx, tr.startHeight * 0.3, cz);
  camera.fov = 60; camera.updateProjectionMatrix();
  updateOcean(camera.position.x, camera.position.z, state.t);
  updateFoam(camera.position.x, camera.position.z, state.t);
  fpBody.visible = false;
  rider.visible = false;
}

// ---- カウントダウン ----
function updateCountdown(dt) {
  state.cdTime += dt;
  const t = state.cdTime;
  const ring = $('cdRing'), txt = $('cdText');
  if (t < 0) { txt.textContent = 'READY?'; ring.style.opacity = 0; }
  else {
    const n = Math.floor(t);
    if (n !== state.cdBeep && n <= 3) { state.cdBeep = n; sfx.beep(n === 3 ? 1046 : 523, n === 3 ? 0.35 : 0.15, 'square', 0.16); }
    txt.textContent = t < 3 ? String(3 - n) : 'GO!';
    const size = Math.max(10, 120 + (3 - t) * 95);
    ring.style.width = ring.style.height = size + 'px';
    ring.style.opacity = t < 3.5 ? 1 : 0;
    ring.style.borderColor = Math.abs(t - 3) < 0.06 ? '#ffe14d' : 'rgba(255,255,255,.9)';
  }
  if (t > 3.6) beginSlide(judgeStart(t - 3)); // 押さなかった
  placeFpCamera(dt, 0);
}

// ---- 一人称カメラ ----
function placeFpCamera(dt, shake) {
  const sim = state.slider;
  const f = sim.riderFrame(0.06);
  const eye = EYE_HEIGHT[state.posture];
  const u = v3(f.u), T = v3(f.T);
  fpPos.copy(v3(f.pos)).addScaledVector(u, -eye);
  // 進行方向を見つつ、少し下（滑り面）を見る
  fpLook.copy(fpPos).addScaledVector(T, 10).addScaledVector(u, state.posture === 2 ? 1.6 : 0.9);
  fpUp.lerp(tmpV.copy(u).negate(), clamp(dt * 10, 0, 1)).normalize();
  if (shake > 0) {
    fpPos.x += (Math.random() - 0.5) * shake; fpPos.y += (Math.random() - 0.5) * shake; fpPos.z += (Math.random() - 0.5) * shake;
  }
  camera.position.copy(fpPos);
  camera.up.copy(fpUp);
  camera.lookAt(fpLook);
  updateOcean(fpPos.x, fpPos.z, state.t);
  updateFoam(fpPos.x, fpPos.z, state.t);
}

// ---- スライダー走行中 ----
function updateSlideView(dt) {
  const sim = state.slider;
  const v = sim.v;
  state.maxV = Math.max(state.maxV, v);
  const P = POSTURES[state.posture];
  const shake = Math.min(0.06, (v / 30) ** 2 * 0.03 * (0.5 + P.wobble));
  placeFpCamera(dt, shake);
  const targetFov = 66 + clamp(v * 0.9, 0, 30);
  camera.fov += (targetFov - camera.fov) * clamp(dt * 3, 0, 1);
  camera.updateProjectionMatrix();

  // HUD
  $('speedVal').textContent = Math.round(v * 3.6);
  const f = sim.riderFrame();
  $('subInfo').textContent = `高さ ${Math.max(0, f.pos[1]).toFixed(0)}m ／ 最高 ${Math.round(state.maxV * 3.6)}km/h`;
  const prog = sim.s / world.tr.length;
  $('progressBar').style.width = (prog * 100).toFixed(1) + '%';
  $('progressRider').style.left = (prog * 100).toFixed(1) + '%';
  const ang = clamp(sim.theta / world.tr.course.lip, -1.1, 1.1) * Math.PI / 2;
  $('balNeedle').setAttribute('transform', `rotate(${(ang * 180 / Math.PI).toFixed(1)})`);
  const danger = clamp((sim.danger - 0.62) / 0.33, 0, 1);
  $('danger').style.opacity = danger * (0.6 + 0.4 * Math.sin(state.t * 20));
  $('vignette').style.opacity = clamp((v - 12) / 25, 0, 0.9);
  if (danger > 0.5 && (state.lastWarn || 0) + 0.25 < state.t) { state.lastWarn = state.t; sfx.beep(1800, 0.05, 'square', 0.06); }
  if (danger > 0.3 && msgTimer <= 0) showMessage('あぶない!!', 'bad', 0.4);
  sfx.rush(clamp(v / 30, 0.1, 1), clamp(v / 35, 0, 1));
}

function onSlideEvent(r) {
  const sim = state.slider;
  const lv = sim.launchVelocity();
  state.fly = { pos: v3(lv.pos), vel: v3(lv.vel), t: 0, spin: V(), started: v3(lv.pos) };
  rider.visible = true;
  setRiderPose(state.posture);
  state.camBlend = 0;
  camPos.copy(camera.position);
  if (r === 'flyout') {
    state.mode = 'flyout';
    state.flyout = true;
    // 外向きにさらに飛ばす（ファニーに）
    const f = sim.riderFrame();
    state.fly.vel.addScaledVector(v3(f.u), 6 + sim.v * 0.3).add(V(0, 7 + sim.v * 0.25, 0));
    state.fly.spin.set(4 + Math.random() * 4, Math.random() * 6 - 3, 6 + Math.random() * 5);
    showMessage('うわああああ!!', 'bad', 2.5);
    showSub('コースアウト！ 場外へ吹っ飛んだ…', 4);
    sfx.fall(); sfx.rush(0.6, 1); buzz([80, 60, 200]);
  } else {
    state.mode = 'launch';
    state.exitV = sim.v;
    showMessage('いってらっしゃい!!', 'great', 1.3);
    sfx.whoosh();
  }
  $('danger').style.opacity = 0;
  $('vignette').style.opacity = 0;
  $('balance').classList.add('hidden');
}

// ---- 空中（場外 or 出口ジャンプ） ----
function updateFlight(dt) {
  const fl = state.fly;
  fl.t += dt;
  fl.vel.y -= G * dt;
  fl.vel.multiplyScalar(1 - 0.03 * dt);
  fl.pos.addScaledVector(fl.vel, dt);
  rider.position.copy(fl.pos);
  fpBody.visible = false;

  const horiz = tmpV.set(fl.vel.x, 0, fl.vel.z);
  const heading = horiz.lengthSq() > 0.01 ? horiz.normalize() : world.H.clone();
  if (state.mode === 'flyout') {
    rider.rotation.x += fl.spin.x * dt; rider.rotation.y += fl.spin.y * dt; rider.rotation.z += fl.spin.z * dt;
  } else {
    rider.rotation.set(0, Math.atan2(-heading.x, -heading.z), 0);
    rider.rotateX(clamp(Math.atan2(fl.vel.y, Math.hypot(fl.vel.x, fl.vel.z)), -0.8, 0.8));
  }

  // 3人称カメラへ移行
  state.camBlend = Math.min(1, state.camBlend + dt * 1.6);
  const desired = tmpV2.copy(fl.pos).addScaledVector(heading, state.mode === 'flyout' ? -10 : -7).add(V(0, state.mode === 'flyout' ? 5 : 3.2, 0));
  camPos.lerp(desired, clamp(dt * (1 + state.camBlend * 5), 0, 1));
  camera.position.copy(camPos);
  camUp.lerp(up, clamp(dt * 4, 0, 1));
  camera.up.copy(camUp);
  camTarget.copy(fl.pos).addScaledVector(heading, 3);
  camera.lookAt(camTarget);
  camera.fov += (70 - camera.fov) * clamp(dt * 2, 0, 1); camera.updateProjectionMatrix();
  updateOcean(fl.pos.x, fl.pos.z, state.t);
  updateFoam(fl.pos.x, fl.pos.z, state.t);
  $('speedVal').textContent = Math.round(fl.vel.length() * 3.6);
  $('subInfo').textContent = state.mode === 'flyout' ? `高さ ${Math.max(0, fl.pos.y).toFixed(0)}m` : '着水まで…';

  const onLand = world.isLand(fl.pos.x, fl.pos.z);
  const groundY = onLand ? 0.55 : waveHeight(fl.pos.x, fl.pos.z, state.t);
  if (fl.pos.y <= groundY + 0.15 || fl.t > 7) {
    fl.pos.y = groundY;
    if (state.mode === 'flyout') {
      if (onLand) { showMessage('ドサーッ!', 'bad', 2); sfx.splash(0.5); emitSprayAt(fl.pos, 0x0, 30); }
      else { showMessage('ドッボーン!!', 'bad', 2); sfx.splash(1.4); emitSprayAt(fl.pos, 0, 140); }
      state.mode = 'ending'; state.endTimer = 2.2; state.endKind = 'flyout';
      state.km = 0;
    } else if (onLand) {
      showMessage('砂浜に着地…', 'bad', 2); sfx.splash(0.4);
      state.mode = 'ending'; state.endTimer = 2.0; state.endKind = 'sand'; state.km = 0;
    } else {
      startWater(fl);
    }
  }
}
function emitSprayAt(p, _c, n) { emitSpray(p, V(0, 4, 0), 6, n); }

// ---- 水上パート ----
function startWater(fl) {
  const v0 = splashSpeed([fl.vel.x, fl.vel.y, fl.vel.z]);
  state.waterV0 = v0;
  state.water = new WaterSim(v0, state.posture);
  state.mode = 'water';
  state.splash = fl.pos.clone().setY(0);
  // 海の名所グループをスプラッシュ地点へ
  world.oceanGroup.position.copy(state.splash);
  world.oceanGroup.visible = true;
  state.lateral = 0;
  sfx.splash(1.1);
  emitSpray(fl.pos, V(world.H.x * v0 * 0.4, 5, world.H.z * v0 * 0.4), 6, 160);
  showMessage(`着水!  ${Math.round(v0 * 3.6)} km/h`, 'good', 1.4);
  showSub(isTouch ? '波が来たら JUMP！ ◀ ▶ でバランス' : '波が来たら Space でジャンプ！ ← → でバランス', 3);
  $('phaseLabel').textContent = '太平洋横断中';
  $('tAction').textContent = 'JUMP';
  $('tAction').classList.remove('off');
  $('balance').classList.add('hidden');
  $('progressWrap').classList.remove('hidden');
  $('tiltBar').classList.remove('hidden');
  $('waveBar').classList.remove('hidden');
  $('mapBox').classList.remove('hidden');
  scene.fog.near = 60; scene.fog.far = 480;
  if (!world.waveMesh) {
    // 押し寄せる大波
    const wg = new THREE.PlaneGeometry(70, 10, 60, 10);
    const pos = wg.attributes.position;
    const colors = [];
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), y = pos.getY(i); // y: -5..5 → 波の前後
      const prof = Math.max(0, Math.cos(y / 5 * Math.PI / 2));
      const edge = Math.max(0, 1 - Math.abs(x) / 35) ** 0.4;
      pos.setZ(i, prof ** 1.5 * 1.6 * edge);
      const f = prof ** 10; // 波頭だけ白く
      colors.push(0.05 + 0.95 * f, 0.38 + 0.62 * f, 0.7 + 0.3 * f);
    }
    wg.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    wg.rotateX(-Math.PI / 2);
    wg.computeVertexNormals();
    world.waveMesh = new THREE.Mesh(wg, new THREE.MeshPhongMaterial({ vertexColors: true, shininess: 60, transparent: true, opacity: 0.92 }));
    world.waveMesh.rotation.y = world.ry;
    world.group.add(world.waveMesh);
  }
  world.waveMesh.visible = true;
}

const ROUTE_MSGS = [
  { km: 500, text: '黒潮に乗った!', sub: '房総沖を快調に滑走中' },
  { km: 1000, text: '伊豆・小笠原沖 通過!', sub: '灯台のおじさんが手を振っている' },
  { km: 2000, text: '2,000km 突破!', sub: 'もう誰も追いかけてこない' },
  { km: 3000, text: '太平洋のど真ん中…', sub: '見渡す限り、海' },
  { km: 3900, text: '日付変更線 通過!!', sub: '昨日に戻りました 📅' },
  { km: 4150, text: 'ミッドウェー島 通過!', sub: 'アホウドリに二度見された' },
  { km: 5000, text: '5,000km 突破!', sub: 'そろそろお腹が空いてきた' },
  { km: 6250, text: 'ハワイ 通過! アロハ〜🌺', sub: '寄り道せずにアメリカへ!' },
  { km: 8000, text: 'アメリカが見えてきた…!?', sub: 'あと 2,300km!' },
  { km: 9500, text: 'ラストスパート!!', sub: '西海岸はすぐそこ!' },
];

function updateWaterView(dt) {
  const w = state.water;
  const H = world.H, perp = world.perp;
  // 横方向の位置：傾いた方へ流れる
  state.lateral = clamp(state.lateral + Math.sin(w.phi) * w.v * 0.25 * dt, -8, 8);
  const p = tmpV.copy(state.splash).addScaledVector(H, w.km * VIS_M_PER_KM).addScaledVector(perp, state.lateral);
  const wh = waveHeight(p.x, p.z, state.t);
  // 大波
  const waveDist = w.waveTimer * 14;
  const wm = world.waveMesh;
  wm.position.copy(p).addScaledVector(H, waveDist).addScaledVector(perp, -state.lateral); wm.position.y = -0.2;
  let lift = 0;
  if (Math.abs(waveDist) < 5) lift = Math.max(0, Math.cos(waveDist / 5 * Math.PI / 2)) ** 1.5 * 1.5;
  if (state.jumpT >= 0) {
    state.jumpT += dt;
    const T = 0.5 + state.jumpH * 0.15;
    const k = state.jumpT / T;
    lift = Math.max(lift, Math.sin(Math.min(1, k) * Math.PI) * state.jumpH);
    if (k >= 1) state.jumpT = -1;
  }
  p.y = wh + lift + 0.05;
  rider.position.copy(p);
  rider.rotation.set(0, world.ry, 0);
  rider.rotateZ(-w.phi);
  rider.rotateX(Math.sin(state.t * 6) * 0.03 * (w.v / 20));

  // しぶき
  if (w.v > 1) {
    const back = tmpV2.copy(H).multiplyScalar(-w.v * 0.25);
    back.y = 1.5 + w.v * 0.08;
    emitSpray(p.clone().addScaledVector(H, -0.6), back, 2 + w.v * 0.08, Math.ceil(w.v / 8));
  }

  // カメラ（3人称）
  const desired = tmpV2.copy(p).addScaledVector(H, -7.5).add(V(0, 3.4, 0)).addScaledVector(perp, -state.lateral * 0.3);
  camPos.lerp(desired, clamp(dt * 4, 0, 1));
  camera.position.copy(camPos);
  camUp.lerp(up, clamp(dt * 4, 0, 1));
  camera.up.copy(camUp);
  camTarget.copy(p).addScaledVector(H, 6).add(V(0, 0.8, 0));
  camera.lookAt(camTarget);
  const tf = 64 + clamp(w.v * 0.6, 0, 18);
  camera.fov += (tf - camera.fov) * clamp(dt * 2, 0, 1); camera.updateProjectionMatrix();
  updateOcean(p.x, p.z, state.t);
  updateFoam(p.x, p.z, state.t);

  // 昼夜
  const dayPhase = w.km / 2600;
  setSky(Math.cos(dayPhase * Math.PI * 2));
  const hours = (12 + dayPhase * 24) % 24;
  const day = 1 + Math.floor((12 + dayPhase * 24) / 24) - (w.km >= 3900 ? 1 : 0);

  // ルートのメッセージ
  for (const m of ROUTE_MSGS) {
    if (w.km >= m.km && !state.passed.has(m.km)) {
      state.passed.add(m.km);
      showMessage(m.text, 'info', 2.2); showSub(m.sub, 3);
      sfx.beep(784, 0.1, 'triangle', 0.12); sfx.beep(1046, 0.18, 'triangle', 0.12, 0.1);
    }
  }

  // HUD
  state.km = w.km;
  $('speedVal').textContent = Math.round(w.v * 3.6);
  $('subInfo').textContent = `着水 ${Math.round(state.waterV0 * 3.6)}km/h ／ 波 ${w.waveHits}回`;
  $('distVal').textContent = fmtKm(w.km) + ' km';
  $('dayVal').textContent = `${day}日目 ${String(Math.floor(hours)).padStart(2, '0')}:${String(Math.floor((hours % 1) * 60)).padStart(2, '0')}  ／  アメリカまで ${fmtKm(Math.max(0, USA_KM - w.km))} km`;
  const prog = w.km / USA_KM;
  $('progressBar').style.width = (prog * 100).toFixed(1) + '%';
  $('progressRider').style.left = (prog * 100).toFixed(1) + '%';
  drawMap($('minimap'), w.km);
  $('tiltMarker').style.left = (50 + clamp(w.phi / 1.05, -1, 1) * 50) + '%';
  const wt = w.waveTimer;
  $('waveMarker').style.left = (50 + clamp(wt / 1.2, -0.5, 1) * 50) + '%';
  $('waveMarker').style.opacity = wt < -0.35 ? 0.2 : 1;
  const dangerW = clamp((Math.abs(w.phi) - 0.6) / 0.4, 0, 1);
  $('danger').style.opacity = dangerW * (0.5 + 0.5 * Math.sin(state.t * 18));
  $('vignette').style.opacity = clamp((w.v - 8) / 25, 0, 0.7);
  sfx.rush(clamp(w.v / 25, 0.05, 0.9), clamp(w.v / 30, 0, 1));
}

function onWaterEvent(r) {
  const w = state.water;
  state.km = w.km;
  state.mode = 'ending';
  state.endKind = r;
  world.waveMesh.visible = false;
  $('danger').style.opacity = 0;
  if (r === 'fall') { state.endTimer = 2.4; showMessage('ドボン!!', 'bad', 2); showSub('バランスを崩して沈没…', 3); sfx.splash(1); emitSpray(rider.position, V(0, 4, 0), 5, 120); }
  else if (r === 'sink') { state.endTimer = 2.0; showMessage('ぷかぷか…', 'info', 2); showSub('ここで力尽きた', 3); }
  else if (r === 'arrive') { state.endTimer = 4.0; showMessage('アメリカ上陸!!!', 'perfect', 4); showSub('太平洋を滑って横断した…!', 4); sfx.jingle(true); flash(0.8); }
  sfx.rush(0);
}

// ---- 終了演出 ----
function updateEnding(dt) {
  state.endTimer -= dt;
  const k = state.endKind;
  if (k === 'fall' || k === 'sink') {
    rider.position.y -= dt * (k === 'fall' ? 0.6 : 0.25);
    if (k === 'fall') rider.rotateZ(dt * 2);
    camera.lookAt(rider.position);
  } else if (k === 'arrive') {
    rider.position.addScaledVector(world.H, dt * 2);
    rider.position.y = Math.max(rider.position.y, 0.6);
    if (Math.random() < dt * 6) emitSpray(rider.position.clone().addScaledVector(world.H, -40).add(V((Math.random() - 0.5) * 80, 25 + Math.random() * 20, 0)), V(0, 2, 0), 14, 60);
    camera.lookAt(rider.position);
  } else if (k === 'flyout' || k === 'sand') {
    camera.lookAt(rider.position);
  }
  sfx.rush(0);
  if (state.endTimer <= 0) showResult();
}

// ============================================================
//  リザルト
// ============================================================
function showResult() {
  state.mode = 'result';
  const c = COURSES[state.courseIdx];
  const km = state.km || 0;
  const flyout = state.flyout;
  const prev = getBest(c.id);
  const isNew = !flyout && km > prev && km > 0;
  if (isNew) localStorage.setItem(BEST_KEY + c.id, String(Math.round(km)));
  $('hud').classList.add('hidden');
  $('touch').classList.add('hidden');
  $('result').classList.remove('hidden');
  $('resTitle').textContent = `${c.stars} ${c.name}`;
  $('resDist').innerHTML = flyout ? '場外<small>記録なし</small>' : `${fmtKm(km)}<small>km</small>`;
  $('resRank').textContent = rankTitle(km, flyout);
  $('resNew').classList.toggle('hidden', !isNew);
  drawMap($('resMap'), km);
  const wr = state.waveRes;
  const endText = { flyout: 'コースアウト', sand: '砂浜に着地', fall: '転倒して沈没', sink: '失速して停止', arrive: 'アメリカ到達!!' }[state.endKind] || '-';
  const rows = [
    ['スタート', state.startJudge ? state.startJudge.label : '-'],
    ['スライダー最高速', `${Math.round(state.maxV * 3.6)} km/h`],
    ['出口スピード', state.exitV ? `${Math.round(state.exitV * 3.6)} km/h` : '-'],
    ['着水スピード', state.waterV0 ? `${Math.round(state.waterV0 * 3.6)} km/h` : '-'],
    ['波乗り', `BIG ${wr.perfect} ／ ナイス ${wr.great} ／ ふつう ${wr.good} ／ ミス ${wr.bad}`],
    ['結果', endText],
    ['ベスト', `${fmtKm(Math.max(prev, isNew ? km : 0))} km`],
  ];
  $('resTable').innerHTML = rows.map(([a, b]) => `<tr><td>${a}</td><td>${b}</td></tr>`).join('');
  setupSubmit(c, km, flyout);
  if (!flyout && state.endKind !== 'arrive') sfx.jingle(km > 3000);
  if (flyout) sfx.jingle(false);
  world.waveMesh && (world.waveMesh.visible = false);
}

// ============================================================
//  ランキング
// ============================================================
const modeLabel = (online) => (online ? 'オンライン（全国）' : isOnline ? 'オフライン中：この端末のみ' : 'この端末のみ');

// 他人が書いた名前は必ず textContent で入れる
function renderBoard(ol, rows, me) {
  ol.replaceChildren();
  if (!rows.length) {
    const li = document.createElement('li'); li.className = 'empty'; li.textContent = 'まだ記録がありません。一番乗りしよう！';
    ol.appendChild(li); return;
  }
  rows.forEach((r, i) => {
    const li = document.createElement('li');
    const rk = document.createElement('span'); rk.className = 'rk'; rk.textContent = `${i + 1}`;
    const nm = document.createElement('span'); nm.className = 'nm'; nm.textContent = String(r.name ?? '');
    const km = document.createElement('span'); km.className = 'km'; km.textContent = `${fmtKm(Number(r.km) || 0)} km`;
    li.append(rk, nm, km);
    if (me && String(r.name) === me.name && Number(r.km) === me.km) { li.classList.add('me'); me = null; }
    ol.appendChild(li);
  });
}

async function loadBoard(course, ol, modeEl, titleEl, me) {
  titleEl.textContent = `${course.stars} ${course.name}`;
  modeEl.textContent = '読み込み中…';
  ol.replaceChildren();
  const req = (loadBoard.seq = (loadBoard.seq || 0) + 1);
  const res = await fetchTop(course.id);
  if (req !== loadBoard.seq) return; // 古い応答は捨てる
  modeEl.textContent = modeLabel(res.online);
  renderBoard(ol, res.rows, me);
}

let submittedRun = false;
function setupSubmit(course, km, flyout) {
  submittedRun = false;
  const box = $('submitBox'), msg = $('submitMsg');
  msg.textContent = ''; msg.className = '';
  const canSubmit = !flyout && km >= 1;
  box.classList.toggle('hidden', !canSubmit);
  $('nameInput').value = getPlayerName();
  $('submitBtn').disabled = false;
  if (!canSubmit) msg.textContent = flyout ? '場外のためランキング登録はできません' : '';
  loadBoard(course, $('resBoard'), document.querySelector('.res-side .board-mode'), $('resBoardTitle'));
}

$('submitBox').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (submittedRun) return;
  const name = cleanName($('nameInput').value);
  const msg = $('submitMsg');
  if (!name) { msg.textContent = '名前を入れてください'; msg.className = 'warn'; $('nameInput').focus(); return; }
  const course = COURSES[state.courseIdx];
  const km = Math.round(state.km || 0);
  submittedRun = true;
  $('submitBtn').disabled = true;
  $('nameInput').blur();
  setPlayerName(name);
  msg.textContent = '送信中…'; msg.className = '';
  const r = await submitScore({ name, course: course.id, km, waves: state.water ? state.water.waveHits : 0, startJudge: state.startJudge ? state.startJudge.label : '' });
  if (r.error && !r.rank) { msg.textContent = r.error; msg.className = 'warn'; submittedRun = false; $('submitBtn').disabled = false; return; }
  msg.textContent = r.online
    ? `登録しました！ ${r.total}人中 ${r.rank}位 🎉`
    : (isOnline ? `通信できなかったので端末に保存しました（${r.rank}位）` : `登録しました！ この端末で ${r.rank}位`);
  msg.className = r.online || !isOnline ? 'ok' : 'warn';
  $('submitBox').classList.add('hidden');
  loadBoard(course, $('resBoard'), document.querySelector('.res-side .board-mode'), $('resBoardTitle'), { name, km });
});

let rankTab = 0;
function showRankTab(i) {
  rankTab = i;
  [...$('rankTabs').children].forEach((b, k) => b.setAttribute('aria-selected', String(k === i)));
  loadBoard(COURSES[i], $('rankBoard'), document.querySelector('.rank-inner .board-mode'), $('rankTitle'));
}
function openRanking() {
  $('rankScreen').classList.remove('hidden');
  showRankTab(rankTab);
}
function closeRanking() { $('rankScreen').classList.add('hidden'); }
$('rankTabs').innerHTML = COURSES.map((c) => `<button type="button" role="tab">${c.name}</button>`).join('');
[...$('rankTabs').children].forEach((b, i) => b.addEventListener('click', () => showRankTab(i)));
$('rankBtn').addEventListener('click', openRanking);
$('rankClose').addEventListener('click', closeRanking);

// ============================================================
//  起動
// ============================================================
buildPostureButtons();
setPosture(1);
toMenu();
$('loading').classList.add('hidden');
loop();

// デバッグ用
window.__game = { state, COURSES, startCourse, action, setPosture, get world() { return world; } };
