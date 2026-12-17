'use strict';
/* ===== Scene host: renderer, pipeline, camera, environment and lights =====
   Adapted from Forward Air Base (GPL-3.0). Everfront keeps only the rendering host:
   the simulation, units, dispatch and UI live in src/sim and src/engine. The base
   weapons, audio, fly-bys, missions and tanker host code are intentionally absent. */

let scene, camera, renderer, sunLight, hemi, BASE;
let AIRCRAFT = [];
const FX = {};
let T = 0, paused = false, lastMs = 0, frameAvg = 0, shadowN = 0, ready = false;
const ENV = {
  elev: 30,
  lightsOn: 0,
  lamps: 0,
  night: 0,
  hemiI: 1,
  ppu: 10,
  fogTint: new THREE.Color(0x9fc0da),
  smokeTint: new THREE.Color(0xbbbbbb),
  dustTint: new THREE.Color(0xa89878),
};

/* ---- URL test parameters (browser preview and Playwright) ---- */
const QS = new URLSearchParams(location.search);
if (QS.has('hour')) {
  CFG.timeMode = 'fixed';
  CFG.fixedHour = parseFloat(QS.get('hour'));
}
if (QS.has('zoom')) CFG.zoom = parseFloat(QS.get('zoom'));
if (QS.has('season')) CFG.season = QS.get('season');
if (QS.has('weather')) CFG.weatherMode = QS.get('weather');

const GPU = { webgpu: false, clustered: false, reloading: false };
const LIGHT_MAX = 128;
const GL_KEY = 'everfront.gl.v1';
const LOST_KEY = 'everfront.lost.v1';
const GL_VER = 'everfront-1';
function gpuFellBack() {
  try {
    const d = JSON.parse(localStorage.getItem(GL_KEY) || 'null');
    return !!d && d.v === GL_VER && d.gl === 'webgl2';
  } catch {
    return false;
  }
}
function watchGpuErrors() {
  const dev = renderer.backend.device,
    t0 = performance.now();
  let n = 0;
  if (dev && dev.addEventListener)
    dev.addEventListener('uncapturederror', () => {
      if (++n < 20 || performance.now() - t0 > 30000 || GPU.fellBack) return;
      GPU.fellBack = true;
      console.warn('WebGPU keeps failing: reloading on WebGL 2 for this release');
      try {
        localStorage.setItem(GL_KEY, JSON.stringify({ v: GL_VER, gl: 'webgl2' }));
      } catch {}
      location.reload();
    });
}

/* ======================= init ======================= */
async function init() {
  const canvas = document.getElementById('c');
  renderer = new THREE.WebGPURenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
    trackTimestamp: false,
    forceWebGL: QS.get('gl') === 'webgl2' || gpuFellBack(),
  });
  const lost = renderer.onDeviceLost;
  renderer.onDeviceLost = (info) => {
    if (lost) lost.call(renderer, info);
    if (GPU.reloading) return;
    GPU.reloading = true;
    if (renderer.backend && renderer.backend.isWebGPUBackend)
      try {
        const now = Date.now(),
          d = JSON.parse(localStorage.getItem(LOST_KEY) || 'null'),
          ts = (d && d.v === GL_VER ? d.t : []).filter((t) => now - t < 600000);
        ts.push(now);
        localStorage.setItem(LOST_KEY, JSON.stringify({ v: GL_VER, t: ts }));
        if (performance.now() < 30000 || ts.length >= 2)
          localStorage.setItem(GL_KEY, JSON.stringify({ v: GL_VER, gl: 'webgl2' }));
      } catch {}
    setTimeout(() => location.reload(), 2000);
  };
  await renderer.init();
  GPU.webgpu = !!renderer.backend.isWebGPUBackend;
  if (GPU.webgpu) watchGpuErrors();
  GPU.clustered = GPU.webgpu && QS.get('clustered') === '1';
  if (GPU.clustered) renderer.lighting = new THREE.ClusteredLighting(LIGHT_MAX);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.toneMapping = THREE.NeutralToneMapping;
  renderer.info.autoReset = false;
  scene = new THREE.Scene();
  scene.fog = new THREE.Fog(0x9fc0da, 300, 800);
  scene.matrixWorldAutoUpdate = false;
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 700);

  hemi = new THREE.HemisphereLight(0xffffff, 0x333333, 0.6);
  scene.add(hemi);
  sunLight = new THREE.DirectionalLight(0xffffff, 1);
  sunLight.castShadow = true;
  sunLight.shadow.autoUpdate = false;
  sunLight.shadow.mapSize.set(2048, 2048);
  Object.assign(sunLight.shadow.camera, {
    left: -50,
    right: 50,
    top: 50,
    bottom: -50,
    near: -100,
    far: 400,
  });
  sunLight.shadow.bias = -0.0006;
  sunLight.shadow.normalBias = 0.03;
  scene.add(sunLight);
  scene.add(sunLight.target);

  BASE = buildBase();
  scene.add(BASE.group);
  BASE.group.updateMatrixWorld(true);
  TERRAIN.build(seasonNow());

  FX.tracers = new Tracers(scene, 1200);
  FX.flash = new SpriteFX(scene, TEX.flash, THREE.AdditiveBlending, 160);
  FX.smoke = new SpriteFX(scene, TEX.smoke, THREE.NormalBlending, 420, true);
  FX.lights = new FlashLights(scene, GPU.clustered ? 24 : 4);
  FX.fire = new FlameFX(scene, 240);
  WEATHER.build();

  ready = true;
  window.addEventListener('resize', resize);
  await startSandbox(canvas);
}

/* ======================= shader warm-up ======================= */
let SHADERS_READY = false;
function compileVisible(root, target) {
  const hid = [],
    bat = [];
  root.traverse((o) => {
    if (!o.visible && !o.isLight) {
      hid.push(o);
      o.visible = true;
    }
    if (o.userData.batched && o.visible) bat.push(o);
  });
  for (const o of bat) o.visible = false;
  const p = renderer.compileAsync(root, camera, target);
  for (const o of bat) o.visible = true;
  for (const o of hid) o.visible = false;
  return p;
}
function warmFrame() {
  const hid = [],
    cnt = [];
  scene.traverse((o) => {
    if (!o.visible && !o.isLight) {
      hid.push(o);
      o.visible = true;
    }
    if ((o.isInstancedMesh || o.isSprite) && o.count === 0) {
      cnt.push(o);
      o.count = 1;
    }
  });
  renderFrame();
  for (const o of hid) o.visible = false;
  for (const o of cnt) o.count = 0;
}
async function warmShaders() {
  if (QS.get('warm') === '0') {
    SHADERS_READY = true;
    return;
  }
  const g = new THREE.Group();
  for (const type of Object.values(AIRCRAFT_TYPES)) {
    const model = type.buildModel();
    model.setFold?.(0);
    g.add(model.group);
  }
  g.add(buildTu22());
  for (const build of Object.values(VEH_BUILD)) g.add(build());
  BATCH.prefill(scene);
  BATCH.prefill(g);
  scene.updateMatrixWorld();
  BATCH.sync();
  const spots = SEARCHLIGHTS.filter((s) => s.light).map((s) => s.light),
    flip = () => spots.forEach((l) => (l.visible = !l.visible));
  try {
    await compileVisible(scene);
    await compileVisible(g, scene);
    if (!SHADERS_READY) {
      flip();
      await compileVisible(scene);
      await compileVisible(g, scene);
    }
  } catch (e) {
    console.warn('shader warm-up', e);
  }
  spots.forEach((l) => (l.visible = GPU.clustered || ENV.lightsOn > 0));
  g.position.copy(CAM_TGT);
  g.children.forEach((m, i) => m.position.set(((i % 6) - 2.5) * 4, 6, Math.floor(i / 6) * 4 - 4));
  if (!SHADERS_READY) {
    scene.add(g);
    warmFrame();
    flip();
    warmFrame();
    flip();
    scene.remove(g);
  }
  renderFrame();
  SHADERS_READY = true;
}

/* ======================= render pipeline ======================= */
let pipeline = null, bloomNode = null, sceneOut = null, pipeBloom = null, scenePass = null;
const GRADE = {
  day: { sat: 0.87, con: 0.9, mid: 0.44 },
  night: { sat: 0.8, con: 0.87, mid: 0.33 },
  u: null,
};
function gradeOut(n) {
  const { renderOutput, luminance, mix, vec3, uniform } = THREE.TSL;
  if (!GRADE.u)
    GRADE.u = {
      sat: uniform(GRADE.day.sat),
      con: uniform(GRADE.day.con),
      mid: uniform(GRADE.day.mid),
    };
  const U = GRADE.u, c = renderOutput(n), rgb = c.rgb, l = luminance(rgb);
  const s = mix(vec3(l), rgb, U.sat), g = s.sub(U.mid).mul(U.con).add(U.mid);
  return THREE.TSL.vec4(g, c.a);
}
function buildPipeline() {
  pipeline = new THREE.RenderPipeline(renderer);
  pipeline.outputColorTransform = false;
  const sp = (scenePass = THREE.TSL.pass(scene, camera, { samples: 4 }));
  sceneOut = sp.getTextureNode('output');
  bloomNode = THREE.bloom(sceneOut, 0.5, 0.45, 1);
  updateBloom();
}
let HDR = 1;
function updateBloom() {
  HDR = CFG.bloom ? 1 : 0;
  const k = HDR * (0.35 + 0.65 * ENV.lightsOn);
  FX.flash.uK.value = 1 + 1.1 * k;
  FX.fire.uK.value = 1 + 1.3 * k;
  FX.tracers.mesh.material.color.setScalar(1 + 1.2 * k);
  if (WEATHER.bolt) WEATHER.bolt.material.color.setRGB(0.75, 0.8, 1).multiplyScalar(1 + 3 * HDR);
  if (!pipeline) return;
  if (pipeBloom !== CFG.bloom) {
    pipeBloom = CFG.bloom;
    pipeline.outputNode = gradeOut(CFG.bloom ? sceneOut.add(bloomNode) : sceneOut);
    pipeline.needsUpdate = true;
  }
  const D = GRADE.day, N = GRADE.night, kn = ENV.night;
  GRADE.u.sat.value = lerp(D.sat, N.sat, kn);
  GRADE.u.con.value = lerp(D.con, N.con, kn);
  GRADE.u.mid.value = lerp(D.mid, N.mid, kn);
  bloomNode.strength.value = lerp(0.5, 0.7, ENV.night);
  bloomNode.threshold.value = lerp(1.4, 0.55, ENV.lightsOn);
  bloomNode.radius.value = 0.55;
}
function renderFrame() {
  renderer.info.reset();
  if (CFG.shadows && (++shadowN % 2 === 0 || !(frameAvg > 0 && frameAvg < 20))) {
    fitShadow();
    sunLight.shadow.needsUpdate = true;
  }
  scene.updateMatrixWorld();
  BATCH.sync();
  if (!pipeline) buildPipeline();
  pipeline.render();
}

/* ======================= camera & environment ======================= */
function updateCamera() {
  const w = window.innerWidth, h = window.innerHeight, aspect = w / h, viewH = (60 * 100) / CFG.zoom;
  camera.left = (-viewH * aspect) / 2;
  camera.right = (viewH * aspect) / 2;
  camera.top = viewH / 2;
  camera.bottom = -viewH / 2;
  camera.updateProjectionMatrix();
  ENV.ppu = h / viewH;
  WEATHER.applyFog();
  updateCameraPose();
}
const CAM_D = 160, CAM_TGT = new V3(0, 2.5, -4);
let camAz = CFG.camAngle * DEG;
function updateCameraPose() {
  const el = CFG.camElev * DEG;
  camera.position.set(
    CAM_TGT.x + Math.cos(el) * Math.cos(camAz) * CAM_D,
    CAM_TGT.y + Math.sin(el) * CAM_D,
    CAM_TGT.z + Math.cos(el) * Math.sin(camAz) * CAM_D,
  );
  camera.lookAt(CAM_TGT);
}
const _hg = new THREE.Color();
function updateEnvironment() {
  const season = seasonNow();
  if (season !== TERRAIN.season) TERRAIN.build(season);
  const S = SEASONS[season];
  const sp = sunPosition(getNow(), CFG.lat, CFG.lon);
  ENV.elev = sp.elev;
  const k = skyAt(sp.elev);
  WEATHER.apply(k, sp.elev);
  const dirOf = (az, el) =>
    new V3(
      Math.sin(az * DEG) * Math.cos(el * DEG),
      Math.sin(el * DEG),
      -Math.cos(az * DEG) * Math.cos(el * DEG),
    );
  const sunDir = dirOf(sp.az, Math.max(sp.elev, 7)), moonDir = dirOf(sp.az + 160, 42);
  const dir = sunDir.lerp(moonDir, smoothstep(-2, -7, sp.elev)).normalize();
  sunLight.position.copy(dir).multiplyScalar(150);
  sunLight.target.position.set(0, 0, 0);
  sunLight.color.copy(k.sun);
  sunLight.intensity = sunLightK(k.si, k.hi);
  _hg.setHex(S.hg).multiplyScalar(lerp(0.35, 1, smoothstep(-8, 12, sp.elev)));
  hemi.color.copy(k.hs);
  hemi.groundColor.copy(k.hg).lerp(_hg, 0.6);
  hemi.intensity = ENV.hemiI = skyLight(k.hi);
  sunLight.shadow.radius = lerp(3.5, 1.3, smoothstep(4, 35, sp.elev)) + 4 * WEATHER.oc;
  sunLight.shadow.intensity =
    lerp(0.8, 1, smoothstep(-7, 2, sp.elev)) * (1 - 0.75 * WEATHER.oc) * (CFG.shadows ? 1 : 0);
  scene.fog.color.copy(k.fog);
  renderer.setClearColor(k.fog);
  ENV.fogTint.copy(k.fog);
  ENV.smokeTint.copy(k.smoke);
  ENV.dustTint.setHex(S.ground).lerp(k.smoke, 0.45);
  ENV.lightsOn = 1 - smoothstep(-3, 5, sp.elev);
  ENV.lamps = Math.max(ENV.lightsOn, WEATHER.lamps());
  ENV.night = 1 - smoothstep(-10, 1, sp.elev);
  updateBloom();
  BASE.winMat.emissive.setHex(0xffc27a).multiplyScalar((0.75 + 0.85 * HDR) * ENV.lamps);
}

/* ======================= lights, guards and shadow fit ======================= */
const _w = new V3();
const shownTree = (o) => {
  for (; o; o = o.parent) if (!o.visible) return false;
  return true;
};
function followLight(s) {
  s.holder.updateWorldMatrix(true, false);
  const m = s.holder.matrixWorld;
  s.light.position.setFromMatrixPosition(m);
  s.light.target.position.set(0, 0, 10).applyMatrix4(m);
}
function updateLights() {
  for (const m of NAV_MATS) {
    let a = m.userData.day ? Math.max(ENV.lamps, 0.75) : ENV.lamps;
    const b = m.userData.blink;
    if (b) {
      const ph = (T / b.period + (b.phase || 0)) % 1;
      a *= ((ph + 1) % 1) < b.duty ? 1 : 0;
    }
    m.opacity = a;
    m.size = m.userData.scale * ENV.ppu;
    m.color.setScalar(1 + 1.6 * HDR * ENV.lamps);
  }
  const spotsOn = GPU.clustered || ENV.lightsOn > 0;
  for (const s of SEARCHLIGHTS) {
    if (s.follow && s.light) followLight(s);
    const on = ENV.lightsOn * s.enabled * (s.follow && !shownTree(s.holder) ? 0 : 1),
      beam =
        Math.max(ENV.lamps, ENV.lightsOn) *
        s.enabled *
        (1 + 1.2 * WEATHER.fog + 0.5 * WEATHER.rain);
    if (s.light) {
      s.light.intensity = s.o.intensity * on * SPOT_K;
      s.light.visible = spotsOn;
    }
    if (s.cone) {
      s.cone.material.uOpacity.value =
        s.o.coneOpacity * beam * (0.45 + 0.55 * Math.max(ENV.night, WEATHER.fog * 0.6));
      s.cone.visible = true;
    }
  }
}
function updateSite(dt) {
  animateFieldLights(dt);
  for (const sl of BASE.guards) {
    const sw = sl.sweep,
      ang = sw.base + Math.sin(T * sw.speed + sw.ph) * sw.amp,
      h = sl.holder.position;
    sl.holder.lookAt(_w.set(h.x + Math.cos(ang) * sw.dist, 0, h.z - Math.sin(ang) * sw.dist));
  }
}
const _shc = new V3(),
  _shi = new THREE.Matrix4(),
  SCREEN_CORNERS = [
    [-1, -1],
    [1, -1],
    [1, 1],
    [-1, 1],
  ];
function fitShadow() {
  const sc = sunLight.shadow.camera;
  camera.updateMatrixWorld();
  _shi.lookAt(sunLight.position, sunLight.target.position, sc.up).setPosition(sunLight.position).invert();
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const c of SCREEN_CORNERS) {
    screenGround(c[0], c[1], 0, _shc).applyMatrix4(_shi);
    x0 = Math.min(x0, _shc.x);
    x1 = Math.max(x1, _shc.x);
    y0 = Math.min(y0, _shc.y);
    y1 = Math.max(y1, _shc.y);
  }
  const m = 6;
  if (
    Math.abs(sc.left - (x0 - m)) +
      Math.abs(sc.right - (x1 + m)) +
      Math.abs(sc.bottom - (y0 - m)) +
      Math.abs(sc.top - (y1 + m)) <
    0.5
  )
    return;
  sc.left = x0 - m;
  sc.right = x1 + m;
  sc.bottom = y0 - m;
  sc.top = y1 + m;
  sc.updateProjectionMatrix();
}
