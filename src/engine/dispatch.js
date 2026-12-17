// View models have no authority over the simulation. Pool by appearance instead
// of unit id so a long series of waves can't accumulate inactive meshes.
const actors = new Map(),
  modelPool = new Map();
function buildActor(u, key) {
  let mesh, model, crane, rig;
  if (key === 'wreck') {
    mesh = new THREE.Group();
    taper(mesh, 2.15, 0.54, 1.25, 0x353433, 0, 0.27, 0, 0.74, 0.88);
    box(mesh, 1, 0.38, 0.88, 0x59443c, -0.15, 0.63, 0).rotation.z = -0.23;
    for (const z of [-0.68, 0.68]) box(mesh, 2.36, 0.28, 0.17, 0x252322, 0, 0.2, z);
    mergeStatic(mesh, []);
  } else if (u.role === 'bomber') {
    mesh = buildTu22();
    mesh.scale.setScalar(1.3);
  } else if (u.kind === 'air') {
    const cls = AIRCRAFT_TYPES[u.role];
    model = cls.buildModel();
    mesh = model.group;
    mesh.scale.setScalar(cls.spec.scale);
    model.setFold(0);
  } else if (u.role === 'fueler' || u.role === 'ammo') {
    mesh = VEH_BUILD[u.role]();
    mesh.scale.setScalar(1.55);
    const table = mesh.getObjectByName('table');
    if (table)
      table.children.filter((c) => c.name.startsWith('load:')).forEach((c, i) => (c.visible = i === 0));
  } else if (u.role === 'engineer' || u.role === 'maint') {
    mesh = VEH_BUILD.maint();
    crane = new Crane(mesh);
  } else {
    if (['shield', 'guard', 'flak'].includes(u.role)) {
      rig = buildRegionalRig(u.role, u.enemy);
      mesh = rig.root;
    } else {
      mesh = new THREE.Group();
      const color = u.enemy ? 0x985448 : 0x627456;
      box(mesh, 2.9, 0.28, 1.14, 0x38403c, 0, 0.35, 0);
      box(mesh, 0.88, 0.84, 1.13, color, 1, 0.87, 0);
      box(mesh, 0.7, 0.39, 1.16, 0x364d58, 1.07, 0.98, 0);
      box(mesh, 0.07, 0.37, 1.04, 0x526c77, 1.44, 0.99, 0);
      box(mesh, 1.96, 0.93, 1.18, 0x8f8a70, -0.52, 0.93, 0);
      for (const x of [-1.35, -0.8, -0.25, 0.3]) box(mesh, 0.065, 0.97, 1.21, color, x, 0.93, 0);
      for (const k of [-1, 1]) {
        box(mesh, 0.08, 0.12, 0.26, 0xf5de96, 1.46, 0.62, k * 0.41);
        for (const x of [-1.1, -0.44, 1.04])
          cyl(mesh, 0.28, 0.28, 0.2, 8, 0x242929, x, 0.28, k * 0.56).rotation.x = Math.PI / 2;
      }
      mergeStatic(mesh, []);
    }
  }
  const nav = [];
  mesh.traverse((n) => {
    if (n.userData.nav) nav.push(n);
  });
  return {
    key,
    mesh,
    model,
    nav,
    crane,
    hose: mesh.getObjectByName('hose'),
    table: mesh.getObjectByName('table'),
    rig,
    fwd: new V3(),
    spec: AIRCRAFT_TYPES[u.role]?.spec,
    rotorAng: 0,
    rotor: 0,
    engineOn: false,
  };
}
// At map scale draw distant columns in two shared batches. The focus
// actor and close-ups always retain the full rig and working attachments.
const distantActors = new Map(),
  batchPose = new THREE.Object3D(),
  batchTint = new THREE.Color();
function distantActor(u) {
  let batch = distantActors.get(u.kind);
  const air = u.kind === 'air';
  if (!batch) {
    const body = new THREE.BoxGeometry(1, 1, 1);
    const data = [];
    for (const [w, h, d, x, y] of air
      ? [
          [3.7, 0.42, 0.54, 0, 0],
          [1.1, 0.13, 3.1, -0.24, 0.1],
          [0.54, 0.5, 0.16, -1.46, 0.38],
        ]
      : [
          [3.05, 0.65, 1.42, 0, 0.51],
          [1.12, 0.62, 1.23, 0.65, 1.1],
        ]) {
      const geo = body.clone().scale(w, h, d).translate(x, y, 0).toNonIndexed();
      data.push(...geo.attributes.position.array);
      geo.dispose();
    }
    body.dispose();
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(data, 3));
    geometry.computeVertexNormals();
    batch = new THREE.InstancedMesh(geometry, new THREE.MeshLambertMaterial(), 1250);
    batch.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    batch.frustumCulled = false;
    batch.count = 0;
    scene.add(batch);
    distantActors.set(u.kind, batch);
  }
  if (batch.count >= 1250) return;
  batchPose.position.set(u.x, u.y + 0.08, u.z);
  batchPose.rotation.set(u.bank || 0, -u.h, u.pitch || 0, 'YZX');
  batchPose.updateMatrix();
  batch.setMatrixAt(batch.count, batchPose.matrix);
  batch.setColorAt(
    batch.count++,
    batchTint.setHex(u.dead ? 0x443c35 : u.enemy ? 0xad6962 : air ? 0x8799ab : 0x667962),
  );
}
function syncActors(dt) {
  for (const b of distantActors.values()) b.count = 0;
  for (const p of world.s.sites) {
    const list = doorsBySite.get(p.id);
    if (list) for (const q of list) q.g.position.x = lerp(q.x0, q.x1, p.door || 0);
  }
  updateDamageModels();
  const present = new Set();
  AIRCRAFT.length = 0;
  const strategic = CFG.zoom <= sceneLimit();
  const span =
    camera.right +
    camera.top / Math.max(0.075, Math.abs(Math.sin(CFG.camElev * DEG))) +
    (view.nearView ? 400 : 0) +
    32;
  for (const u of world.s.units) {
    if (
      u.mode === 'waiting' ||
      u.mode === 'cargo' ||
      strategic ||
      Math.abs(u.x - CAM_TGT.x) > span ||
      Math.abs(u.z - CAM_TGT.z) > span
    )
      continue;
    if (
      world.s.units.length > 310 &&
      CFG.zoom < 35 &&
      'u' + u.id !== view.focus &&
      !view.chosen.has(u.id) &&
      (CFG.zoom < 9 || Math.abs(u.x - CAM_TGT.x) + Math.abs(u.z - CAM_TGT.z) > 125)
    ) {
      distantActor(u);
      continue;
    }
    const key = u.mode === 'wreck' ? 'wreck' : (u.enemy ? 'red-' : '') + u.role;
    let a = actors.get(u.id);
    if (a && a.key !== key) {
      releaseActor(a);
      actors.delete(u.id);
      a = null;
    }
    if (!a) {
      a = modelPool.get(key)?.pop() || buildActor(u, key);
      scene.add(a.mesh);
      actors.set(u.id, a);
      wakes.tracks.delete(a);
    }
    present.add(u.id);
    const m = a.mesh;
    m.position.set(u.x, Math.max(0.068, u.y), u.z);
    m.rotation.set(u.bank || 0, -u.h, u.pitch || 0, 'YZX');
    if (a.model) {
      a.mesh.scale.setScalar(a.spec.scale * (1 + 0.32 * clamp((50 - CFG.zoom) / 28, 0, 1)));
      a.fwd.set(Math.cos(u.h), 0, Math.sin(u.h));
      a.v = u.v;
      a.gearDown = u.y < 4;
      a.glow = u.mode === 'roll' || u.mode === 'climb' ? 0.95 : u.y > 2 ? 0.36 : 0;
      const on = !u.dead && u.mode !== 'parked';
      a.engineOn = on;
      a.rotor += ((on ? 1 : 0) - a.rotor) * Math.min(1, dt * 0.9);
      if (a.rotor > 0.01) a.rotorAng += dt * 30 * a.rotor;
      a.airborne = mapSim.airborne(u) || u.y > 0.5;
      a.rampT = u.mode === 'loading' || u.mode === 'unloading' ? 1 : 0;
      const rcv = u.receiver ? world.byId.get(u.receiver) : null;
      a.hoseOut = rcv && (rcv.docking || rcv.docked) ? 1 : 0;
      a.model.tick(dt, a);
      for (const l of a.nav) l.visible = u.mode !== 'parked';
      AIRCRAFT.push(a);
    }
    a.rig?.pose(u);
    const working = u.service?.stage === 'work';
    if (a.hose) {
      const peer = working && world.byId.get(u.service.unit);
      a.hose.visible = !!peer;
      if (peer) {
        const vec = m.worldToLocal(new V3(peer.x, 0.67, peer.z)).sub(a.hose.position);
        a.hose.scale.x = vec.length() * clamp((u.service.pct || 0) * 6, 0, 1);
        a.hose.quaternion.setFromUnitVectors(new V3(1, 0, 0), vec.normalize());
      }
    }
    if (a.table) a.table.position.y = 0.3 + (working ? 0.45 * (0.5 + 0.5 * Math.sin(T * 2.3)) : 0);
    if (a.crane) {
      if (working || u.mode === 'repair' || u.blocked)
        a.crane.to(dt, 1.45, 1.2, 0.72 + 0.45 * Math.sin(T * 2));
      else a.crane.to(dt);
    }
  }
  for (const [id, a] of actors) {
    const u = world.byId.get(id);
    if (!u || !a.model || !u.receiver) continue;
    const r = world.byId.get(u.receiver);
    if (!r || !(r.docking || r.docked)) continue;
    const ra = actors.get(r.id);
    if (!ra || !ra.model) continue;
    if (!a.model.boom) continue;
    a.mesh.updateMatrixWorld(true);
    ra.mesh.updateMatrixWorld(true);
    const local = a.mesh.worldToLocal(ra.mesh.localToWorld((ra.model.port || new V3(0, 0.5, 0)).clone()));
    const dir = local.sub(a.model.boom.position);
    const len = dir.length();
    if (len < 1e-4) continue;
    a.model.boom.quaternion.setFromUnitVectors(new V3(-1, 0, 0), dir.multiplyScalar(1 / len));
    a.model.boom.scale.x = clamp(len / (a.model.boomLen || 1.45), 0.25, 2.6);
  }
  for (const b of distantActors.values()) {
    b.visible = b.count > 0;
    if (b.visible) {
      b.instanceMatrix.needsUpdate = true;
      b.instanceColor.needsUpdate = true;
    }
  }
  for (const [id, a] of actors)
    if (!present.has(id)) {
      releaseActor(a);
      actors.delete(id);
    }
}
function releaseActor(a) {
  a.mesh.removeFromParent();
  if (!modelPool.has(a.key)) modelPool.set(a.key, []);
  modelPool.get(a.key).push(a);
}
const roadDebris = new Map();
function updateDamageModels() {
  for (const r of mapSim.sections) {
    const damage = 2 - world.s.health[r.i];
    let debris = roadDebris.get(r.i);
    if (!debris && damage) {
      debris = new THREE.Group();
      cyl(debris, 1.75, 1.85, 0.03, 10, 0x392f29, 0, 0.069, 0);
      for (let i = 0; i < 9; i++)
        box(
          debris,
          0.32,
          0.21,
          0.42,
          0x514e45,
          Math.cos(i * 2.4) * 1.3,
          0.11,
          Math.sin(i * 2.4) * 1.6,
        ).rotation.y = i;
      for (const x of [-2, 2]) {
        for (const z of [-0.55, 0.55]) box(debris, 0.12, 0.7, 0.12, 0x434947, x, 0.35, z);
        for (let n = 0; n < 8; n++)
          box(debris, 0.14, 0.26, 0.23, n % 2 ? 0x292a27 : 0xeeb742, x, 0.65, n * 0.23 - 0.8);
      }
      mergeStatic(debris, []);
      scene.add(debris);
      roadDebris.set(r.i, debris);
    }
    if (debris) {
      debris.visible = !!damage;
      debris.position.copy(r.center);
      debris.scale.setScalar(damage === 2 ? 1 : 0.53);
      const road = mapSim.roads[r.road];
      const j = road.lengths.findIndex((len) => len >= r.mid);
      debris.rotation.y = -Math.atan2(road.pts[j + 1].z - road.pts[j].z, road.pts[j + 1].x - road.pts[j].x);
    }
  }
}
// Only the simulation decides outcomes. These short clips replay each beat
// with the wallpaper's pooled streaks, sprites and flash lights.
const flashes = [];
const bombs = [];
const bombPool = [];
let bombProto, bombCount = 0;
function bombNode() {
  if (!bombProto) {
    const b = new THREE.Group();
    cyl(b, 0.058, 0.058, 0.36, 8, 0x2f332c, 0, 0, 0);
    cyl(b, 0.004, 0.058, 0.14, 8, 0x3a3e35, 0, 0.25, 0);
    cyl(b, 0.062, 0.062, 0.035, 8, 0x232720, 0, -0.15, 0);
    box(b, 0.2, 0.13, 0.018, 0x252a23, 0, -0.215, 0);
    box(b, 0.018, 0.13, 0.2, 0x252a23, 0, -0.215, 0);
    b.traverse((o) => { if (o.isMesh) o.castShadow = false; });
    bombProto = b;
  }
  let node = bombPool.pop();
  if (!node) {
    if (bombCount >= 64) return null;
    node = bombProto.clone(true);
    scene.add(node);
    bombCount++;
  }
  node.visible = false;
  return node;
}
const clipUp = new V3(0, 1, 0);
let comets;
const stamp = new THREE.Object3D();
function drawComet(tip, dir, cool, lit) {
  if (!comets) {
    const shape = new THREE.LatheGeometry(
      [
        [0, -1],
        [0.69, -1],
        [0.75, -0.91],
        [0.73, 0.56],
        [0.5, 0.78],
        [0, 1],
      ].map(([x, y]) => new THREE.Vector2(x, y)),
      12,
    );
    const colors = [];
    for (let i = 0; i < shape.attributes.position.count; i++) {
      const y = shape.attributes.position.getY(i);
      const c = new THREE.Color(y < -0.95 ? 0x454e56 : y < -0.85 ? 0xe39746 : y > 0.72 ? 0x707b86 : 0xbcc6c9);
      colors.push(c.r, c.g, c.b);
    }
    shape.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      metalness: 0.18,
      roughness: 0.48,
      emissive: 0x202428,
    });
    comets = new THREE.InstancedMesh(shape, material, 96);
    comets.count = 0;
    comets.frustumCulled = false;
    comets.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(comets);
  }
  if (comets.count >= 96) return;
  stamp.position.copy(tip);
  stamp.scale.set(0.105, 0.86, 0.105);
  stamp.quaternion.setFromUnitVectors(clipUp, dir);
  stamp.updateMatrix();
  comets.setMatrixAt(comets.count++, stamp.matrix);
  if (!lit) return;
  const tail = tip.clone().addScaledVector(dir, -0.88);
  const flare = rand(0.83, 1.14);
  FX.flash.spawn(tail, { s0: 0.56 * flare, s1: 0.24, life: 0.14, color: 0xfff4d1, a0: 0.93 });
  for (let j = 1; j <= 4; j++) {
    const z = j * 0.14 * flare;
    FX.flash.spawn(tail.clone().addScaledVector(dir, -z), {
      s0: (0.54 - z * 0.45) * flare,
      s1: 0.09,
      life: 0.125,
      color: cool ? 0x93cfff : j < 3 ? 0xffc36a : 0xff8441,
      a0: 0.74 - j * 0.092,
    });
  }
}
function clipPoint(p, id) {
  const actor = world.byId.get(id);
  return actor && !actor.gone ? new V3(actor.x, actor.y || 0.5, actor.z) : p;
}
function embers(p, n) {
  for (let j = 0; j < n; j++) {
    const v = new V3(rand(-1, 1), rand(-0.6, 1), rand(-1, 1)).normalize().multiplyScalar(rand(4, 12));
    FX.tracers.spawn(p, v, {
      life: rand(0.19, 0.45),
      len: rand(0.32, 0.8),
      w: 0.075,
      color: j % 2 ? 0xffb752 : 0xfff1ab,
    });
  }
}
// Stamp the exact simulated positions. The mesh is a rendering pool, not a
// second animation clock. A missed streak continues on its original line.
let streakPool;
function drawPulses(span) {
  if (streakPool?.mesh.visible) streakPool.update(1);
  if (!world.s.pulses.length || CFG.zoom <= sceneLimit()) return;
  const pos = new V3(),
    dir = new V3();
  for (const p of world.s.pulses) {
    const fade = clamp(p.fade ?? 1, 0, 1);
    if (fade <= 0.02) continue;
    if (Math.abs(p.x - CAM_TGT.x) > span || Math.abs(p.z - CAM_TGT.z) > span) continue;
    if (!streakPool) streakPool = new Tracers(scene, 768);
    pos.set(p.x, p.y, p.z);
    dir.set(p.dx, p.dy, p.dz);
    const len =
      Math.min(p.score === 38 ? 2.9 : 3.6, 0.3 + ((p.span ?? 0.32) - p.life) * 135) * (0.6 + 0.4 * fade);
    const width = clamp(1.85 / ENV.ppu, 0.043, 0.104) * (0.45 + 0.55 * fade);
    const warm = p.score === 3 || p.score === 38;
    const tail = streakPool.spawn(pos, dir, { life: 0.32, len, w: width * 0.64, color: warm ? 0xff7432 : 0xffa24c });
    const head = streakPool.spawn(pos, dir, {
      life: 0.32,
      len: len * 0.43,
      w: width,
      color: warm ? 0xffcd72 : 0xfff5bf,
    });
    tail.col.multiplyScalar(fade);
    streakPool.mesh.setColorAt((streakPool.next + streakPool.n - 2) % streakPool.n, tail.col);
    streakPool.mesh.setColorAt(
      (streakPool.next + streakPool.n - 1) % streakPool.n,
      head.col.multiplyScalar(2.35 * fade),
    );
    streakPool.mesh.instanceColor.needsUpdate = true;
    if (p.index % 3 === 0 && fade >= 0.5)
      FX.flash.spawn(pos, { s0: width * 4, s1: width, life: 0.045, color: 0xffc26e, a0: 0.46 * fade });
  }
  if (streakPool?.mesh.visible) streakPool.update(0);
}
function ribbonClip(f) {
  const block = f.type === 'intercept';
  const k = Math.min(1, f.age / f.duration);
  const actor = world.byId.get(f.target);
  if (!block && typeof f.target === 'number' && (!actor || actor.gone || actor.dead) && k < 0.94)
    f.missed = true;
  if (!block && !f.missed && actor && !actor.gone && !actor.dead) {
    const desired = clipPoint(f.end, f.target);
    const delta = desired.sub(f.end);
    if (delta.length() > 65) f.missed = true;
    else f.end.add(delta.clampLength(0, Math.min(7, 80 * (f.age - (f.previousAge || 0)))));
  }
  f.previousAge = f.age;
  const tip = f.end;
  if (f.coast) {
    const t = f.age - f.duration;
    const p = f.coast.origin.clone().addScaledVector(f.coast.dir, t * f.coast.speed);
    p.y = Math.max(0.65, p.y);
    drawComet(p, f.coast.dir, false, t < 0.26);
    FX.smoke.spawn(p.clone().addScaledVector(f.coast.dir, -1), {
      smoke: true,
      life: 0.8,
      s0: 0.18,
      s1: 1.1,
      a0: 0.18,
      color: 0xb3bac1,
    });
    return t >= 0.55 ? p : null;
  }
  let p;
  const finish = block ? f.start.clone().lerp(tip, 0.5).add(f.bow) : tip;
  const counter = f.response === 'split';
  for (let j = block || counter ? 1 : 0; j >= 0; j--) {
    const delay = j ? f.delay || 0 : 0;
    if (f.age < delay) continue;
    const progress = clamp((f.age - delay) / (f.duration - delay), 0, 1);
    const from = j ? f.end : f.start;
    const eject = !j && f.air && f.beat?.includes('弹出');
    const lit = !eject || progress >= 0.15;
    const destination = !block && j ? f.start.clone().lerp(f.end, 0.6).addScaledVector(f.bow, 2) : finish;
    const direction = j ? destination.clone().sub(from).normalize() : f.forward;
    const travel = from.distanceTo(destination);
    // Pose keys in scene coordinates. Only the initial key is attached to the actor.
    const release = from.clone().addScaledVector(direction, eject ? 2.4 : 0);
    if (eject) release.y -= Math.min(1.5, release.y * 0.5);
    const tangent = release.clone().addScaledVector(direction, clamp(travel * 0.32, 2, 37));
    const control = release
      .clone()
      .lerp(destination, 0.72)
      .addScaledVector(f.bow, block ? 0.17 : 0.54);
    const phase = eject ? clamp((progress - 0.15) / 0.85, 0, 1) : progress;
    if (!lit) p = from.clone().lerp(release, progress / 0.15);
    else {
      const t = phase * (0.83 + 0.17 * phase),
        v = 1 - t;
      p = release
        .clone()
        .multiplyScalar(v * v * v)
        .addScaledVector(tangent, 3 * v * v * t)
        .addScaledVector(control, 3 * v * t * t)
        .addScaledVector(destination, t * t * t);
    }
    const prev = f.last[j];
    const dir = p.clone().sub(prev);
    const len = dir.length();
    if (len > 0.00001) {
      dir.normalize();
      if (!j) f.direction = dir;
      if (lit) {
        const count = Math.min(flashes.length > 30 ? 10 : 26, Math.ceil(len / 0.22));
        const tail = p.clone().addScaledVector(dir, -1.12);
        const last = f.tail[j] || tail;
        for (let i = 1; i <= count; i++) {
          FX.smoke.spawn(last.clone().lerp(tail, i / count), {
            life: rand(1.25, 2.05),
            smoke: true,
            s0: rand(0.24, 0.32),
            s1: rand(0.86, 1.54),
            a0: rand(0.23, 0.38) * Math.min(1, len / (count * 0.36)),
            color: j ? 0xdfedf2 : eject ? 0x86888a : 0xf9f6ed,
            v: new V3(-0.46, rand(0.12, 0.42), rand(-0.2, 0.2)),
          });
        }
        f.tail[j] = tail;
      }
      drawComet(p, lit ? dir : direction, !!j, lit);
      if (j && !block && progress === 1) {
        explosion(p, 0.42);
        embers(p, 4);
      }
      prev.copy(p);
    }
  }
  if (k === 1 && f.missed) {
    const dir = (f.direction || f.forward).clone();
    dir.y = Math.max(0.04, dir.y);
    dir.normalize();
    f.coast = { dir, origin: p, speed: clamp(f.start.distanceTo(f.end) / f.duration, 24, 100) };
    return null;
  }
  return k === 1 ? p : null;
}
function syncEffects(dt) {
  if (comets) comets.count = 0;
  const span =
    camera.right +
    camera.top / Math.max(0.075, Math.abs(Math.sin(CFG.camElev * DEG))) +
    (view.nearView ? 400 : 0) +
    120;
  drawPulses(span);
  for (const e of world.effects) {
    if (CFG.zoom <= sceneLimit() || Math.abs(e.x - CAM_TGT.x) > span || Math.abs(e.z - CAM_TGT.z) > span)
      continue;
    const start = new V3(e.x, e.y, e.z);
    if (e.type === 'flare') {
      for (let j = -3; j <= 3; j++) {
        FX.tracers.spawn(start, new V3(j * 3, -7 + Math.abs(j), 7 - Math.abs(j)), {
          life: 0.68,
          len: 0.98,
          w: 0.11,
          color: 0xffefa2,
        });
      }
      FX.flash.spawn(start, { life: 0.22, s0: 1.3, s1: 0.2, color: 0xffdb81 });
    } else if (e.type === 'blink') {
      FX.flash.spawn(start, { life: 0.1, s0: 0.61, s1: 0.18, a0: 0.84, color: 0xffc965 });
      if (Math.random() < 0.28)
        FX.smoke.spawn(start, {
          life: 0.46,
          s0: 0.28,
          s1: 1.15,
          a0: 0.24,
          color: 0xc5cfd5,
          v: new V3(-0.48, 0.6, 0),
        });
    } else if (e.type === 'spark') {
      FX.flash.spawn(start, { life: 0.15, s0: 1.4, s1: 0.28, color: 0xff9e46 });
      embers(start, 3);
    } else if (e.type === 'bomb') {
      if (bombs.length >= 48) continue;
      const to = e.to ? new V3(e.to.x, Math.max(0, e.to.y || 0), e.to.z) : start.clone();
      const g = e.g || 18;
      const duration = Math.max(0.2, e.duration || 0.9);
      let from = start.clone();
      let v0;
      if (e.from && e.v) {
        from = new V3(e.from.x, e.from.y, e.from.z);
        v0 = new V3(e.v.x, e.v.y || 0, e.v.z);
      } else {
        v0 = new V3(
          (to.x - from.x) / duration,
          (to.y - from.y + 0.5 * g * duration * duration) / duration,
          (to.z - from.z) / duration,
        );
      }
      const node = bombNode();
      if (!node) continue;
      bombs.push({
        from,
        v0,
        g,
        to,
        age: 0,
        delay: Math.max(0, e.delay || 0),
        duration,
        missed: e.missed ?? e.outcome === 'miss',
        node,
        trail: 0,
      });
    } else if (e.type === 'arc' || e.type === 'intercept') {
      if (flashes.length >= 64) continue;
      const end = new V3().copy(e.to);
      const h = e.h || 0,
        pitch = e.pitch || 0;
      const forward = new V3(Math.cos(pitch) * Math.cos(h), Math.sin(pitch), Math.cos(pitch) * Math.sin(h));
      if (e.outcome === 'miss' || e.outcome === 'evade')
        end.addScaledVector(new V3(-forward.z, 0.33, forward.x), 5);
      const bend = e.source % 2 ? 1 : -1;
      const bow = new V3(start.z - end.z, 0, end.x - start.x).normalize().multiplyScalar(bend * 2.4);
      bow.y = Math.min(5, 1.2 + start.distanceTo(end) * 0.1);
      flashes.push({
        ...e,
        start,
        end,
        bow,
        missed: e.outcome === 'miss' || e.outcome === 'evade',
        last: [start.clone(), end.clone()],
        age: 0,
        forward,
        tail: [],
        duration: e.duration || 0.8,
      });
      if (!e.beat?.includes('弹出'))
        FX.flash.spawn(start, { life: 0.21, s0: 1.7, s1: 0.55, color: 0xffbf76 });
    } else explosion(start, e.type === 'hit' ? 1.3 : 0.56);
  }
  world.effects.length = 0;
  for (let j = flashes.length - 1; j >= 0; j--) {
    const f = flashes[j];
    f.age += dt;
    const p = ribbonClip(f);
    if (p) {
      if (f.missed) {
        explosion(p, 0.59);
        embers(p, 6);
      } else if (f.type === 'intercept') {
        explosion(p, 0.82);
        embers(p, 8);
      }
      flashes.splice(j, 1);
    }
  }
  for (let j = bombs.length - 1; j >= 0; j--) {
    const b = bombs[j];
    b.age += dt;
    if (b.age < b.delay) continue;
    const t = b.age - b.delay;
    if (t >= b.duration) {
      const p = b.to;
      explosion(p, b.missed ? 0.6 : 1.45);
      embers(p, b.missed ? 5 : 10);
      FX.smoke.spawn(p, {
        smoke: true,
        life: 1.8,
        s0: 1.1,
        s1: 2.8,
        a0: 0.45,
        color: 0x555351,
        v: new V3(0, 0.7, 0),
      });
      b.node.visible = false;
      bombPool.push(b.node);
      bombs.splice(j, 1);
      continue;
    }
    const p = new V3(
      b.from.x + b.v0.x * t,
      b.from.y + b.v0.y * t - 0.5 * b.g * t * t,
      b.from.z + b.v0.z * t,
    );
    const vel = new V3(b.v0.x, b.v0.y - b.g * t, b.v0.z);
    b.node.position.copy(p);
    if (vel.lengthSq() > 1e-8) b.node.quaternion.setFromUnitVectors(clipUp, vel.normalize());
    b.node.visible = true;
    b.trail += dt;
    if (b.trail >= 0.05 && t > 0.08) {
      b.trail = 0;
      FX.smoke.spawn(p, {
        smoke: true,
        life: 0.55,
        s0: 0.07,
        s1: 0.42,
        a0: 0.1,
        color: 0xcfd3d6,
        v: new V3(0, 0.35, 0),
      });
    }
  }
  if (comets) {
    comets.visible = comets.count > 0;
    if (comets.visible) comets.instanceMatrix.needsUpdate = true;
  }
  for (const p of [...world.s.units, ...world.s.sites]) {
    if (p.mode === 'fall' && Math.random() < dt * 24) {
      const at = new V3(p.x, p.y, p.z);
      FX.smoke.spawn(at, { life: 2, s0: 0.64, s1: 2.6, a0: 0.72, color: 0x302d2d, v: new V3(-0.6, 0.85, 0) });
      FX.fire.spawn(at, { w: 0.78, w1: 0.28, h: 1.2, life: 0.26, a0: 0.94 });
    }
    if (
      (p.mode === 'wreck' ||
        (p.hp < (p.maxHp ?? 100) && (p.strip != null || p.kind === 'battery' || p.kind === 'radar'))) &&
      Math.random() < dt * 2
    ) {
      FX.smoke.spawn(new V3(p.x, 1, p.z), {
        life: 5,
        s0: 0.65,
        s1: 3,
        a0: 0.62,
        color: 0x44413e,
        v: new V3(-0.6, 2, 0),
      });
    }
  }
}
