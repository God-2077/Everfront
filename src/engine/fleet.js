// Three separate rigid layers for the miniature, with local +X forward.
// Static details in each layer are combined once and reused by the actor pool.
const fieldRigs = new Map(),
  fieldDishes = new Map();
// Instances share the merged geometry. Only the transforms are per unit.
const fleetTemplates = new Map();
function buildRegionalRig(role, enemy = false) {
  const key = (enemy ? 'red-' : '') + role;
  if (!fleetTemplates.has(key)) fleetTemplates.set(key, buildFleetTemplate(role, enemy));
  const root = fleetTemplates.get(key).clone();
  const deck = root.getObjectByName('swivel'),
    arm = deck.getObjectByName('elevation');
  const tracked = role === 'flak' || role === 'guard',
    fixed = role === 'battery';
  return {
    root,
    deck,
    arm,
    pose(u) {
      deck.rotation.y = -((u.mount ?? u.h ?? 0) - (u.h || 0));
      arm.rotation.z = u.tilt ?? (tracked ? 0.085 : 0.47);
      if (!tracked && !fixed) arm.rotation.z = Math.max(0, arm.rotation.z);
      arm.position.x = tracked ? -0.085 * Math.max(0, 1 - (world.s.t - (u.flashAt ?? -2)) * 8) : 0;
      deck.visible = u.hp > 0;
    },
  };
}
function buildFleetTemplate(role, enemy) {
  const root = new THREE.Group(),
    deck = new THREE.Group(),
    arm = new THREE.Group();
  const fixed = role === 'battery',
    twin = role === 'flak',
    tracked = twin || role === 'guard';
  const paint = enemy ? 0x994d42 : fixed ? 0x627984 : twin ? 0x58786e : tracked ? 0x727246 : 0x647d8e;
  const trim = enemy ? 0xedb9a3 : twin ? 0xffce53 : 0xd8e1d0;
  const edge = 0x303d40,
    rubber = 0x1f282a,
    steel = 0x789094,
    glass = 0x203e4e;
  root.add(deck);
  deck.position.set(fixed ? 0 : -0.2, fixed ? 0.87 : 0.86, 0);
  deck.add(arm);
  arm.position.y = 0.46;
  if (fixed) {
    cyl(root, 2.34, 2.56, 0.18, 12, 0x888c81, 0, 0.1, 0);
    cyl(root, 1.58, 1.85, 0.46, 12, paint, 0, 0.42, 0);
    for (let i = 0; i < 12; i++) {
      let a = (i * Math.PI) / 6;
      box(
        root,
        0.32,
        0.045,
        0.4,
        i % 2 ? trim : edge,
        2.05 * Math.cos(a),
        0.2,
        2.05 * Math.sin(a),
      ).rotation.y = -a;
    }
    cyl(root, 1.3, 1.46, 0.2, 12, edge, 0, 0.72, 0);
  } else {
    box(root, 3.04, 0.28, 1.18, edge, 0, 0.36, 0);
    taper(root, 3.25, 0.45, 1.46, paint, 0, 0.61, 0, 0.9, 0.88);
    for (const side of [-1, 1]) {
      const z = side * 0.66;
      if (tracked) {
        box(root, 2.7, 0.46, 0.34, rubber, 0, 0.3, z);
        for (const sign of [-1, 1])
          box(root, 0.43, 0.39, 0.34, rubber, sign * 1.37, 0.34, z).rotation.z = sign * 0.48;
        for (let j = -8; j <= 8; j++) box(root, 0.087, 0.05, 0.36, edge, j * 0.168, 0.058, z);
      }
      for (const x of tracked ? [-1.28, -0.86, -0.43, 0, 0.43, 0.86, 1.28] : [-1.26, -0.53, 0.52, 1.27]) {
        const r = tracked ? 0.214 : 0.336;
        cyl(root, r, r, 0.31, 10, rubber, x, r, z + side * 0.043).rotation.x = Math.PI / 2;
        cyl(root, r * 0.71, r * 0.71, 0.046, 10, paint, x, r, z + side * 0.206).rotation.x = Math.PI / 2;
        cyl(root, 0.069, 0.069, 0.054, 8, steel, x, r, z + side * 0.227).rotation.x = Math.PI / 2;
      }
      box(root, 3.24, 0.085, 0.35, paint, 0, 0.62, z);
      for (let j = 0; j < 5; j++)
        box(root, 0.36, 0.19, 0.085, j === 3 ? trim : paint, 0.68 - 0.406 * j, 0.65, z + side * 0.16);
      box(root, 0.1, 0.14, 0.22, 0xffe7a5, 1.58, 0.676, side * 0.51);
      box(root, 0.075, 0.135, 0.19, 0xce5037, -1.59, 0.64, side * 0.46);
    }
    if (!tracked) {
      taper(root, 0.9, 0.62, 1.37, paint, 1.07, 1.06, 0, 0.82, 0.94);
      box(root, 0.09, 0.32, 1.21, glass, 1.49, 1.118, 0).rotation.z = 0.18;
      for (const s of [-1, 1]) {
        box(root, 0.51, 0.29, 0.061, glass, 1.116, 1.11, 0.66 * s);
        box(root, 0.1, 0.175, 0.07, edge, 1.42, 1.12, 0.817 * s);
      }
      box(root, 0.94, 0.08, 1.39, paint, 1.05, 1.39, 0);
      deck.position.x = -0.59;
      arm.position.y = 0.77;
    } else {
      for (let j = -3; j <= 3; j++) box(root, 0.43, 0.027, 0.06, edge, -1.17, 0.852, j * 0.111);
      box(root, 0.46, 0.085, 0.67, edge, 1.15, 0.867, 0);
      box(root, 0.07, 0.086, 0.48, 0x92b6bd, 1.355, 0.871, 0);
    }
  }
  cyl(deck, 0.6, 0.686, 0.106, 12, edge, 0, 0.045, 0);
  taper(deck, 1.48, 0.46, 1.21, paint, 0, 0.318, 0, 0.78, 0.78);
  for (const s of [-1, 1]) {
    box(deck, 0.65, 0.27, 0.21, paint, -0.27, 0.4, s * 0.586);
    box(deck, 0.085, 0.28, 0.216, trim, -0.21, 0.4, s * 0.586);
    box(deck, 0.08, 0.19, 0.18, edge, 0.524, 0.61, 0.32 * s);
    box(deck, 0.024, 0.09, 0.126, 0x78bdd5, 0.572, 0.614, 0.32 * s);
  }
  if (tracked) {
    cyl(deck, 0.222, 0.25, 0.105, 10, edge, -0.22, 0.58, -0.19);
    cyl(deck, 0.2, 0.2, 0.035, 10, paint, -0.22, 0.654, -0.19);
    cyl(deck, 0.014, 0.028, 0.85, 6, edge, -0.55, 0.86, 0.37);
    if (twin) {
      box(deck, 0.155, 0.52, 0.12, edge, -0.59, 0.78, 0);
      box(deck, 0.16, 0.31, 0.93, paint, -0.592, 1.06, 0).rotation.z = 0.22;
      for (let j = -3; j <= 3; j++)
        box(deck, 0.04, 0.22, 0.047, steel, -0.498, 1.075, j * 0.118).rotation.z = 0.22;
    }
    for (const z of twin ? [-0.58, 0.58] : [0]) {
      box(arm, 0.67, 0.32, 0.29, edge, 0.42, 0, z);
      box(arm, 0.5, 0.34, 0.308, paint, 0.4, 0, z);
      const r = twin ? 0.065 : 0.09,
        len = twin ? 1.69 : 2.16;
      cyl(arm, r, r * 1.15, len, 10, edge, 0.67 + len * 0.5, 0, z).rotation.z = -Math.PI / 2;
      for (const x of [0.87, 1.04, len + 0.49])
        cyl(arm, r * 1.42, r * 1.42, 0.116, 10, steel, x, 0, z).rotation.z = -Math.PI / 2;
      cyl(arm, r * 1.52, r * 1.42, 0.22, 10, edge, len + 0.696, 0, z).rotation.z = -Math.PI / 2;
      cyl(arm, r, r, 0.013, 10, 0x0f181c, len + 0.81, 0, z).rotation.z = -Math.PI / 2;
    }
  } else {
    if (!fixed) box(deck, 0.53, 0.48, 0.62, paint, 0, 0.58, 0);
    for (const z of [-0.57, 0.57]) {
      box(arm, 1.83, 0.76, 0.81, paint, 0, 0, z);
      for (const x of [-0.74, 0.71]) box(arm, 0.074, 0.81, 0.84, trim, x, 0, z);
      for (const dy of [-0.18, 0.18])
        for (const dz of [-0.184, 0.184]) {
          cyl(arm, 0.16, 0.16, 0.11, 10, edge, 0.929, dy, z + dz).rotation.z = -Math.PI / 2;
          cyl(arm, 0.119, 0.119, 0.014, 10, 0x121b1c, 0.99, dy, z + dz).rotation.z = -Math.PI / 2;
        }
    }
  }
  if (fixed) deck.scale.setScalar(1.46);
  deck.name = 'swivel';
  arm.name = 'elevation';
  mergeStatic(root, [deck, arm]);
  return root;
}
function animateFieldLights(dt) {
  for (const b of world.s.sites) {
    if (b.kind === 'battery') fieldRigs.get(b.id)?.pose(b);
    if (b.kind === 'radar') {
      const dish = fieldDishes.get(b.id);
      if (dish) dish.rotation.y = (dish.rotation.y + dt * (b.hp === 100 ? 1.4 : b.hp > 0 ? 0.37 : 0)) % TAU;
    }
  }
  const flyers = world.s.units.filter((u) => u.enemy && !u.dead && u.kind === 'air' && u.mode === 'flight');
  for (const sl of BASE.skyLights) {
    const h = sl.holder.position;
    const nearby = (u) => Math.hypot(u.x - h.x, u.z - h.z, u.y - h.y);
    let actor = flyers.find((u) => u.id === sl.regionalTarget && nearby(u) < 95);
    if (!actor) {
      let best = 88;
      for (const u of flyers) {
        const d = nearby(u);
        if (d < best) {
          actor = u;
          best = d;
        }
      }
    }
    sl.regionalTarget = actor?.id;
    const s = sl.sky;
    sl.sweep ??= s.ph;
    const p = (sl.aim ??= new V3());
    if (actor) {
      p.set(actor.x, actor.y, actor.z);
      sl.sweep = Math.atan2(actor.z - h.z, actor.x - h.x);
    } else {
      sl.sweep += dt * s.speed;
      p.set(
        h.x + Math.cos(sl.sweep) * 40,
        h.y + 40 * Math.tan(s.elev + 0.2 * Math.sin(T * 0.13 + s.ph)),
        h.z + Math.sin(sl.sweep) * 40,
      );
    }
    const q = sl.holder.quaternion;
    const before = (sl.before ??= new THREE.Quaternion()).copy(q);
    sl.holder.lookAt(p);
    q.rotateTowards(before, Math.max(0, before.angleTo(q) - dt * (actor ? 2.2 : 0.6)));
  }
}
