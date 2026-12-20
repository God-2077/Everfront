// Detail on the service side of the runway. The extras are baked just once,
// leaving only the fabric windsocks and seasonal tree instances to move.
const socks = [];
function furnish() {
  if (!mainLayout.detail) return;
  const detail = new THREE.Group();
  // Build extras in field coordinates. Batch them under the same transform
  // as their building so that collapse and repair also move the roof fittings.
  const fittings = new Map();
  const attach = (x, z) => {
    const site = mainSites.find((p) => p.x === x && p.z === z);
    const pivot = structures.get(site?.id);
    if (!pivot) return detail;
    if (!fittings.has(pivot)) fittings.set(pivot, new THREE.Group());
    return fittings.get(pivot);
  };
  const metal = 0x4e605f,
    yellow = 0xf5bb47,
    white = 0xe5e4d3;
  // Strips of roof glazing, mullions and gable vents follow the barrel profile.
  for (const s of PARKING.hangars) {
    const detail = attach(s.x, s.z);
    const r = 0.75 * s.w;
    const top = s.H + r - Math.sqrt(r * r - (s.w * s.w) / 4);
    for (const side of [-1, 1]) {
      const angle = 0.365 * side;
      const x = s.x + Math.sin(angle) * r,
        y = top - (1 - Math.cos(angle)) * r;
      const width = s.w * 0.105;
      box(detail, width + 0.11, 0.09, s.d * 0.85, 0x344850, x, y + 0.042, s.z).rotation.z = -angle;
      const n = s.d > 6 ? 8 : 4,
        len = (s.d * 0.82) / n;
      for (let j = 0; j < n; ++j)
        box(detail, width, 0.04, len - 0.08, 0x819fac, x, y + 0.1, s.z + (j - (n - 1) / 2) * len).rotation.z =
          -angle;
    }
    const z = s.z + s.d / 2;
    for (let j = 0; j < 3; ++j) box(detail, s.w * 0.24, 0.09, 0.12, 0x434c51, s.x, s.H + 0.18 + j * 0.14, z);
    box(detail, s.w - 0.1, 0.09, 0.15, yellow, s.x, s.H - 0.03, z + 0.18);
    for (const sign of [-1, 1]) {
      for (let j = 0; j < 6; j++)
        box(
          detail,
          0.13,
          0.16,
          0.13,
          j % 2 ? yellow : 0x333737,
          s.x + sign * (s.w / 2 + 0.1),
          0.08 + j * 0.16,
          z,
        );
    }
  }
  for (const [x, z, h] of [
    ...(officeSite ? [3, -3].map(dz => [officeSite.x, officeSite.z + dz, 1.8]) : []),
    [4, -34, 2.6],
    [30, -32.5, 1.8],
    ...(fireSite ? [[fireSite.x, fireSite.z, 2]] : []),
  ]) {
    const detail = attach(x, x === officeSite?.x ? officeSite.z : z);
    for (let j = 0; j < 2; j++) {
      box(detail, 0.72, 0.38, 0.81, 0xb2b5af, x + j - 1, h + 0.27, z + 0.55);
      cyl(detail, 0.25, 0.25, 0.07, 10, 0x454f53, x + j - 1, h + 0.48, z + 0.55);
    }
    for (let j = 0; j < 4; j++)
      box(detail, 0.16, 0.12, 1.25, 0x3b4e55, x + 0.5 + 0.26 * j, h + 0.17, z - 0.38);
  }
  // The engineering team departs through the open southern door.
  box(detail, 3.8, 0.04, 5, 0x686969, -50, 0, -31);
  box(detail, 3.6, 2.2, 0.16, 0xb3b4a4, -50, 1.1, -33.2);
  for (const x of [-51.75, -48.25]) box(detail, 0.18, 2.2, 3.8, 0xadb3a6, x, 1.1, -31.4);
  box(detail, 3.92, 0.16, 4.1, metal, -50, 2.24, -31.4);
  box(detail, 3.6, 0.24, 0.16, yellow, -50, 2.05, -29.5);
  for (const [x, z] of BL.fuel) {
    const detail = attach(fuelSite.x, fuelSite.z);
    cyl(detail, 1.86, 1.86, 0.18, 16, 0xb45938, x, 1.65, z);
    cyl(detail, 0.45, 0.45, 0.15, 10, metal, x, 2.2, z);
    for (let i = 0; i < 9; i++) box(detail, 0.36, 0.035, 0.1, metal, x, 0.15 + i * 0.235, z + 1.87);
    for (const dx of [-0.18, 0.18]) box(detail, 0.045, 2.4, 0.05, metal, x + dx, 1.2, z + 1.88);
  }
  // Paint concrete expansion joints, safety stripes, edge boxes and signs.
  for (let x = -65; x <= 65; x += 5)
    box(detail, 0.026, 0.003, 13, 0x7e7e72, x, 0.041, -9.7).castShadow = false;
  for (const z of [-5, -13.5, -18]) box(detail, 129, 0.002, 0.035, 0x7e7e72, 0, 0.041, z).castShadow = false;
  for (const s of PARKING.shelters) {
    for (let i = 0; i < 9; i++)
      box(
        detail,
        0.42,
        0.006,
        0.18,
        i % 2 ? 0x4c4b44 : yellow,
        s.x - 1.68 + i * 0.42,
        0.05,
        -18.6,
      ).castShadow = false;
  }
  for (const s of [...PARKING.stands, ...PARKING.remote]) {
    // L-shaped corners mark empty stands without obscuring the active centreline.
    const w = s.kind === 'f' ? 1.9 : 3.25;
    for (const sx of [-1, 1])
      for (const sz of [-1, 1]) {
        const x = s.x + sx * w,
          z = s.z + sz * 2.75;
        deckLine(detail, x, z, x - sx * 0.68, z, 0.08, white, 0.054);
        deckLine(detail, x, z, x, z - sz * 0.68, 0.08, white, 0.054);
      }
  }
  for (const x of [-60, -26, 4, 36, 60]) {
    for (const z of [4, 18]) {
      box(detail, 1.36, 0.45, 0.25, 0x343c40, x, 0.25, z);
      box(detail, 0.78, 0.32, 0.26, yellow, x + 0.18, 0.28, z);
    }
  }
  for (const x of [-58, 54]) {
    const z = 14.5;
    cyl(detail, 0.045, 0.07, 2.7, 6, white, x, 1.35, z);
    const sock = new THREE.Group();
    sock.position.set(x, 2.7, z);
    for (let i = 0; i < 5; i++)
      cyl(
        sock,
        0.28 - (i + 1) * 0.034,
        0.28 - i * 0.034,
        0.35,
        9,
        i % 2 ? white : 0xef5325,
        0.175 + i * 0.35,
        0,
        0,
      ).rotation.z = -Math.PI / 2;
    socks.push(sock);
    detail.add(sock);
  }
  for (const [x, z] of [
    [-57, -30],
    [48, -31],
    [38, 36],
  ]) {
    box(detail, 8, 0.036, 5, 0x777971, x, 0, z);
    for (let i = 0; i < 4; i++) {
      const dz = z + (i % 2 ? 1 : -1),
        dx = x + (i > 1 ? 1.9 : -1.9);
      const c = [0x914831, 0x77784d, 0x576875, 0x915631][i];
      box(detail, 3.5, 1.1, 1.4, c, dx, 0.55, dz);
      for (let k = -7; k < 8; k++) box(detail, 0.065, 1.08, 1.48, c, dx + k * 0.22, 0.54, dz);
      box(detail, 0.05, 0.96, 1.21, metal, dx - 1.77, 0.54, dz);
    }
  }
  for (const [pivot, group] of fittings) {
    mergeStatic(group, []);
    group.position.copy(pivot.position).negate();
    pivot.add(group);
  }
  mergeStatic(detail, socks);
  detail.position.copy(BASE.group.position);
  scene.add(detail);
  const original = TERRAIN.buildVeg.bind(TERRAIN);
  TERRAIN.buildVeg = (season) => {
    original(season);
    addForest(season);
  };
  addForest(TERRAIN.season);
}
function addForest(season) {
  if (season === 'summer') return;
  const cone = (r, h) => new THREE.ConeGeometry(r, h, 7);
  const pine = vegGeometry([
    [new THREE.CylinderGeometry(0.08, 0.14, 1, 5), 0x67543c, 0, 0.5, 0],
    [cone(1.1, 1.85), 0x31563d, 0, 1.55, 0],
    [cone(0.92, 1.8), 0x3e694a, 0, 2.25, 0],
    [cone(0.66, 1.65), season === 'winter' ? 0xe0e6ea : 0x538056, 0, 2.97, 0],
  ]);
  const grove = new THREE.InstancedMesh(pine, VEG_MAT, 1450);
  let seed = 1207,
    n = 0;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 7000 && n < grove.count; i++) {
    const x = mainField.x + random() * 285 - 142,
      z = mainField.z + random() * 227 - 118;
    if (
      vegBlocked(x, z) ||
      (insideFence(x, z) && (random() > 0.15 || (z > mainField.z && z < mainField.z + 54))) ||
      vnoise(x / 13, z / 13, 92) < 0.49
    )
      continue;
    const s = 0.57 + random() * 0.9;
    _tq.setFromAxisAngle(WUP_T, random() * TAU);
    grove.setMatrixAt(n, _tm.compose(_tp.set(x, 0, z), _tq, _ts.set(s, s * (0.9 + random() * 0.33), s)));
    grove.setColorAt(n++, _tc.setScalar(0.64 + random() * 0.58));
  }
  grove.count = n;
  grove.receiveShadow = grove.castShadow = true;
  TERRAIN.veg.push(grove);
  scene.add(grove);
}
function flutter() {
  for (const s of socks)
    s.rotation.set(
      0,
      -Math.atan2(WIND.z, WIND.x) + Math.sin(T * 2.1 + s.position.x) * 0.12,
      -0.22 + Math.sin(T * 3.4) * 0.07,
      'YXZ',
    );
}

// Short condensation ribbons follow the actual wingtip positions through a bank.
// One persistent buffer, two strips per aircraft, no new geometry during flight.
const wakes = {
  limit: 24,
  length: 19,
  due: 0,
  tracks: new WeakMap(),
  build() {
    const geo = (this.geo = new THREE.BufferGeometry());
    const size = this.limit * this.length * 4;
    this.pos = new THREE.BufferAttribute(new Float32Array(size * 3), 3).setUsage(THREE.DynamicDrawUsage);
    const col = new THREE.BufferAttribute(new Float32Array(size * 4), 4);
    const idx = [];
    for (let i = 0; i < size; i += 2) {
      const t = ((i / 2) % this.length) / (this.length - 1);
      const alpha = (1 - t) * 0.36;
      col.setXYZW(i, 0.89, 0.95, 1, alpha);
      col.setXYZW(i + 1, 0.89, 0.95, 1, alpha);
      if (t < 1) idx.push(i, i + 1, i + 2, i + 2, i + 1, i + 3);
    }
    geo.setAttribute('position', this.pos);
    geo.setAttribute('color', col);
    geo.setIndex(idx);
    geo.setDrawRange(0, 0);
    const mat = new THREE.MeshBasicMaterial({
      transparent: true,
      vertexColors: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    mat.forceSinglePass = true;
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    scene.add(this.mesh);
  },
  sample() {
    if (T < this.due) return;
    this.due = T + 0.032;
    for (const a of AIRCRAFT) {
      if (a.spec.park !== 'f') continue;
      if (!a.mesh.visible || a.mesh.position.y < 3 || a.v < 9) {
        const old = this.tracks.get(a);
        if (old) old.count = 0;
        continue;
      }
      let tr = this.tracks.get(a);
      if (!tr) {
        tr = { pts: Array.from({ length: this.length * 2 }, () => new V3()), head: 0, count: 0 };
        this.tracks.set(a, tr);
      }
      tr.count = Math.min(this.length, tr.count + 1);
      tr.head = (tr.head + 1) % this.length;
      for (let s = 0; s < 2; s++) {
        tr.pts[tr.head * 2 + s]
          .set(-0.15 * a.spec.len, 0, (s - 0.5) * a.spec.span)
          .applyQuaternion(a.mesh.quaternion)
          .add(a.mesh.position);
      }
    }
  },
  draw() {
    let i = 0;
    for (const a of AIRCRAFT) {
      const tr = this.tracks.get(a);
      if (!tr || tr.count < 2 || i >= this.pos.count) continue;
      for (let s = 0; s < 2; s++) {
        for (let j = 0; j < this.length; j++) {
          const p = tr.pts[((tr.head + this.length - Math.min(j, tr.count - 1)) % this.length) * 2 + s];
          const q =
            tr.pts[
              ((tr.head + this.length - Math.max(0, Math.min(j, tr.count - 1) - 1)) % this.length) * 2 + s
            ];
          const dx = j ? q.x - p.x : a.fwd.x,
            dz = j ? q.z - p.z : a.fwd.z;
          const w = (0.052 + j * 0.005) / Math.max(0.01, Math.hypot(dx, dz));
          this.pos.setXYZ(i++, p.x - w * dz, p.y, p.z + w * dx);
          this.pos.setXYZ(i++, p.x + w * dz, p.y, p.z - w * dx);
        }
      }
    }
    this.geo.setDrawRange(0, (i / 2 / this.length) * (this.length - 1) * 6);
    this.mesh.visible = i > 0;
    if (i) {
      this.pos.clearUpdateRanges();
      this.pos.addUpdateRange(0, i * 3);
      this.pos.needsUpdate = true;
      this.mesh.material.opacity = 1 - ENV.night * 0.85;
    }
  },
};

// Reject intersecting scenery using the same centerlines as the simulation.
const routeSegments = mapSim.roads.flatMap((r) =>
  r.pts.slice(1).map((q, j) => {
    const p = r.pts[j],
      dx = q.x - p.x,
      dz = q.z - p.z;
    return {
      p,
      dx,
      dz,
      outer: r.b >= mapSim.fields.length,
      inv: 1 / (dx * dx + dz * dz),
      x0: Math.min(p.x, q.x) - 9,
      x1: Math.max(p.x, q.x) + 9,
      z0: Math.min(p.z, q.z) - 9,
      z1: Math.max(p.z, q.z) + 9,
    };
  }),
);
function regionalRoadOrField(x, z) {
  if (inLake(x, z)) return true;
  for (let i = 0; i < mapSim.fields.length; i++) {
    const b = mapSim.fields[i];
    const [west, east, north, south] = mapSim.layout[i].perimeter;
    if (x > b.x + west - 2 && x < b.x + east + 2 && z > b.z + north - 2 && z < b.z + south + 2) return true;
  }
  for (const { p, dx, dz, inv, x0, x1, z0, z1 } of routeSegments) {
    if (x < x0 || x > x1 || z < z0 || z > z1) continue;
    const t = clamp(((x - p.x) * dx + (z - p.z) * dz) * inv, 0, 1);
    if ((x - p.x - t * dx) ** 2 + (z - p.z - t * dz) ** 2 < 72) return true;
  }
  return false;
}
const doorsBySite = new Map();
// Break each run before a road crossing, including the return lane.
function perimeter(g, b, i) {
  const [x0, x1, z0, z1] = mapSim.layout[i].perimeter;
  for (const [x, z, X, Z] of [
    [x0, z0, x1, z0],
    [x1, z0, x1, z1],
    [x1, z1, x0, z1],
    [x0, z1, x0, z0],
  ]) {
    const n = Math.ceil(Math.hypot(X - x, Z - z) / 3.5);
    const dx = (X - x) / n,
      dz = (Z - z) / n;
    let start = null;
    for (let j = 0; j <= n; j++) {
      const px = b.x + x + dx * j,
        pz = b.z + z + dz * j;
      const gate = routeSegments.some((s) => {
        const t = clamp(((px - s.p.x) * s.dx + (pz - s.p.z) * s.dz) * s.inv, 0, 1);
        return (px - s.p.x - s.dx * t) ** 2 + (pz - s.p.z - s.dz * t) ** 2 < 110;
      });
      if (!gate) {
        start ??= j;
        box(g, 0.105, 1.55, 0.105, 0x586266, px, 0.8, pz);
      }
      if (start != null && (gate || j === n)) {
        const end = gate ? j - 1 : j;
        const len = (end - start) * Math.hypot(dx, dz);
        if (len > 0)
          for (const h of [0.36, 0.83, 1.32])
            box(
              g,
              len,
              0.052,
              0.052,
              0x879291,
              b.x + x + (dx * (start + end)) / 2,
              h,
              b.z + z + (dz * (start + end)) / 2,
            ).rotation.y = Math.atan2(-dz, dx);
        start = null;
      }
    }
  }
}
function buildYard(g, b, L, lamp) {
  const x = b.x + L.yard,
    z = b.z;
  slab(g, x - 25, z - 33, x + 10, z + 34, 0.023, 0x898e83);
  slab(g, x - 24, z - 30, x + 8, z + 32, 0.039, 0x737979);
  const road = (x1, z1, x2, z2) => {
    deckLine(g, x1, z1, x2, z2, 4.5, 0x50565a, 0.057);
    dashed(g, x1, z1, x2, z2, 0.09, 0xe3d8b4, 0.073, 1.3, 2.2);
  };
  road(x - 9, z - 30, x - 9, z + 32);
  if (L.paving.length || L.drives.length) {
    for (const [x0, z0, x1, z1] of L.paving)
      slab(g, b.x + x0, z + z0, b.x + x1, z + z1, 0.044, 0x80847c);
    for (const [x0, z0, x1, z1] of L.drives)
      road(b.x + x0, z + z0, b.x + x1, z + z1);
    for (const { x, z } of L.decor) {
      for (let j = -1; j <= 1; j++)
        for (const row of [-1, 1])
          box(g, 3.4, 1.4, 1.7, [0x52717b, 0xb66e47, 0xaba26e][j + 1], x + j * 3.7, 0.74, z + row);
    }
    textDecal(g, b.code, 6, 3, L.apron.x + 4, 0.06, L.apron.z + 5, 0);
  } else if (!L.detail) {
    road(b.x - 20, z + 30, x - 9, z + 30);
    slab(g, b.x + 14, z + 36, b.x + 46, z + 47, 0.031, 0x777c70);
    road(b.x + 47, z + 30, b.x + 47, z + 40);
    road(b.x + 15, z + 39, b.x + 47, z + 39);
    slab(g, b.x + 1, z + 32, b.x + 16, z + 41, 0.032, 0x757c77);
    for (const k of [-1, 1])
      deckLine(g, b.x + 3, z + 36 + k * 2, b.x + 15, z + 36 + k * 2, 0.12, 0xebe6c1, 0.08);
  } else {
    road(b.x + 130, z + 30, x - 9, z + 30);
    const yard = new THREE.Group();
    yard.position.set(b.x, 0, b.z);
    g.add(yard);
    const localRoad = (x0, z0, x1, z1) => road(x0 + b.x, z0 + b.z, x1 + b.x, z1 + b.z);
    slab(yard, -85, 41, -17, 65, 0.028, 0x777c70);
    localRoad(-85, 41, -85, 68);
    for (const lane of [49, 57]) localRoad(-85, lane, -17, lane);
    slab(yard, 166, -33, 215, 34, 0.023, 0x85867d);
    slab(yard, 139, 44, 207, 72, 0.028, 0x686e68);
    localRoad(192, -33, 192, 39);
    localRoad(130, 39, 211, 39);
    localRoad(211, -187, 211, 102);
    localRoad(130, -187, 211, -187);
    localRoad(130, 94, 211, 94);
    localRoad(-130, -247, 135, -247);
    localRoad(-130, -247, -130, -175);
    localRoad(135, -247, 135, -175);
    for (const dz of [-17, 7, 30]) localRoad(192, dz, 204, dz);
    for (const dz of [53.5, 62.5]) localRoad(130, dz, 211, dz);
    slab(yard, 132, -77, 206, -40, 0.021, 0x8e9186);
    localRoad(130, -44, 211, -44);
    for (let j = 0; j < 10; j++) {
      box(yard, 3.6, 1.35, 1.7, [0x586c76, 0x97503c, 0xb2a070][j % 3], 148 + j * 5, 0.7, -72);
      lamp(b.x + 147 + j * 5, b.z - 67);
    }
    textDecal(yard, 'LIFT', 10, 3, 167, 0.08, -50, 0);
    textDecal(yard, '07N', 5, 3, -113, 0.08, -235, 0);
    for (const dz of [-240, -235]) for (const x of [80, 86, 92]) box(yard, 4, 1.4, 1.8, 0x807552, x, 0.73, dz);
  }
  for (const q of L.pads.slice(L.posts)) {
    for (const sign of [-1, 1])
      deckLine(g, q.x - 2.3, q.z + sign * 2, q.x + 2.3, q.z + sign * 2, 0.08, 0xf1ddaa, 0.08);
  }
  for (const q of L.bays) {
    slab(g, q.x - 2.1, q.z - 2.3, q.x + 2.1, q.z + 2.3, 0.052, 0x666f71);
    for (const k of [-1, 1])
      deckLine(g, q.x - 2, q.z + 1.8 * k, q.x + 2, q.z + 1.8 * k, 0.095, 0xe5dfc5, 0.075);
    deckLine(g, q.x - 1.8, q.z - 1.8, q.x - 1.8, q.z + 1.8, 0.1, 0xf3be58, 0.076);
  }
  for (const dx of [-23, 8])
    for (const dz of [-30, -13, 10, 31]) {
      box(g, 0.12, 2.8, 0.12, 0x3c484c, x + dx, 1.4, z + dz);
      box(g, 0.58, 0.19, 0.26, 0xf8d888, x + dx, 2.83, z + dz);
      lamp(x + dx, z + dz);
    }
  for (const dz of [-17, 7, 30]) {
    deckLine(g, x - 9, z + dz, x + 3, z + dz, 3.8, 0x51585a, 0.06);
    for (let j = 0; j < 8; j++)
      deckLine(g, x - 4 + j, z + dz - 1.8, x - 3.7 + j, z + dz - 1.2, 0.28, 0xe2b157, 0.075);
  }
}
function buildRegion() {
  TERRAIN.ground.scale.set(28, 1, 28);
  camera.near = -1800;
  camera.far = 2300;
  Object.assign(sunLight.shadow.camera, { near: -1650, far: 1750 });
  sunLight.shadow.camera.updateProjectionMatrix();
  const g = new THREE.Group(),
    dynamic = [],
    lines = [];
  addLandmarks(g);
  const strip = (a, b, c, w, y) => deckLine(g, a.x, a.z, b.x, b.z, w, c, y);
  const lamp = (x, z) => lines.push([x, 0.18, z, 0xffcb7b]);
  for (const { p, dx, dz, outer } of routeSegments) {
    const q = { x: p.x + dx, z: p.z + dz };
    const L = Math.hypot(dx, dz),
      lane = outer ? mapSim.outerLane : 0;
    const parallel = (a, k) => ({ x: a.x - (dz * k) / L, z: a.z + (dx * k) / L });
    const a = parallel(p, lane / 2),
      b = parallel(q, lane / 2);
    strip(a, b, 0x988962, 4.4 + lane, 0.006);
    strip(a, b, 0x505555, 3.7 + lane, 0.012);
    dashed(g, a.x, a.z, b.x, b.z, 0.12, 0xe2d7b0, 0.024, 5, 26);
    for (const k of [-1.64, lane + 1.64]) strip(parallel(p, k), parallel(q, k), 0xb6b9ab, 0.075, 0.023);
    const n = Math.ceil(Math.hypot(dx, dz) / 130);
    for (let i = 0; i < n; i++)
      lamp(p.x + (i * dx) / n - (dz / n) * 0.11, p.z + (i * dz) / n + (dx / n) * 0.11);
  }
  for (const [i, b] of mapSim.fields.entries()) {
    const L = mapSim.layout[i];
    const x = b.x;
    perimeter(g, b, i);
    const link = (x1, z1, x2, z2) => {
      if (x1 === x2 && z1 === z2) return;
      deckLine(g, x + x1, b.z + z1, x + x2, b.z + z2, 4.6, 0x55595b, 0.042);
      deckLine(g, x + x1, b.z + z1, x + x2, b.z + z2, 0.09, 0xe7b94b, 0.051);
    };
    const ax = L.apron.x - x, az = L.apron.z - b.z, hubLink = L.apron.link - x;
    const junction = L.junction - b.z;
    const connectors = new Map();
    for (const strip of L.strips) {
      const sx = strip.connector - x, lane = strip.lane - b.z;
      if (!connectors.has(sx)) connectors.set(sx, [junction]);
      connectors.get(sx).push(lane);
      link(strip.x + strip.w - x - (L.detail ? 0 : 2), lane, sx, lane);
    }
    for (const [sx, lanes] of connectors) {
      link(sx, Math.min(...lanes), sx, Math.max(...lanes));
      if (sx !== hubLink) link(hubLink, junction, sx, junction);
    }
    link(ax, az, hubLink, az);
    for (const stand of L.stands.filter(p => !p.heli && L.strips[p.s].paired))
      link(stand.x - x, stand.z - b.z, stand.x - x, L.strips[stand.s].lane - b.z);
    slab(g, x + ax - 4, b.z + az - 4, x + ax + 8, b.z + az + 9, 0.04, 0x858681);
    textDecal(g, 'C', 2, 2, x + ax, 0.054, b.z + az, 0);

    for (const [index, r] of L.strips.entries()) {
      if (L.detail && r.paired) continue;
      const { x, z, w, lane } = r,
        sign = Math.min(lane - 20, ...L.stands.filter(p => p.s === index).map(p => p.z - 13));
      const north = sign - 9,
        south = L.detail ? z + 9 : z + 22;
      slab(g, x - w - 3, north, x + w + 3, south, 0.01, 0x868c6c);
      slab(g, x - w - 2, sign - 5, x + w + 2, lane + 1.6, 0.033, 0x99998c);
      const names = r.marking;
      buildRunway(g, { x0: x - w, x1: x + w, z, w: 4.4, td: x - w + 8 }, [names], lines, [], 1);
      for (const dx of [-w, -w * 0.5, 0, w * 0.5, w - 2]) {
        slab(g, x + dx - 1.6, lane, x + dx + 1.6, z - 2, 0.034, 0x555658);
        deckLine(g, x + dx, lane, x + dx, z, 0.075, 0xe2ae50, 0.053);
      }
      slab(g, x - w - 1, lane - 1.5, x + w + 1, lane + 1.5, 0.039, 0x565859);
      deckLine(g, x - w, lane, x + w, lane, 0.09, 0xf3bb55, 0.05);
      for (const s of L.stands.filter((s) => s.s === index)) {
        if (s.heli) {
          slab(g, s.x - 3, s.z - 3, s.x + 3, s.z + 3, 0.035, 0x898c86);
          cyl(g, 2.55, 2.55, 0.01, 24, 0xe7c372, s.x, 0.04, s.z);
          cyl(g, 2.4, 2.4, 0.012, 24, 0x686f69, s.x, 0.05, s.z);
          for (const dx of [-0.6, 0.6])
            deckLine(g, s.x + dx, s.z - 1, s.x + dx, s.z + 1, 0.2, 0xffffff, 0.066);
          deckLine(g, s.x - 0.6, s.z, s.x + 0.6, s.z, 0.2, 0xffffff, 0.066);
          continue;
        }
        deckLine(g, s.x, s.z - 1, s.x, lane, 0.075, 0xf0bb54, 0.046);
        for (const d of [-1, 1])
          deckLine(g, s.x + d * 2.8, s.z - 2, s.x + d * 2.8, s.z + 2, 0.07, 0xe9e5d5, 0.046);
      }
      for (const stand of L.stands.filter((p) => !p.heli && p.s === index)) {
        deckLine(g, stand.x, stand.z - 1, stand.x, stand.z - 6, 0.075, 0xe5be67, 0.052);
      }
      deckLine(g, x - w + 2, sign + 7, x + w - 2, sign + 7, 0.075, 0xe5be67, 0.052);
      for (const sx of [-1, 1])
        for (let j = 0; j < 18; j++) {
          const x = r.x + sx * (w + 3);
          box(g, 0.09, 0.96, 0.09, j % 2 ? b.accent : 0x646960, x, 0.48, north + (j * (south - north)) / 17);
        }
    }
    buildYard(g, b, L, lamp);
    for (const light of L.skyLights) {
      const sl = buildSkyLight(g, light.x, light.z);
      BASE.skyLights.push(sl);
      dynamic.push(sl.holder);
    }
    for (const site of L.sites) {
      const { x, z } = site, kind = mapSim.assets[site.type].model;
      const firstPiece = g.children.length;
      if (structures.has(site.id)) {
        const old = PARKING.hangars.find(p => p.id === site.id);
        if (old) doorsBySite.set(site.id, old.panels);
        continue;
      }
      if (kind === 'battery') {
        const rig = buildRegionalRig('battery');
        rig.root.position.set(x, 0.05, z);
        scene.add(rig.root);
        fieldRigs.set(site.id, rig);
      } else if (kind === 'radar') {
        const dish = buildRadar(g, x, z);
        fieldDishes.set(site.id, dish);
        dynamic.push(dish);
        isolateStructure(g, dynamic, site, firstPiece);
      } else if (kind === 'fuel') {
        for (const dx of [-2.55, 2.55]) {
          cyl(g, 2.15, 2.15, 3.2, 20, 0xd9dad1, x + dx, 1.65, z);
          cyl(g, 2.19, 2.19, 0.44, 20, 0xc26940, x + dx, 2.38, z);
          cyl(g, 1.9, 2.27, 0.36, 20, 0x7b8988, x + dx, 3.4, z);
          cyl(g, 0.55, 0.55, 0.18, 12, 0x4b5254, x + dx, 3.68, z);
          for (const k of [-0.28, 0.28]) box(g, 0.055, 3.6, 0.055, 0x414c52, x + dx + k, 1.8, z + 2.18);
          for (let j = 0; j < 11; j++) box(g, 0.56, 0.044, 0.05, 0x545d60, x + dx, 0.34 + j * 0.29, z + 2.2);
          box(g, 0.24, 0.3, 2, 0x595f5c, x + dx, 0.28, z + 3);
        }
        box(g, 8, 0.3, 0.34, 0x525f5c, x, 0.26, z + 4);
        box(g, 1.2, 1.6, 0.74, 0xd27a46, x - 4, 0.84, z + 4);
      } else if (kind === 'store') {
        buildBuilding(g, x, z, 9.5, 6.4, 2.65, BASE.winMat, 0, 0x798472);
        box(g, 10, 0.22, 7, 0x414e51, x, 2.83, z);
        for (const dx of [-2, 2]) {
          box(g, 2.95, 2, 0.1, 0x39474a, x + dx, 1.06, z + 3.24);
          for (let k = 0; k < 7; k++) box(g, 2.65, 0.049, 0.16, 0x6d7771, x + dx, 0.3 + k * 0.23, z + 3.3);
          for (let k = 0; k < 3; k++) box(g, 0.72, 0.55, 0.8, 0xb09860, x + dx + k * 0.85 - 1, 0.34, z + 4.1);
        }
        box(g, 9.7, 0.17, 1.8, 0xb29552, x, 2.42, z + 4);
      } else if (kind === 'shelter') {
        dynamic.push(...buildShelter(g, { x, z, w: 4.4, d: 5.6 }, BASE.winMat));
      } else if (kind === 'hangar' || kind === 'shop') {
        const h = { x, z, w: 10, d: 7, size: 'medium' };
        dynamic.push(...buildHangar(g, h, BASE.winMat));
        doorsBySite.set(site.id, h.panels);
        for (const k of [-1, 1]) {
          box(g, 0.19, 2.52, 0.27, 0x40494c, x + 4.82 * k, 1.35, z + 3.6);
          for (let n = 0; n < 4; n++)
            box(g, 0.22, 0.12, 0.3, n % 2 ? 0x252831 : 0xe8bb4a, x + 4.82 * k, 0.22 + n * 0.18, z + 3.61);
          box(g, 0.52, 0.18, 0.29, 0xf4dda3, x + 4.1 * k, 2.94, z + 3.6);
        }
        deckLine(g, x, z + 3.5, x, z + 7.5, 0.095, 0xefbe58, 0.067);
        if (kind === 'shop') {
          box(g, 4, 2.35, 5.6, 0x686e69, x + 6.4, 1.23, z);
          box(g, 4.2, 0.2, 5.9, 0x404e53, x + 6.4, 2.5, z);
          for (let j = 0; j < 4; j++)
            box(g, 0.66, 0.86, 0.12, BASE.winMat, x + 5.3 + j * 0.82, 1.54, z + 2.82);
          for (const k of [-1, 1]) box(g, 0.24, 0.04, 7, 0xe8b253, x + k * 1.2, 0.1, z + 4);
        }
        box(g, 10.2, 0.26, 0.14, b.accent, x, 2.58, z + 3.7);
        for (let j = -2; j <= 2; j++)
          box(g, 0.9, 0.045, 4.8, 0x596d71, x + j * 0.96, 4.64 - j * j * 0.067, z).rotation.z = -j * 0.126;
      } else if (kind === 'tower') {
        const tower = buildTower(g, x, z, BASE.winMat);
        for (const l of tower.lights) dynamic.push(l);
      } else if (kind === 'depot' || kind === 'power') {
        buildBuilding(g, x, z, 6, 5, 2.1, BASE.winMat, 0, kind === 'power' ? 0x847f72 : 0x999181);
        for (const dx of [-1.4, 1.4]) box(g, 1.1, 0.44, 1.6, 0x63696a, x + dx, 2.45, z);
      }
      if (g.children.length > firstPiece && kind !== 'radar') isolateStructure(g, dynamic, site, firstPiece);
    }
    if (L.paving.length || L.drives.length) continue;
    if (!L.detail) {
      slab(g, x - 27, b.z + 12, x + 13, b.z + 25, 0.03, 0x787c70);
      slab(g, x - 21.6, b.z + 23, x - 18.4, b.z + 31, 0.033, 0x535756);
      for (const k of [-1, 1])
        for (let j = 0; j < 4; j++)
          box(
            g,
            3.2,
            1.15,
            1.44,
            [0x466673, 0x9a4f38, 0x90855a, 0x49584d][j],
            x - 25 + j * 3.7,
            0.59,
            b.z + 14 + k * 0.86,
          );
      for (let j = 0; j < 3; j++) cyl(g, 1.65, 1.65, 1.9, 14, 0xe2ded1, x + 4 + j * 3.75, 0.95, b.z + 14);
      textDecal(g, b.code, 6, 3, x + 32, 0.058, b.z + 19, 0);
    } else {
      const apron = new THREE.Group();
      apron.position.set(b.x, 0, b.z);
      g.add(apron);
      for (const sx of [-1, 1]) deckLine(apron, sx * 75, -106, sx * 75, -58, 2.3, 0x646962, 0.024);
      deckLine(apron, -75, -107, 75, -107, 2.3, 0x646962, 0.024);
      for (const x of [-130, 130]) deckLine(apron, x, -175, x, 130, 3.6, 0x565758, 0.02);
      for (const z of [-175, -119, 68, 130]) deckLine(apron, -130, z, 130, z, 3.6, 0x565758, 0.02);
      // Service yard lanes, storage blocks and gate lights tie the three
      // aprons to the central airfield instead of leaving isolated strips.
      for (const d of [-1, 1]) {
        const xv = 114 * d;
        deckLine(apron, xv, -175, xv, 130, 2.7, 0x666861, 0.022);
        for (const z of [-148, -86, 103]) {
          deckLine(apron, d * (z === -86 ? 69 : 108), z, d * 130, z, 2.75, 0x737575, 0.033);
          for (const dx of [116, 127]) lamp(b.x + dx * d, b.z + z - 1.7);
        }
        for (const z of [-34, 4, 43]) deckLine(apron, d * 75, z, d * 130, z, 2.2, 0x666861, 0.022);
        for (const j of [-1, 1]) {
          const x = d * 88 + j * 3.2;
          cyl(apron, 2.55, 2.55, 2.4, 14, 0xbfc5bf, x, 1.22, -99);
          cyl(apron, 2.58, 2.58, 0.23, 14, 0xb15c3c, x, 1.95, -99);
          cyl(apron, 0.47, 0.47, 0.22, 8, 0x556664, x, 2.52, -99);
        }
        for (const z of [-53, -17, 20]) {
          slab(apron, 115 * d - 2, z - 7, 115 * d + 2, z + 7, 0.029, 0x85847b);
          for (let j = 0; j < 6; j++)
            box(apron, 4, 1.38, 1.7, [0x9c5942, 0x4d636b, 0x84784d][j % 3], 120 * d, 0.7, z - 5 + j * 2.1);
        }
      }
      for (const d of [-1, 1])
        for (let j = 0; j < 6; j++) {
          const x = d * (90 + (j % 2) * 13),
            z = -46 + Math.floor(j / 2) * 39;
          slab(apron, x - 5, z - 7, x + 5, z + 7, 0.015, 0x979282);
          buildBuilding(apron, x, z, 8, 10, 2.3, BASE.winMat, 0, 0x847c69);
          for (const a of [-2, 0, 2]) box(apron, 1.2, 0.22, 6, 0x465d6a, x + a, 2.6, z);
        }
    }
  }
  dynamic.push(navLights(g, lines, null, 0.8));
  mergeStatic(g, dynamic.filter(Boolean));
  scene.add(g);
  addRegionalTrees();
}
// A rolling grid of tree tiles follows the camera. A tile is regenerated
// only after leaving the view neighbourhood. The instance budget stays constant.
const regionTiles = new Map();
let regionTree,
  treeKey = '';
function addRegionalTrees() {
  regionTree = vegGeometry([
    [new THREE.CylinderGeometry(0.12, 0.24, 1.4, 4), 0x705140, 0, 0.7, 0],
    [new THREE.ConeGeometry(1.8, 3.5, 6), 0x345542, 0, 2.2, 0],
    [new THREE.ConeGeometry(1.4, 3.8, 6), 0x547651, 0, 3.5, 0],
  ]);
}
function updateTiles() {
  // Close tiles keep real tree sizes. At regional scales, use clusters
  // representing a patch of woodland with the same instancing budget.
  const lod = CFG.zoom >= 9 ? 1 : CFG.zoom >= 4.5 ? 2 : CFG.zoom >= 2 ? 4 : CFG.zoom >= 1 ? 8 : 16;
  const radius = settings.distance === 'ultra' ? 4 : settings.distance === 'far' ? 3 : 2;
  const size = 135 * lod,
    x0 = Math.floor(CAM_TGT.x / size),
    z0 = Math.floor(CAM_TGT.z / size);
  const key = x0 + ',' + z0 + TERRAIN.season + '/' + lod + '/' + radius;
  if (treeKey === key) return;
  treeKey = key;

  for (const tile of regionTiles.values()) tile.visible = false;
  for (let i = -radius; i <= radius; i++)
    for (let j = -radius; j <= radius; j++) {
      const x = x0 + i,
        z = z0 + j;
      const id = (((x % 9) + 9) % 9) * 9 + (((z % 9) + 9) % 9);
      let tile = regionTiles.get(id);
      if (!tile) {
        tile = new THREE.InstancedMesh(regionTree, VEG_MAT, 500);
        tile.castShadow = tile.receiveShadow = true;
        regionTiles.set(id, tile);
        scene.add(tile);
      }
      tile.visible = true;
      tile.castShadow = lod <= 2;
      const tileKey = x + ',' + z + TERRAIN.season + '/' + lod;
      if (tile.userData.key === tileKey) continue;
      tile.userData.key = tileKey;
      let seed = Math.abs(x * 6131 + z * 71713 + 725013) + 1;
      const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
      let count = 0;
      for (let n = 0; n < 1350 && count < 500; n++) {
        const px = (x + rnd()) * size,
          pz = (z + rnd()) * size;
        if (
          px * px + pz * pz < 170 ** 2 ||
          vnoise(px / 112, pz / 112, 125) * 0.72 + vnoise(px / 47, pz / 47, 128) * 0.28 < 0.53 ||
          regionalRoadOrField(px, pz)
        )
          continue;
        const s = (0.5 + rnd() * 1.16) * Math.pow(lod, 0.78);
        tile.setMatrixAt(
          count,
          _tm.compose(_tp.set(px, 0, pz), _tq.setFromAxisAngle(WUP_T, rnd() * TAU), _ts.setScalar(s)),
        );
        tile.setColorAt(
          count++,
          _tc.setScalar(0.67 + rnd() * 0.56).multiplyScalar(TERRAIN.season === 'winter' ? 1.6 : 1),
        );
      }
      tile.count = count;
      tile.instanceMatrix.needsUpdate = true;
      if (tile.instanceColor) tile.instanceColor.needsUpdate = true;
      tile.computeBoundingSphere();
    }
}
// Visible landmarks make long flights and different corners of the map legible.
// Each lake uses a single shoreline for tree rejection and all three colour bands.
const { lakes, ridges } = mapSim.terrain;
function shore(k, a) {
  return 0.84 + Math.sin(a * 3 + k) * 0.09 + Math.sin(a * 7 + k) * 0.055 + Math.cos(a * 11) * 0.045;
}
function inLake(x, z) {
  return lakes.some(([cx, cz, rx, rz], k) => {
    if (Math.abs(cx - x) > rx + 2 || Math.abs(cz - z) > rz + 2) return false;
    const u = (x - cx) / rx,
      v = (z - cz) / rz;
    return Math.hypot(u, v) < shore(k, Math.atan2(v, u)) + 0.06;
  });
}
function addLandmarks(g) {
  let seed = 574;
  const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (const [k, [cx, cz, rx, rz]] of lakes.entries()) {
    for (const [scale, y, color] of [
      [1, 0.001, 0xb5ad80],
      [0.94, 0.006, 0x649b9c],
      [0.8, 0.012, 0x467e89],
      [0.58, 0.018, 0x3e7080],
    ]) {
      const shape = new THREE.Shape();
      for (let n = 0; n < 80; n++) {
        const a = (TAU * n) / 80;
        const r = shore(k, a) * scale;
        const x = rx * Math.cos(a) * r,
          z = rz * Math.sin(a) * r;
        if (n === 0) shape.moveTo(x, -z);
        else shape.lineTo(x, -z);
      }
      shape.closePath();
      const surface = new THREE.Mesh(new THREE.ShapeGeometry(shape), M(color));
      surface.rotation.x = -Math.PI / 2;
      surface.position.set(cx, y, cz);
      surface.receiveShadow = true;
      g.add(surface);
    }
    for (let n = 0; n < 42; n++) {
      const x = (random() - 0.5) * rx,
        z = (random() - 0.5) * rz;
      box(g, 0.8 + random() * 3, 0.005, 0.09, 0x83a5ab, cx + x, 0.03, cz + z).castShadow = false;
    }
  }
  for (const [k, [cx, cz, rx, rz]] of ridges.entries())
    for (let j = 0; j < 80; j++) {
      const x = cx + (random() - 0.5) * rx * 1.75,
        z = cz + (random() - 0.5) * rz * 1.5;
      const a = 3 + random() * 8;
      const m = cyl(
        g,
        a * 0.37,
        a,
        2 + random() * 4,
        6,
        k < 2 ? [0x977158, 0xa38469, 0xba926d][j % 3] : [0x75765f, 0x767869, 0x898878][j % 3],
        x,
        0.52,
        z,
      );
      m.rotation.y = random() * 4;
      m.rotation.z = (random() - 0.5) * 0.3;
      m.scale.x = 1.6;
    }
  for (const [x, z] of mapSim.terrain.plots ?? []) {
    for (let j = 0; j < 6; j++) {
      const xx = x + (j % 3) * 15,
        zz = z + Math.floor(j / 3) * 24;
      slab(g, xx, zz, xx + 14, zz + 23, 0.014, [0x9d9958, 0xb0a563, 0x818b47, 0x889850][j % 4]);
      for (let k = 0; k < 7; k++)
        deckLine(g, xx + 1 + 2 * k, zz, xx + 1 + 2 * k, zz + 23, 0.22, 0x757e47, 0.02);
    }
  }
}
