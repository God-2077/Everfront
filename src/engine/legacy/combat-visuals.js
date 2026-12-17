'use strict';
/* ===== Explosion visuals =====
   Adapted from Forward Air Base's combat effects. Everfront's simulation owns all
   damage; this module only replays the flash, fire and smoke of an impact. */
const _bf = new V3(), _bv = new V3();
function explosion(p, s) {
  FX.flash.spawn(p, { s0: 3.5 * s, s1: 6 * s, life: 0.22, a0: 1 });
  for (let i = 0; i < 5; i++) {
    const q = p.clone().add(new V3(rand(-1, 1), rand(-0.6, 0.8), rand(-1, 1)).multiplyScalar(s));
    FX.flash.spawn(q, {
      s0: 1.4 * s,
      s1: 3.2 * s,
      life: rand(0.35, 0.6),
      a0: 1,
      color: 0xff8a30,
      v: _bv.set(rand(-1, 1), rand(1.5, 3.5), rand(-1, 1)).multiplyScalar(s),
      drag: 1.5,
    });
    if (i < 3)
      FX.fire.spawn(_bf.set(q.x, Math.max(q.y - 0.4 * s, groundH(q.x, q.z)), q.z), {
        w: rand(1.1, 1.6) * s,
        w1: rand(1.6, 2.2) * s,
        h: rand(1.5, 2.1),
        life: rand(0.5, 0.8),
        a0: 0.95,
        v: _bv.set(WIND.x * 0.2, rand(1, 2) * s, WIND.z * 0.2),
      });
    FX.smoke.spawn(q.clone(), {
      s0: 1.4 * s,
      s1: 5 * s,
      life: rand(2.5, 4),
      a0: 0.75,
      color: 0x222222,
      v: new V3(rand(-1, 1) + WIND.x * 0.5, rand(0.3, 1), rand(-1, 1) + WIND.z * 0.5),
      drag: 0.5,
    });
  }
  FX.lights.flash(p, 6, 0.35);
}
