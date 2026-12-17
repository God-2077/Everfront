'use strict';
/* ===== Low-poly model helpers, lights, searchlights, weapon mounts (land air defence, tanks) ===== */
const MAT_CACHE = {};
function M(color, o) {
  const k = color + '|' + (o ? JSON.stringify(o) : '');
  if (!MAT_CACHE[k]) {
    MAT_CACHE[k] = new THREE.MeshPhongMaterial(Object.assign({ color: color, flatShading: true, shininess: 8, specular: 0x151515 }, o || {}));
    MAT_CACHE[k].userData.shared = true;   // cached: never disposed with a model
    if (!o) MAT_CACHE[k].userData.plain = true;   // just a colour: mergeStatic may bake it into vertex colours (PLAIN_MAT)
    MAT_CACHE[k].userData.mopts = o ? JSON.stringify(o) : '';   // never changed after: BATCH draws all of one options set in one batch (colour per instance)
  }
  return MAT_CACHE[k];
}
/* every plain M(colour) at once: the colour comes from the vertices (mergeStatic) */
const PLAIN_MAT = new THREE.MeshPhongMaterial({ vertexColors: true, flatShading: true, shininess: 8, specular: 0x151515 }); PLAIN_MAT.userData.shared = true;
/* Free a removed model's GPU resources (cached materials and the sprite geometry all sprites share are kept) */
function disposeTree(root) {
  root.traverse(o => {
    if (o.geometry && !o.isSprite) o.geometry.dispose();
    if (o.material && !o.material.userData.shared) o.material.dispose();
  });
}
/* Static meshes that share a material are merged into one mesh per material — and all those with a plain M(colour) into
   one mesh in PLAIN_MAT, their colours baked into the vertices: far fewer draw calls in both the shadow and the main
   pass. `dynamic` nodes (moving or toggled parts) stay separate; the static meshes inside each of them are merged the
   same way. (A material may be swapped on a merged mesh later: one without vertexColors ignores the baked colours.) */
const _mInv = new THREE.Matrix4(), _mRel = new THREE.Matrix4();
function concatF32(arrs) { let n = 0; for (const a of arrs) n += a.length; const out = new Float32Array(n); let o = 0; for (const a of arrs) { out.set(a, o); o += a.length; } return out; }
function mergeStatic(root, dynamic) {
  const skip = new Set(dynamic.filter(Boolean)), nested = [], groups = new Map();
  root.updateMatrixWorld(true); _mInv.copy(root.matrixWorld).invert();
  (function walk(o) {
    for (const c of o.children) {
      if (skip.has(c)) { nested.push(c); continue; }
      const mt = c.material;
      if (c.isMesh && !c.isInstancedMesh && !c.isBatchedMesh && !c.children.length && mt && !Array.isArray(mt) && !mt.transparent && !mt.map && c.geometry.attributes.normal) {
        const key = (mt.userData.plain ? 'plain' : mt.uuid) + '|' + c.castShadow + '|' + c.receiveShadow;
        (groups.get(key) || groups.set(key, []).get(key)).push(c);
      }
      walk(c);
    }
  })(root);
  for (const list of groups.values()) {   // (a lone mesh too: the merged one is non-indexed and batched like the rest)
    const vc = list.some(m => m.material !== list[0].material), pos = [], nor = [], col = [];   // several colours: baked into the vertices
    for (const m of list) {
      const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(_mRel.multiplyMatrices(_mInv, m.matrixWorld));
      pos.push(g.attributes.position.array); nor.push(g.attributes.normal.array);
      if (vc) { const c = m.material.color, n = g.attributes.position.count, a = new Float32Array(n * 3); for (let i = 0; i < n; i++) { a[i * 3] = c.r; a[i * 3 + 1] = c.g; a[i * 3 + 2] = c.b; } col.push(a); }
      g.dispose(); m.geometry.dispose(); m.removeFromParent();
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(concatF32(pos), 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(concatF32(nor), 3));
    if (vc) geo.setAttribute('color', new THREE.BufferAttribute(concatF32(col), 3));
    const mesh = new THREE.Mesh(geo, vc ? PLAIN_MAT : list[0].material);
    mesh.castShadow = list[0].castShadow; mesh.receiveShadow = list[0].receiveShadow;
    mesh.userData.batched = true; mesh.layers.set(BATCH_LAYER);   // drawn by its batch (BATCH, below), not on its own
    root.add(mesh);
  }
  for (const d of nested) mergeStatic(d, dynamic);
}
/* ===== Batched drawing of the merged static meshes (three.js BatchedMesh) =====
   mergeStatic leaves one merged mesh per material in every model / dynamic node; there are hundreds of them (every
   aircraft, vehicle, enemy, the base). They stay in the scene graph as they are — visibility, matrixWorld, the doors,
   clones, Box3 all work as before — but on BATCH_LAYER, which the camera doesn't draw. BATCH.sync() (renderFrame, before
   the render) gives each one an instance in a shared BatchedMesh per (material, shadows, vertex colours) and copies its
   world matrix / visibility: a batch is one draw call (WEBGL_multi_draw) for all its instances.
   - A geometry is added to its batch once (enemy / vehicle clones share their template's), removed when it is disposed
     (disposeTree): its instances go with it.
   - A mesh not drawn this frame (hidden, behind a shut door, not in the scene) has its instance hidden; one out of the
     scene for good (a dropped enemy clone, a pooled vehicle) gives its instance back after ~1 s (taken again when it is
     back).
   - A mesh whose material was swapped (wreckArmor: a burnt M() colour) moves to that material's batch (no new program).
   - The M(colour, options) materials (cached, never changed) share one batch per options set: its material is
     M(white, options), the colour goes per instance. Others (PLAIN_MAT, the seasonal roofs, windows) get one each.
   - The batches grow (instances, vertices: optimize first) and never shrink; an empty one is disposed. */
const BATCH_LAYER = 1;
const BATCH = {
  groups: new Map(), recs: new WeakMap(), live: [], frame: 0, gcT: 0,
  ev: { grow: 0, batch: 0 },   // growth (a whole-buffer copy + upload) / new batches (a new pipeline) — perfReport's hitch log
  key(m) { const mo = m.material.userData.mopts; return (mo != null ? 'M' + mo : m.material.uuid) + '|' + m.castShadow + '|' + m.receiveShadow + '|' + !!m.geometry.attributes.color; },
  group(m) {
    const k = this.key(m); let G = this.groups.get(k);
    if (!G) {
      this.ev.batch++;
      const mo = m.material.userData.mopts, bm = new THREE.BatchedMesh(1024, 32768, 0, mo != null ? M(0xffffff, mo ? JSON.parse(mo) : undefined) : m.material);
      bm.castShadow = m.castShadow; bm.receiveShadow = m.receiveShadow;
      bm.frustumCulled = false; bm.perObjectFrustumCulled = true; bm.sortObjects = false;   // (instances move: no whole-batch bounds; opaque, unsorted)
      bm.userData.batch = true; scene.add(bm);
      G = { bm, geos: new Map(), k, tint: mo != null }; this.groups.set(k, G);
    }
    return G;
  },
  /* the batch's id of a geometry, added on first use (room made by optimize(), else by growing the buffers) */
  geoId(G, geo) {
    let e = G.geos.get(geo);
    if (e) return e;
    const bm = G.bm, n = geo.attributes.position.count;
    let id;
    try { id = bm.addGeometry(geo); }
    catch (err) {
      this.ev.grow++; bm.optimize();
      try { id = bm.addGeometry(geo); }
      catch (err2) { bm.setGeometrySize(Math.max(bm._maxVertexCount * 2, bm._maxVertexCount + n * 2), 0); bm.material.needsUpdate = true; id = bm.addGeometry(geo); }
    }
    e = { id, recs: new Set() }; G.geos.set(geo, e);
    geo.addEventListener('dispose', () => this.dropGeometry(G, geo));
    return e;
  },
  dropGeometry(G, geo) {
    const e = G.geos.get(geo); if (!e) return;
    G.bm.deleteGeometry(e.id);                                   // (deletes its instances)
    for (const r of e.recs) { r.dead = true; this.recs.delete(r.m); }
    G.geos.delete(geo); this.live = this.live.filter(r => !r.dead);
    if (!G.geos.size) { scene.remove(G.bm); G.bm.dispose(); this.groups.delete(G.k); }   // (the materials of a rebuilt model: its batch is gone)
  },
  add(m) {
    const G = this.group(m), e = this.geoId(G, m.geometry), bm = G.bm;
    let inst;
    try { inst = bm.addInstance(e.id); }
    catch (err) { this.ev.grow++; bm.setInstanceCount(bm.maxInstanceCount * 2); bm.material.needsUpdate = true; inst = bm.addInstance(e.id); }
    if (G.tint) bm.setColorAt(inst, m.material.color);
    const r = { m, G, e, inst, mat: m.material, seen: 0, seenT: T, vis: true, dead: false };
    e.recs.add(r); this.recs.set(m, r); this.live.push(r);
    return r;
  },
  remove(r) {
    if (r.dead) return;
    r.dead = true; r.G.bm.deleteInstance(r.inst); r.e.recs.delete(r); this.recs.delete(r.m);
    const i = this.live.indexOf(r); if (i >= 0) this.live.splice(i, 1);
  },
  /* before every render (scene.updateMatrixWorld() done): every merged mesh in view → its instance */
  sync() {
    const f = ++this.frame;
    scene.traverseVisible(o => {
      if (!o.isMesh || !o.userData.batched) return;
      let r = this.recs.get(o);
      if (r && o.material !== r.mat) { this.remove(r); r = null; }   // its material swapped (a wreck: burnt M()): into that material's batch
      if (!r) r = this.add(o);
      r.seen = f; r.seenT = T; r.G.bm.setMatrixAt(r.inst, o.matrixWorld);
      if (!r.vis) { r.vis = true; r.G.bm.setVisibleAt(r.inst, true); }
    });
    let dead = false; const gc = T - this.gcT > 0.5; if (gc) this.gcT = T; if (this.gone) this.gone.length = 0;
    for (const r of this.live) {
      if (r.seen === f || r.dead) continue;
      if (r.vis) { r.vis = false; r.G.bm.setVisibleAt(r.inst, false); }
      // out of the scene for ~1 s (sim time; a dropped clone, a pooled vehicle): the instance is freed (taken again on its return)
      if (gc && T - r.seenT > 1) { let p = r.m; while (p.parent) p = p.parent; if (p !== scene) dead = true, (this.gone || (this.gone = [])).push(r); }
    }
    if (dead) for (const r of this.gone) this.remove(r);   // (not while iterating: remove() takes it off `live`)
  },
  /* the warm-up (under the splash, before anything is drawn): every merged mesh's geometry into its batch now, hidden
     ones too (an aircraft in a shut shelter, the enemy / vehicle / fly-by templates) — the batches grew mid-fight
     otherwise (optimize / setGeometrySize copy and upload a whole batch: a stall). Instances: 1024 a batch from the
     start. A batch resized once drawn must rebind: its render object keeps the textures / geometry it was built with
     (r187 re-reads the cache key — which holds the textures' uuids — only when the material's version changes), so
     the growth branches above bump the material (needsUpdate): without it the batch went on drawing from its old
     matrices texture, the models frozen where they were at the resize while their (sprite) lights moved on */
  prefill(root) { root.traverse(o => { if (o.isMesh && o.userData.batched) this.geoId(this.group(o), o.geometry); }); },
  /* draw calls / instances / vertices in the batches (tests, the measurements in CLAUDE.md) */
  stats() { let n = 0, v = 0; for (const G of this.groups.values()) { n += G.bm._instanceInfo.filter(i => i.active).length; v += G.bm._maxVertexCount; } return { batches: this.groups.size, instances: n, vertices: v, live: this.live.length }; }
};

const mm = c => (c && c.isMaterial) ? c : M(c);
function shade(m, cast) { m.castShadow = cast !== false; m.receiveShadow = true; return m; }
function box(p, w, h, d, c, x, y, z) { const m = shade(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mm(c))); m.position.set(x, y, z); p.add(m); return m; }
function cyl(p, rt, rb, h, seg, c, x, y, z) { const m = shade(new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mm(c))); m.position.set(x, y, z); p.add(m); return m; }
/* Box whose top face is scaled (tx, tz) and shifted (sx) — sloped walls */
function taper(p, w, h, d, c, x, y, z, tx, tz, sx) {
  const g = new THREE.BoxGeometry(w, h, d), pos = g.attributes.position;
  for (let i = 0; i < pos.count; i++) if (pos.getY(i) > 0) { pos.setX(i, pos.getX(i) * tx + (sx || 0)); pos.setZ(i, pos.getZ(i) * tz); }
  g.computeVertexNormals();
  const m = shade(new THREE.Mesh(g, mm(c))); m.position.set(x, y, z); p.add(m); return m;
}
/* Prism from an XZ outline ([[x,z],...]) from y0 with height h */
function prism(p, pts, y0, h, c) {
  const s = new THREE.Shape();
  pts.forEach((q, i) => i ? s.lineTo(q[0], -q[1]) : s.moveTo(q[0], -q[1]));
  const g = new THREE.ExtrudeGeometry(s, { depth: h, bevelEnabled: false });
  g.rotateX(-Math.PI / 2); g.translate(0, y0, 0);
  const m = shade(new THREE.Mesh(g, mm(c))); p.add(m); return m;
}
/* Pole between two points */
function strut(p, a, b, r, c) {
  const d = new V3().subVectors(b, a), L = d.length();
  const m = shade(new THREE.Mesh(new THREE.CylinderGeometry(r, r, L, 4), mm(c)));
  m.position.copy(a).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new V3(0, 1, 0), d.normalize()); p.add(m); return m;
}
const DECK_MARK_MATS = {};
function deckLine(p, x1, z1, x2, z2, w, color, y) {
  if (!DECK_MARK_MATS[color]) {
    DECK_MARK_MATS[color] = new THREE.MeshPhongMaterial({ color, flatShading: true, shininess: 4, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    DECK_MARK_MATS[color].userData.shared = true;
  }
  const dx = x2 - x1, dz = z2 - z1, L = Math.hypot(dx, dz);
  const g = new THREE.PlaneGeometry(L, w); g.rotateX(-Math.PI / 2);
  const m = new THREE.Mesh(g, DECK_MARK_MATS[color]); m.receiveShadow = true;
  m.position.set((x1 + x2) / 2, y, (z1 + z2) / 2); m.rotation.y = Math.atan2(-dz, dx);
  p.add(m); return m;
}
function dashed(p, x1, z1, x2, z2, w, color, y, dash, gap) {
  const L = Math.hypot(x2 - x1, z2 - z1), ux = (x2 - x1) / L, uz = (z2 - z1) / L;
  for (let s = 0; s < L; s += dash + gap) { const e = Math.min(L, s + dash); deckLine(p, x1 + ux * s, z1 + uz * s, x1 + ux * e, z1 + uz * e, w, color, y); }
}
function windowMat() { return new THREE.MeshPhongMaterial({ color: 0x14202c, emissive: 0x000000, shininess: 70, specular: 0x7090b0, flatShading: true }); }

/* ===== Navigation lights (point sprites) =====
   One instanced Sprite per group (WebGPU draws points only 1 px wide: a PointsNodeMaterial on a Sprite gives sized ones):
   per instance the light's position and colour; size in pixels (material.size), opacity, the glow texture. Tagged
   userData.nav (aircraft switch theirs with their engines). NavSprite keeps its instance count when cloned (Sprite.copy
   doesn't copy `count`: a cloned vehicle showed only the first of its head / tail lights). */
const NAV_MATS = [];
class NavSprite extends THREE.Sprite { copy(s, r) { super.copy(s, r); this.count = s.count; return this; } }
function navLights(parent, list, blink, scale) {
  const n = list.length, pos = new Float32Array(n * 3), col = new Float32Array(n * 3), c = new THREE.Color();
  list.forEach((l, i) => { pos[i * 3] = l[0]; pos[i * 3 + 1] = l[1]; pos[i * 3 + 2] = l[2]; c.setHex(l[3]); c.toArray(col, i * 3); });
  const { instancedBufferAttribute: iba, vec4, materialColor } = THREE.TSL;
  const m = new THREE.PointsNodeMaterial({ size: 8, map: TEX.glow, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, sizeAttenuation: false, fog: false, opacity: 0 });
  m.positionNode = iba(new THREE.InstancedBufferAttribute(pos, 3));
  m.colorNode = vec4(iba(new THREE.InstancedBufferAttribute(col, 3)), 1).mul(materialColor);
  m.userData = { scale: scale || 1.1, blink: blink || null };
  NAV_MATS.push(m);
  const pts = new NavSprite(m); pts.count = n; pts.frustumCulled = false; pts.renderOrder = 5; pts.userData.nav = true;
  parent.add(pts); return pts;
}

/* ===== Searchlights with visible beam ===== */
const SEARCHLIGHTS = [];
/* the beam: additive, fading along its length and toward its edges (a node material). Shaded in sRGB as it always was,
   turned linear by c^BEAM_G: added in the linear HDR target, the exact sRGB curve came out ~4x fainter than on the old
   sRGB screen */
const BEAM_G = 1.25;
function coneMaterial(color, len) {
  const { uniform, positionLocal, normalView, vec3, vec4, pow, clamp, abs, float } = THREE.TSL;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
  const c = new THREE.Color(color).convertLinearToSRGB(), uOpacity = uniform(0);
  const d = clamp(positionLocal.z.div(len), 0, 1), a = uOpacity.mul(pow(float(1).sub(d), 1.7)).mul(float(0.25).add(pow(abs(normalView.z), 1.3).mul(0.75)));
  m.colorNode = vec4(pow(vec3(c.r, c.g, c.b).mul(a), vec3(BEAM_G)), 1);
  m.uOpacity = uOpacity;   // (updateLights)
  return m;
}
function makeSearchlight(parent, x, y, z, opts) {
  const o = Object.assign({ color: 0xfff1d6, angle: 0.16, len: 22, intensity: 2.2, cone: true, coneOpacity: 0.35, housing: true }, opts || {});
  const holder = new THREE.Object3D(); holder.position.set(x, y, z); parent.add(holder);
  let light = null;
  if (o.light) light = o.light;   // a light in the scene, following the holder
  else if (!o.noLight || GPU.clustered) {   // real light is optional: many spotlights get expensive on the GPU (not with clustered lighting)
    light = new THREE.SpotLight(o.color, 0, o.len * 2.2, o.angle, 0.45, 2);   // (intensity × SPOT_K: updateLights)
    light.layers.enable(2);   // (VOL_LAYER: it lights the haze, main.js VOLUME)
    holder.add(light);
    const target = new THREE.Object3D(); target.position.set(0, 0, 10); holder.add(target); light.target = target;
  }
  if (o.housing) { const h = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.2, 6), M(0x2b2f33)); h.rotation.x = Math.PI / 2; holder.add(h); }
  let cone = null;
  if (o.cone) {
    const g = new THREE.ConeGeometry(Math.tan(o.angle) * o.len, o.len, 20, 1, true);
    g.translate(0, -o.len / 2, 0); g.rotateX(-Math.PI / 2);
    cone = new THREE.Mesh(g, coneMaterial(o.color, o.len)); cone.renderOrder = 4; cone.frustumCulled = false;
    holder.add(cone);
  }
  const s = { holder, light, cone, o, enabled: 1, follow: !!(o.light || o.pool) };
  SEARCHLIGHTS.push(s);
  return s;
}

/* ===== Seasonal shared materials: roofs and shelter arches turn white in winter (terrain.js sets their colour) ===== */
function sharedMat(color, o) { const m = new THREE.MeshPhongMaterial(Object.assign({ color, flatShading: true, shininess: 6, specular: 0x111111 }, o || {})); m.userData.shared = true; return m; }
const ROOF_MAT = sharedMat(0x5d636a), ARCH_MAT = sharedMat(0x8a8a80);
const ARCH_COLORS = { spring: 0x8a8a80, summer: 0xa89a7c, autumn: 0x86847a, winter: 0xe4eaf0 };
const OLIVE2 = 0x4a4f38, DARK = 0x2a2d2f;
