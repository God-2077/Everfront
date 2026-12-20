// Preserve a local pivot for each facility while retaining the renderer's batched paths.
const structures = new Map(),
  ruins = new Map(),
  ruinTemplates = new Map();
function isolateStructure(parent, dynamic, site, index) {
  if (!site) return;
  const pivot = new THREE.Group();
  pivot.position.set(site.x, 0, site.z);
  for (const node of parent.children.slice(index)) {
    node.position.sub(pivot.position);
    pivot.add(node);
  }
  parent.add(pivot);
  dynamic.push(pivot);
  structures.set(site.id, pivot);
}
function rubbleFor(p) {
  const key = ['strip', 'battery', 'radar', 'store'].includes(p.kind)
    ? p.kind
    : p.kind === 'hangar' || p.kind === 'shop'
      ? 'hall'
      : p.kind === 'fuel'
        ? 'tank'
        : 'house';
  if (!ruinTemplates.has(key)) {
    const g = new THREE.Group();
    const runway = key === 'strip',
      wide = key === 'hall' || key === 'tank';
    for (let i = 0; i < (runway ? 4 : 1); i++) {
      const x = runway ? [-17, 4, 18, 31][i] : 0,
        z = runway ? Math.sin(i * 3.7) * 0.78 : 0;
      const r = runway ? 1.35 : wide ? 4.9 : 3;
      cyl(g, r, r * 1.04, 0.046, 11, 0x463830, x, 0.083, z);
      cyl(g, r * 0.74, r * 0.86, 0.045, 9, 0x251f1b, x, 0.119, z);
      for (let j = 0; j < (runway ? 9 : 27); j++) {
        const a = j * 2.4,
          f = runway ? 0.86 : 0.3 + (j % 6) * 0.13;
        const h = runway ? 0.18 : 0.44 + (j % 5) * 0.19;
        const part = box(
          g,
          runway ? 0.5 : 0.65 + (j % 3) * 0.48,
          h,
          runway ? 0.24 : 0.87,
          [0x4f4a43, 0x6e6358, 0x332e2a, 0x898379][j % 4],
          x + r * f * Math.cos(a),
          h * 0.48 + 0.08,
          z + r * f * Math.sin(a),
        );
        part.rotation.set(Math.sin(j) * 0.3, a, Math.cos(j) * 0.39);
      }
      if (key === 'tank')
        for (const side of [-1, 1]) {
          const drum = cyl(g, 2, 2.15, 1.4, 18, 0x483b35, side * 2.1, 0.64, 0);
          drum.rotation.x = side * 0.24;
          const lid = cyl(g, 1.95, 2, 0.16, 16, 0x2f2c2b, side * 2.25, 1.44, 0.36);
          lid.rotation.z = side * 0.32;
        }
      if (key === 'radar') {
        box(g, 4, 0.22, 0.22, 0x554f4b, -0.3, 0.9, 0).rotation.z = -0.36;
        box(g, 0.36, 0.8, 2.6, 0x655f59, -1.94, 1.57, 0).rotation.y = 0.35;
      }
      if (key === 'battery') {
        cyl(g, 1.5, 1.7, 0.9, 12, 0x393832, 0, 0.53, 0);
        for (let j = -1; j <= 1; j++)
          box(g, 3.4, 0.43, 0.43, 0x373732, -0.32, 1.21, j * 0.55).rotation.z = j * 0.32;
      }
      if (key === 'store')
        for (let n = 0; n < 5; n++) box(g, 1.25, 0.8, 1, 0x514539, n - 2, 0.58, 2.45).rotation.y = n * 0.84;
      if (key === 'hall')
        for (const side of [-1, 1]) {
          const slab = box(g, 4, 0.13, 4.6, 0x4b4944, side * 2.2, 1.05, 0);
          slab.rotation.z = side * 0.36;
          for (let j = -1; j <= 1; j++)
            box(g, 0.16, 1.9, 0.16, 0x413734, side * 4.3, 0.85, j * 2).rotation.z = side * 0.17;
        }
    }
    mergeStatic(g, []);
    ruinTemplates.set(key, g);
  }
  return ruinTemplates.get(key).clone();
}
let structureStart;
function syncStructures() {
  structureStart ??= world.s.t;
  for (const p of world.s.sites) {
    let r = ruins.get(p.id);
    if (!r && p.hp >= 100) continue;
    if (!r) {
      const mesh = rubbleFor(p);
      scene.add(mesh);
      r = { mesh, last: T, d: world.s.t === structureStart ? 1 - p.hp / 100 : 0, flash: T };
      ruins.set(p.id, r);
    }
    const target = 1 - p.hp / 100;
    const d = (r.d = lerp(r.d, target, 1 - Math.exp(-Math.max(0, T - r.last) * 5)));
    r.last = T;
    const c = smoothstep(0.27, 1, d);
    const pivot = structures.get(p.id) || fieldRigs.get(p.id)?.root;
    if (pivot) {
      pivot.scale.y = 1 - c * 0.94;
      pivot.rotation.z = (p.kind === 'radar' ? 1.12 : 0.085) * c;
      pivot.visible = c < 0.999;
    }
    const m = r.mesh;
    m.visible = d > 0.005;
    const spread = Math.min(1, 0.12 + 1.15 * d);
    m.position.set(p.x, p.kind === 'strip' ? 0.035 : 0.02, p.z);
    m.scale.set(spread, 0.33 + c * 0.86, spread);
    if (p.kind !== 'strip') {
      // A small scorch at the facade precedes structural collapse.
      const edge = (1 - spread) * (p.kind === 'hangar' || p.kind === 'store' ? 3.7 : 2.4);
      m.position.z += edge;
    }
    if (!target && d < 0.001) {
      if (pivot) {
        pivot.scale.y = 1;
        pivot.rotation.z = 0;
      }
      m.removeFromParent();
      ruins.delete(p.id);
    }
  }
}
const burningSites = [];
function damageParticles(dt) {
  if (!dt || CFG.zoom <= sceneLimit() || !ruins.size) return;
  const reach = Math.max(260, camera.right * 2);
  burningSites.length = 0;
  for (const p of world.s.sites) {
    if (ruins.has(p.id) && Math.abs(p.x - CAM_TGT.x) <= reach && Math.abs(p.z - CAM_TGT.z) <= reach)
      burningSites.push(p);
  }
  // Share the pools with impacts, wrecks and contrails, even across a whole burning airfield.
  if (!burningSites.length) return;
  const smokeRate = 260 / burningSites.length;
  const flameRate = 145 / burningSites.length;
  for (const p of burningSites) {
    const r = ruins.get(p.id);
    const oil = p.kind === 'fuel' || p.type === 'tankFarm',
      strip = p.kind === 'strip',
      d = r.d;
    const power = (oil ? 1.65 : 1) * d;
    const radius = (oil || p.kind === 'hangar' ? 2.5 : 1.2) * d;
    const life = 3 + power * 1.8;
    const smoke = Math.random() < dt * Math.min(0.5 + power * 7, smokeRate / life);
    const flame = d > 0.32 && !strip && Math.random() < dt * Math.min(22 * power, flameRate / 0.62);
    const blast = p.kind === 'store' && d > 0.53 && T > r.flash;
    if (!(smoke || flame || blast)) continue;
    const at = new V3(
      p.x + (strip ? -17 * r.mesh.scale.x : rand(-radius, radius)),
      strip ? 0.22 : 1.05 + (1 - d) * 2.1,
      p.z + (strip ? 0 : rand(-0.5, 1.2)),
    );
    if (smoke)
      FX.smoke.spawn(at, {
        life,
        s0: 0.35 + power * 0.7,
        s1: 2 + power * 4,
        a0: Math.min(0.83, 0.19 + d),
        color: d > 0.48 ? 0x302d2b : 0x676265,
        v: new V3(-0.7 + WIND.x * 0.3, rand(1.5, 2.2) + power, 0.16 + WIND.z * 0.3),
      });
    if (flame) {
      // FlameFX multiplies width by h. Scale just the width with the fuel load.
      const width = rand(1.2, 2.15) * power;
      FX.fire.spawn(at, {
        w: width,
        w1: width * 0.58,
        h: rand(1.4, 2.2),
        life: rand(0.48, 0.76),
        a0: 0.9,
        v: new V3(WIND.x * 0.12, rand(0.75, 1.85), WIND.z * 0.12),
      });
    }
    if (blast) {
      explosion(at, 1.15);
      r.flash = T + 4 + Math.random() * 5;
    }
  }
}
