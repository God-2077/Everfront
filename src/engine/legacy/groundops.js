'use strict';
/* ===== Ground support vehicle models (fuel, munitions, maintenance) =====
   Adapted from Forward Air Base's ground operations models. Only the builders and
   crane used by the Everfront actor pool are kept; the traffic scenes and vehicle
   simulations live in src/sim. Axes: +X forward, wheels on y = 0. */
function wheels(g, xs, z, r) { for (const x of xs) for (const s of [-1, 1]) { const w = cyl(g, r, r, 0.12, 8, 0x1e1e1e, x, r, s * z); w.rotation.x = Math.PI / 2; cyl(g, r * 0.45, r * 0.45, 0.13, 6, 0x9a9e9a, x, r, s * z).rotation.x = Math.PI / 2; } }
/* cab glass: a windscreen on the cab's front face (x = fx) and a side window each side; w = cab width, len = side window */
function cabGlass(g, fx, y, w, len, h) {
  const G = CANOPY(); box(g, 0.02, h, w * 0.84, G, fx + 0.006, y, 0);
  for (const s of [-1, 1]) box(g, len, h * 0.9, 0.02, G, fx - len / 2 - 0.05, y, s * (w / 2 + 0.006));
}
/* headlights (white, front) and tail lights (red, back) at night; an amber beacon (on a small housing) flashing day and night */
function vehLights(g, fx, bx, y, z, beacon) {
  navLights(g, [[fx, y, -z, 0xfff2d0], [fx, y, z, 0xfff2d0], [bx, y, -z, 0xff2010], [bx, y, z, 0xff2010]], null, 0.5);
  for (const s of [-1, 1]) box(g, 0.02, 0.05, 0.07, 0xe8e4d0, fx - 0.005, y, s * z);
  if (!beacon) return;
  box(g, 0.07, 0.05, 0.07, 0xc87818, beacon[0], beacon[1] - 0.025, beacon[2]);
  navLights(g, [[beacon[0], beacon[1] + 0.02, beacon[2], 0xffa020]], { period: 0.8, duty: 0.22 }, 0.85).material.userData.day = true;
}
const OD_GREEN = 0x56603e;   // the base's vehicles in olive drab (tugs, munitions loaders, the HX trucks)
/* a MAN HX 10x10 style truck (the runway repair and the maintenance trucks): cab-over cab, five axles, a flatbed and a
   loader crane behind the cab (crane → boom → arm / hook → cable / block → its load, `carry(block)`); returns the dynamic
   nodes for mergeStatic (Crane drives them) */
function hxTruck(g, carry) {
  const G = OD_GREEN, D = 0x2a2d2a;
  box(g, 2.5, 0.12, 0.62, D, -0.05, 0.3, 0);                                                   // chassis
  box(g, 0.55, 0.5, 0.9, G, 1.0, 0.64, 0); box(g, 0.57, 0.04, 0.92, 0x4a5236, 1.0, 0.91, 0);     // cab
  cabGlass(g, 1.275, 0.74, 0.88, 0.26, 0.2); box(g, 0.02, 0.16, 0.6, 0x23261f, 1.28, 0.47, 0); bumper(g, 1.3, 0.24, 0.9);   // glass, grille
  for (const s of [-1, 1]) { box(g, 0.02, 0.1, 0.06, D, 1.1, 0.76, s * 0.5); box(g, 0.4, 0.04, 0.16, G, 1.05, 0.32, s * 0.38); }   // mirrors, steps
  cyl(g, 0.03, 0.03, 0.5, 6, D, 0.66, 0.78, 0.38);                                             // exhaust stack
  box(g, 1.75, 0.06, 0.9, G, -0.38, 0.45, 0); for (const s of [-1, 1]) box(g, 1.75, 0.1, 0.03, 0x4a5236, -0.38, 0.52, s * 0.44); box(g, 0.03, 0.12, 0.9, 0x4a5236, -1.25, 0.53, 0);   // flatbed and its boards
  const crane = new THREE.Group(); crane.name = 'crane'; crane.position.set(CRANE_X, 0.48, 0); g.add(crane);
  cyl(crane, 0.13, 0.15, 0.1, 8, G, 0, 0.05, 0); box(crane, 0.14, 0.42, 0.14, G, 0, 0.3, 0);   // slewing ring, column
  const boom = new THREE.Group(); boom.name = 'boom'; boom.position.y = 0.48; crane.add(boom);
  const arm = box(boom, 1, 0.08, 0.08, 0xc8a020, 0.5, 0, 0); arm.name = 'arm';                // (unit length, scaled to the reach)
  const hook = new THREE.Group(); hook.name = 'hook'; hook.position.x = 1; boom.add(hook);
  const cable = box(hook, 0.012, 1, 0.012, D, 0, -0.5, 0); cable.name = 'cable';
  const blk = new THREE.Group(); blk.name = 'block'; hook.add(blk); box(blk, 0.06, 0.06, 0.06, 0xc8a020, 0, 0, 0);
  const c = carry(blk); c.name = 'carry'; c.visible = false;
  wheels(g, [1.05, 0.72, -0.4, -0.73, -1.06], 0.38, 0.16);
  vehLights(g, 1.29, -1.27, 0.34, 0.36, [1.0, 0.96, 0]);
  return [crane, boom, arm, hook, cable, blk, c];
}
const CRANE_X = 0.55, CRANE_H = 0.96;   // the crane's slewing axis on the truck (x), the boom's pivot height
/* the HX trucks' crane: slews, reaches out and lowers its hook toward a point in the truck's frame at limited, eased
   rates; `run` works through a list of steps ({ at: () => [lx, lz], h: hook height, act, hold }), each one only once the
   crane has got there — so a load is never let go before the boom is over its spot */
class Crane {
  constructor(m) { const g = n => m.getObjectByName(n); Object.assign(this, { g: g('crane'), boom: g('boom'), arm: g('arm'), hook: g('hook'), cable: g('cable'), blk: g('block'), carry: g('carry') }); this.stow(); }
  to(dt, lx, lz, hy) {                                          // (no point: stowed along the bed)
    const st = lx == null, k = dt || 1e3;
    const yaw = st ? Math.PI : Math.atan2(-lz, lx - CRANE_X), reach = st ? 1.2 : clamp(Math.hypot(lx - CRANE_X, lz), 0.6, 4.2), p = st ? 0.05 : 0.4;
    this.yaw = approachAngle(this.yaw, yaw, 1.5 * k); this.reach += clamp(reach - this.reach, -1.6 * k, 1.6 * k); this.p += clamp(p - this.p, -0.4 * k, 0.4 * k);
    const Lb = this.reach / Math.cos(this.p), tip = CRANE_H + Lb * Math.sin(this.p), h = Math.min(st ? 0.75 : hy, tip - 0.08);
    this.hy += clamp(h - this.hy, -1.2 * k, 1.2 * k);
    this.there = Math.abs(angleWrap(yaw - this.yaw)) < 0.04 && Math.abs(reach - this.reach) < 0.05 && Math.abs(p - this.p) < 0.02 && Math.abs(h - this.hy) < 0.03;
    const cl = Math.max(0.05, tip - this.hy);
    this.g.rotation.y = this.yaw; this.boom.rotation.z = this.p; this.arm.scale.x = Lb; this.arm.position.x = Lb / 2;
    this.hook.position.x = Lb; this.hook.rotation.z = -this.p; this.cable.scale.y = cl; this.cable.position.y = -cl / 2; this.blk.position.y = -cl;
  }
  stow() { this.yaw = Math.PI; this.reach = 1.2; this.p = 0.05; this.hy = 0.75; this.carry.visible = false; this.steps = []; this.to(0); }
  /* one step at a time; true once the list is done */
  run(dt) {
    const s = this.steps[0]; if (!s) return true;
    const [lx, lz] = s.at ? s.at() : [];
    this.to(dt, lx, lz, s.h);
    if (!this.there) return false;
    if ((s.hold = (s.hold || 0) - dt) > 0) return false;
    if (s.act) s.act();
    this.steps.shift(); this.there = false; return !this.steps.length;   // (`there` is the next step's once it has moved)
  }
  /* a lift: over src, the hook down to it (pick), up, over dst, down to it (drop); src / dst: () => [lx, lz, low hook height] */
  lift(src, dst, pick, drop, hold) {
    const at = f => () => f().slice(0, 2), lo = f => f()[2];
    this.steps.push({ at: at(src), h: 1.1 }, { at: at(src), h: lo(src), act: pick }, { at: at(src), h: 1.1 },
      { at: at(dst), h: 1.1 }, { at: at(dst), h: lo(dst), act: drop, hold }, { at: at(dst), h: 1.1 });
  }
}
const bumper = (g, x, y, w) => box(g, 0.05, 0.07, w, 0x2a2d2a, x, y, 0);
/* the munitions loader's loads: one kind shown per job, its items (separate nodes) vanish one by one as they go onto the
   aircraft (ServiceScene); a kind per aircraft type, a mix among them (LOADS) */
const LOAD_BUILD = {
  bombs: t => [-0.14, 0.14].map(z => { const i = new THREE.Group(); i.position.set(0, 0.1, z); t.add(i);
    cyl(i, 0.075, 0.075, 0.5, 8, 0x4a5236, 0, 0, 0).rotation.z = Math.PI / 2; const n = cyl(i, 0.001, 0.075, 0.14, 8, 0x4a5236, 0.32, 0, 0); n.rotation.z = -Math.PI / 2;
    box(i, 0.08, 0.16, 0.012, 0x3a4028, -0.28, 0, 0); box(i, 0.08, 0.012, 0.16, 0x3a4028, -0.28, 0, 0); return i; }),
  missiles: t => [-0.12, 0.12].map(z => { const i = new THREE.Group(); i.position.set(0, 0.07, z); t.add(i);
    cyl(i, 0.035, 0.035, 0.62, 8, 0xd8d8d0, 0, 0, 0).rotation.z = Math.PI / 2; const n = cyl(i, 0.001, 0.035, 0.1, 8, 0xd8d8d0, 0.36, 0, 0); n.rotation.z = -Math.PI / 2;
    for (const x of [-0.26, 0.1]) { box(i, 0.07, 0.12, 0.008, 0x9a9a92, x, 0, 0); box(i, 0.07, 0.008, 0.12, 0x9a9a92, x, 0, 0); } return i; }),
  gun: t => { const d = new THREE.Group(); d.position.set(0.12, 0.17, 0); t.add(d); cyl(d, 0.15, 0.15, 0.42, 10, 0x3f4a34, 0, 0, 0).rotation.x = Math.PI / 2; cyl(d, 0.05, 0.05, 0.44, 6, 0x8a8a84, 0, 0, 0).rotation.x = Math.PI / 2;
    const c = new THREE.Group(); c.position.set(-0.27, 0.07, 0); t.add(c); for (const z of [-0.12, 0.12]) box(c, 0.22, 0.13, 0.18, 0x55603e, 0, 0, z); box(c, 0.22, 0.13, 0.18, 0x55603e, 0, 0.13, 0); return [d, c]; },
  rockets: t => { const r = new THREE.Group(); r.position.set(-0.18, 0.08, 0); t.add(r); box(r, 0.5, 0.03, 0.22, 0x3a3e40, 0, -0.03, 0);
    for (const y of [0.02, 0.08]) for (const z of [-0.06, 0.06]) cyl(r, 0.025, 0.025, 0.46, 6, 0x6a7058, 0, y, z).rotation.z = Math.PI / 2;
    const p = new THREE.Group(); p.position.set(0.24, 0.1, 0); t.add(p); cyl(p, 0.09, 0.09, 0.36, 10, 0x55603e, 0, 0, 0).rotation.z = Math.PI / 2; cyl(p, 0.07, 0.07, 0.01, 10, 0x1a1a1a, 0.18, 0, 0).rotation.z = Math.PI / 2; return [r, p]; },
  crates: t => [[-0.25, 0], [0.02, 0], [0.29, 0]].map(([x, z]) => { const i = new THREE.Group(); i.position.set(x, 0.08, z); t.add(i);
    box(i, 0.24, 0.14, 0.4, 0x55603e, 0, 0, 0); box(i, 0.245, 0.03, 0.405, 0x3a4028, 0, 0.03, 0); return i; })
};
const VEH_BUILD = {
  fueler() {           // fuel truck: cab, a tank on the back, a hose (unit length, scaled out to the aircraft)
    const g = new THREE.Group();
    box(g, 1.75, 0.12, 0.6, 0x2a2d2a, 0, 0.2, 0); box(g, 0.5, 0.45, 0.62, 0x5a6448, 0.62, 0.45, 0); box(g, 0.52, 0.03, 0.64, 0x4a5236, 0.62, 0.685, 0);
    cabGlass(g, 0.87, 0.55, 0.62, 0.24, 0.17); bumper(g, 0.9, 0.24, 0.62);
    const t = cyl(g, 0.3, 0.3, 1.15, 10, 0x6b7458, -0.25, 0.56, 0); t.rotation.z = Math.PI / 2;
    for (const x of [-0.7, 0.2]) { const b = cyl(g, 0.31, 0.31, 0.04, 10, 0x4a5236, x, 0.56, 0); b.rotation.z = Math.PI / 2; }   // tank bands
    cyl(g, 0.025, 0.025, 0.42, 6, 0x2a2d2a, 0.34, 0.62, 0.26);                           // exhaust stack
    const reel = cyl(g, 0.1, 0.1, 0.16, 8, 0x2a2d2a, -0.82, 0.33, 0); reel.rotation.x = Math.PI / 2;   // hose reel
    const hose = new THREE.Group(); hose.name = 'hose'; hose.position.set(-0.85, 0.3, 0.2); hose.visible = false; g.add(hose);
    box(hose, 1, 0.05, 0.05, 0x1a1a1a, 0.5, 0, 0);
    wheels(g, [-0.55, 0.6], 0.32, 0.13);
    vehLights(g, 0.88, -0.88, 0.3, 0.24, [0.62, 0.72, 0]);
    mergeStatic(g, [hose]); return g;
  },
  ammo() {             // munitions loader (MJ-1 style): low olive tractor with a roll cage, a lift table with the load
    const g = new THREE.Group(), Y = OD_GREEN, S = 0x9a9e9a;
    box(g, 0.45, 0.3, 0.55, Y, 0.55, 0.3, 0); box(g, 0.18, 0.06, 0.4, 0x3a3e40, 0.42, 0.48, 0); box(g, 0.05, 0.2, 0.4, 0x3a3e40, 0.34, 0.58, 0);
    for (const x of [0.34, 0.74]) for (const s of [-1, 1]) box(g, 0.025, 0.42, 0.025, S, x, 0.66, s * 0.25); box(g, 0.42, 0.025, 0.52, S, 0.54, 0.87, 0);   // roll cage
    bumper(g, 0.79, 0.22, 0.56);
    for (const s of [-1, 1]) box(g, 0.95, 0.06, 0.06, 0x5a5e60, -0.25, 0.22, s * 0.2);    // the lift's frame
    const table = new THREE.Group(); table.name = 'table'; table.position.set(-0.25, 0.3, 0); g.add(table);
    box(table, 0.9, 0.05, 0.55, 0x5a5e60, 0, 0, 0); for (const s of [-1, 1]) box(table, 0.9, 0.05, 0.03, 0x4a5236, 0, 0.03, s * 0.28);
    const items = [];
    for (const [k, f] of Object.entries(LOAD_BUILD)) { const kg = new THREE.Group(); kg.name = 'load:' + k; kg.position.y = 0.025; table.add(kg); items.push(kg, ...[].concat(f(kg))); }
    wheels(g, [-0.45, 0.5], 0.3, 0.1);
    vehLights(g, 0.78, -0.72, 0.3, 0.22, [0.54, 0.91, 0]);
    mergeStatic(g, [table, ...items]); return g;
  },
  maint() {            // aircraft maintenance truck: the same HX with a workshop box on the back and a spare engine on a cradle
    const g = new THREE.Group(), E = 0x8a8f8a;
    const engine = (p, x, y) => { const e = cyl(p, 0.17, 0.17, 0.62, 10, E, x, y, 0); e.rotation.z = Math.PI / 2; const f = cyl(p, 0.12, 0.17, 0.12, 10, 0x3a3e40, x + 0.36, y, 0); f.rotation.z = Math.PI / 2; return e; };
    const dyn = hxTruck(g, blk => { const c = new THREE.Group(); c.position.y = -0.22; blk.add(c); engine(c, 0, 0); for (const s of [-1, 1]) box(c, 0.02, 0.2, 0.02, 0x2a2d2a, 0, 0.12, s * 0.12); return c; });
    box(g, 1.05, 0.62, 0.9, OD_GREEN, -0.75, 0.79, 0); box(g, 1.07, 0.03, 0.92, 0x4a5236, -0.75, 1.11, 0);   // workshop box
    for (const s of [-1, 1]) { box(g, 0.42, 0.44, 0.012, 0x4a5236, -0.7, 0.76, s * 0.455); box(g, 0.08, 0.04, 0.015, 0x9a9e9a, -0.55, 0.8, s * 0.46); }   // side doors, handles
    box(g, 0.5, 0.08, 0.6, 0x3a3e40, -0.02, 0.52, 0);                                           // the engine cradle
    const bed = new THREE.Group(); bed.name = 'spare'; bed.position.set(-0.02, 0.73, 0); g.add(bed); engine(bed, 0, 0); dyn.push(bed);
    mergeStatic(g, dyn); return g;
  },
};
