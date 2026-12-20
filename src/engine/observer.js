// View-space picking uses the same projection as the labels, including merged
// static models, so no CPU ray casting through the forest or runway is needed.
const view = {
  focus: null,
  fixed: false,
  mode: 'observe',
  chosen: new Set(),
  order: null,
  radius: 180,
  radar: { show: false, side: 'all', base: 'all', radar: true, e3: true, air: false, ground: false },
  hover: null,
  point: new V3(),
  az: 121,
  el: 38,
  zoom: 70,
  overview: true,
  wide: false,
  base: 0,
};
const mapBounds = { w: mapSim.X * 2, h: mapSim.Z * 2 };
const screenVec = new V3(),
  pointers = new Map();
let overlay,
  ratio = 1,
  markers = [],
  hitAreas = [],
  lastTap = null,
  dragging = false;
const friendly = '#98dafa',
  healthy = '#93e8ac',
  amber = '#ffcf66',
  danger = '#ff8d7d';
function units() {
  const { s } = world;
  const list = [];
  for (const u of s.units) {
    if (u.mode === 'waiting' || u.gone) continue;
    const work = u.job || u.mode === 'return';
    const type = u.enemy ? 'enemy' : work ? 'crew' : u.kind;
    const sub =
      (u.enemy ? '来袭' : mapSim.fields[u.base].name) +
      ' · ' +
      (u.kind === 'air'
        ? mapSim.profile(u).name + (u.wing ? ' · 编队 ' + u.wing : '')
        : mapSim.labels[u.role]);
    const air = mapSim.airborne(u);
    const lift = mapSim.carrierType(u);
    list.push({
      id: 'u' + u.id,
      base: u.base,
      type,
      actor: u,
      name: work ? '工程队 ' + u.id : u.name,
      sub: lift ? mapSim.fields[u.base].name + ' · ' + mapSim.liftNames[lift] : sub,
      hidden: u.mode === 'cargo',
      status: world.status(u),
      p: u,
      hp:
        u.hp < (u.maxHp || 100) && !u.dead
          ? Math.max(0, Math.round((100 * u.hp) / (u.maxHp || 100)))
          : undefined,
      lost: u.dead,
      color: u.dead
        ? '#c38e78'
        : u.enemy
          ? danger
          : u.order || u.escort || u.lift || work
            ? amber
            : air || u.kind === 'air'
              ? friendly
              : healthy,
      air,
      launch: !u.dead && !u.enemy && !s.bases[u.base].occupied && mapSim.canLaunch(u),
      recover: !u.dead && !u.enemy && mapSim.canLand(u),
      label:
        !u.dead &&
        (u.enemy ||
          !!u.service ||
          !!u.waitFor ||
          !!u.manual ||
          !!u.track ||
          air ||
          !!u.lift ||
          !!work ||
          !!u.escort ||
          !!u.order ||
          u.mode === 'parking'),
      h: u.h,
    });
  }
  for (const p of [...s.sites, ...mapSim.sections.filter((r) => s.health[r.i] < 2)]) {
    const road = p.i !== undefined;
    const hp = road ? s.health[p.i] * 50 : Math.floor(p.hp);
    list.push({
      id: p.id,
      type: 'building',
      base: p.base ?? p.a,
      name: p.name,
      sub: road ? '区域道路' : mapSim.fields[p.base].name + ' · 设施',
      hp,
      status: s.jobs[p.id]
        ? '工程队已出动'
        : hp === 100
          ? p.kind === 'radar'
            ? '区域预警'
            : p.track
              ? '跟随中'
              : '正常'
          : '等待抢修',
      color: hp < 100 ? amber : healthy,
      label: hp < 100,
      p: road ? p.center : p,
    });
  }
  return list;
}
// Orthographic camera spans 6000 / zoom vertically. Leave room for HUD labels.
function chartZoom() {
  return Math.min(4890 / mapBounds.h, (5400 * innerWidth) / (mapBounds.w * innerHeight));
}
function wideView() {
  view.focus = null;
  view.fixed = false;
  view.overview = false;
  view.wide = true;
  view.az = 90;
  view.el = 78;
  view.point.set(0, 0, 0);
  view.zoom = chartZoom();
}
function overview(snap = false) {
  view.fixed = false;
  view.chosen.clear();
  view.order = null;
  view.wide = false;
  view.overview = true;
  view.focus = null;
  const b = mapSim.fields[view.base];
  view.point.set(b.x, 2, b.z + (view.base ? 0 : -17));
  view.az = view.base ? 120 : 109;
  view.el = view.base ? 38 : 41;
  view.zoom = view.base
    ? clamp((60 * innerWidth) / innerHeight / 1.72, 36, 68) * 1.65
    : clamp((15 * innerWidth) / innerHeight, 14, 22);
  const frame = mapSim.layout[view.base].view;
  if (frame) {
    const [x, z, zoom, az] = frame;
    view.point.set(b.x + x, 2, b.z + z);
    view.az = az;
    view.zoom = zoom * Math.min(1, innerWidth / innerHeight / 1.65);
  }
  if (snap) {
    CFG.zoom = view.zoom;
    CFG.camElev = view.el;
    camAz = view.az * DEG;
    CAM_TGT.copy(view.point);
    updateCamera();
    camera.updateMatrixWorld();
  }
}
function focusUnit(id) {
  if (id.startsWith('base:')) {
    view.base = Number(id.slice(5));
    overview();
    return;
  }
  let u = units().find((v) => v.id === id);
  if (u?.hidden) u = units().find((v) => v.id === 'u' + u.actor.carrier);
  if (!u) return;
  if (view.mode !== 'observe') {
    view.mode = 'observe';
    view.chosen.clear();
    view.order = null;
  }
  view.focus = u.id;
  view.fixed = false;
  view.transition = 0.55;
  view.overview = false;
  view.wide = false;
  if (!u.actor?.enemy && !u.actor?.order) view.base = u.base;
  view.el = 42;
  view.zoom = Math.max(
    u.type === 'crew' ? 250 : u.type === 'air' ? 154 : u.actor?.order ? 132 : 180,
    view.zoom,
  );
  view.point.copy(u.p);
}
function panMap(x, y) {
  const px = (x - 0.5) * mapBounds.w,
    pz = (y - 0.5) * mapBounds.h;
  let base = -1, nearest = 1060;
  mapSim.fields.forEach((b, i) => {
    const distance = Math.hypot(b.x - px, b.z - pz);
    if (distance < nearest) { base = i; nearest = distance; }
  });
  if (base >= 0) {
    view.base = base;
    overview();
    return;
  }
  view.overview = false;
  view.wide = false;
  view.focus = null;
  view.point.set(px, 1, pz);
  view.zoom = Math.max(45, view.zoom);
}
function zoomBy(factor) {
  view.overview = false;
  view.wide = false;
  if (view.el < 6 && view.zoom * factor < 60) view.el = 28;
  view.zoom = clamp(view.zoom * factor, chartZoom() * 0.75, 475);
}
function updateView(dt) {
  markers = units();
  if (view.chosen.size) {
    for (const id of view.chosen) {
      const u = world.byId.get(id);
      if (!u || u.gone || u.dead) view.chosen.delete(id);
    }
    if (!view.chosen.size) view.order = null;
  }
  const active = markers.find((m) => m.id === view.focus);
  if (view.focus && !active) overview();
  if (active?.hidden) view.focus = 'u' + active.actor.carrier;
  if (active) view.point.copy(active.p);

  if (view.fixed && active?.actor?.kind === 'air') view.az = active.actor.h / DEG + 180;
  else view.fixed = false;
  const f = 1 - Math.exp(-dt * 10);
  CFG.zoom = Math.exp(lerp(Math.log(CFG.zoom), Math.log(view.zoom), f));
  if (Math.abs(CFG.zoom - view.zoom) < view.zoom * 0.0001) CFG.zoom = view.zoom;
  CFG.camElev = lerp(CFG.camElev, view.el, f);
  camAz += angleWrap(view.az * DEG - camAz) * f;
  if (active && view.transition > 0) {
    view.transition = Math.max(0, view.transition - dt);
    CAM_TGT.lerp(view.point, Math.min(1, (dt * 6) / Math.max(0.05, view.transition)));
  } else if (active) CAM_TGT.copy(view.point);
  else CAM_TGT.lerp(view.point, f);
  if (camera.near > 0) {
    camera.near = -900;
    camera.far = 900;
  }
  updateCamera();
  eyeView();
  // The perspective blend moves the eye thousands of units back near 23°.
  // Fog distances are view-space depths, not distances from the focus.
  const depth = view.nearView ? camera.position.distanceTo(CAM_TGT) : CAM_D;
  const weather = WEATHER.fog ** 2;
  const span = Math.max(48, camera.top * 2);
  const farView = 1 - smoothstep(10, 36, CFG.zoom);
  scene.fog.near = depth - lerp(12, span * 0.32, weather) + farView * 50000;
  scene.fog.far = depth + lerp(Math.max(260, span * 2.5), span * 1.4, weather) + farView * 75000;
  camera.updateMatrixWorld();
}
function moveMap(dx, dy) {
  view.wide = false;
  view.focus = null;
  view.fixed = false;
  view.overview = false;
  const a = camAz,
    h = dy / Math.max(0.16, Math.abs(Math.sin(CFG.camElev * DEG))),
    p = view.point;
  p.x = clamp(p.x - (dx * Math.sin(a) + h * Math.cos(a)) / ENV.ppu, -mapSim.X, mapSim.X);
  p.z = clamp(p.z + (dx * Math.cos(a) - h * Math.sin(a)) / ENV.ppu, -mapSim.Z, mapSim.Z);
  p.y = lerp(p.y, 1, 0.18);
}
function pickPoint(x, y, kind = null) {
  let nearest = null,
    dist = Infinity;
  for (const h of hitAreas) {
    if (kind === 'unit' ? !h.kind : kind && h.kind !== kind) continue;
    const d = Math.hypot(x - h.x, y - h.y);
    if (h.rect && x >= h.rect[0] && x <= h.rect[2] && y >= h.rect[1] && y <= h.rect[3]) return h.id;
    if (d < h.r && d < dist) {
      dist = d;
      nearest = h.id;
    }
  }
  return nearest;
}
function enableControls(canvas) {
  const pos = (e) => ({ x: e.clientX, y: e.clientY });
  const pair = () => {
    const [a, b] = pointers.values();
    return { d: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(b.y - a.y, b.x - a.x) };
  };
  canvas.oncontextmenu = (e) => e.preventDefault();
  canvas.onwheel = (e) => {
    e.preventDefault();
    zoomBy(Math.exp(-clamp(e.deltaY, -180, 180) * 0.0036));
  };
  canvas.onpointerdown = (e) => {
    canvas.setPointerCapture(e.pointerId);
    pointers.set(e.pointerId, pos(e));
    lastTap = pos(e);
    if (pointers.size > 1) boxSelect = null;
    else if (view.mode !== 'observe' && e.button === 0 && !e.altKey && !view.order)
      boxSelect = { ...lastTap, end: lastTap };
    dragging = pointers.size > 1;
  };
  canvas.onpointermove = (e) => {
    const { x, y } = pos(e),
      old = pointers.get(e.pointerId);
    if (!old) {
      view.hover = pickPoint(x, y, view.mode === 'observe' || view.order ? null : view.mode);
      canvas.style.cursor = view.hover ? 'pointer' : 'grab';
      return;
    }
    const two = pointers.size === 2,
      prev = two && pair();
    pointers.set(e.pointerId, { x, y });
    if (!dragging && Math.hypot(lastTap.x - x, lastTap.y - y) < 4) return;
    dragging = true;
    view.hover = null;
    view.overview = false;
    canvas.style.cursor = 'grabbing';
    if (boxSelect) {
      boxSelect.end = { x, y };
      dirtyView = true;
      return;
    }
    if (two) {
      const curr = pair();
      zoomBy(curr.d / Math.max(1, prev.d));
      view.az += angleWrap(curr.angle - prev.angle) / DEG;
    } else if (e.buttons === 2 || e.shiftKey) {
      view.fixed = false;
      view.az += (x - old.x) * 0.32;
      view.el = clamp(view.el - (y - old.y) * 0.24, view.zoom > 55 ? -55 : 6, 87);
    } else moveMap(x - old.x, y - old.y);
  };
  canvas.onpointerup = (e) => {
    pointers.delete(e.pointerId);
    canvas.style.cursor = 'grab';
    if (e.button === 0 && view.mode !== 'observe' && (boxSelect || view.order)) {
      const { x, y } = pos(e);
      if (view.order) {
        if (!dragging) {
          const id = pickPoint(x, y, 'unit');
          const p = groundPoint(x, y);
          if ((view.order === 'move' || view.order === 'patrol') && !p)
            world.log('请在地面上选择位置', 'warn', true);
          else if (mapSim.issue(world, [...view.chosen], view.order, p, Number(id?.slice(1))))
            view.order = null;
        }
      } else {
        const ids = dragging
          ? hitAreas
              .filter(
                (h) =>
                  h.kind === view.mode &&
                  (h.x - x) * (h.x - boxSelect.x) <= 0 &&
                  (h.y - y) * (h.y - boxSelect.y) <= 0,
              )
              .map((h) => h.id)
          : [pickPoint(x, y, view.mode)];
        if (!e.shiftKey && !e.ctrlKey && !e.metaKey) view.chosen.clear();
        for (const id of ids)
          if (id) {
            const k = Number(id.slice(1));
            if (!dragging && view.chosen.has(k)) view.chosen.delete(k);
            else view.chosen.add(k);
          }
      }
      boxSelect = null;
      dirtyView = true;
      publish();
      return;
    }
    if (!dragging && e.button === 0) {
      const id = pickPoint(e.clientX, e.clientY);
      if (id) focusUnit(id);
      else view.focus = null;
      publish();
    }
  };
  canvas.onpointercancel = (e) => {
    boxSelect = null;
    pointers.delete(e.pointerId);
  };
  canvas.onpointerleave = () => {
    view.hover = null;
  };
}
// Reserve the visible HUD rectangles once per UI update. Suppress names at a
// screen edge or behind controls, leaving the projected unit itself selectable.
let hudRects = [];
function measureHud() {
  hudRects = [...document.querySelectorAll('.hud .panel,.alerts button,.compass')]
    .map((el) => el.getBoundingClientRect())
    .filter((r) => r.width && r.height);
}
function paintMarkers() {
  const ctx = overlay;
  ctx.clearRect(0, 0, innerWidth, innerHeight);
  hitAreas = [];
  if (CFG.zoom < modelLimit()) paintTheater(ctx);
  drawOrders(ctx);
  if (CFG.zoom >= modelLimit()) {
    for (const r of mapSim.sections) {
      const hp = world.s.health[r.i];
      if (hp === 2) continue;
      ctx.beginPath();
      for (const p of r.pts) {
        const v = screenVec.set(p.x, 0.08, p.z).project(camera);
        ctx.lineTo(((v.x + 1) * innerWidth) / 2, ((1 - v.y) * innerHeight) / 2);
      }
      ctx.strokeStyle = hp === 0 ? '#f57556c0' : '#ffbe51a6';
      ctx.lineWidth = clamp(1.2 * ENV.ppu, 2, 6);
      ctx.setLineDash([8, 6]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
  const used = [];
  const arrows = CFG.zoom < 5;
  const drawSymbol = (u, x, y, h) => {
    h.symbol = true;
    ctx.fillStyle = u.color;
    ctx.strokeStyle = '#14232e';
    ctx.lineWidth = 1.6;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate((u.h || 0) - camAz + Math.PI / 2);
    ctx.beginPath();
    if (u.air) {
      ctx.moveTo(7, 0);
      ctx.lineTo(-5, -4.5);
      ctx.lineTo(-3, 0);
      ctx.lineTo(-5, 4.5);
      ctx.closePath();
    } else ctx.rect(-4, -4, 8, 8);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  };
  for (const u of markers) {
    if (u.hidden || (CFG.zoom < modelLimit() && (!u.actor || (!u.label && u.actor.kind !== view.mode))))
      continue;
    const n = screenVec.copy(u.p).project(camera);
    if (Math.abs(n.x) > 1.05 || Math.abs(n.y) > 1.05 || Math.abs(n.z) > 1) continue;
    const x = Math.round(((1 + n.x) * innerWidth) / 2),
      y = Math.round(((1 - n.y) * innerHeight) / 2);
    const active = view.focus === u.id || view.chosen.has(u.actor?.id),
      hover = view.hover === u.id;
    const h = {
      x,
      y,
      id: u.id,
      kind: !u.lost && u.actor?.kind,
      r: clamp(ENV.ppu * (u.type === 'building' ? 2 : u.type === 'crew' ? 0.8 : 1.4), 15, 58),
    };
    hitAreas.push(h);
    if (arrows && u.actor && (u.label || view.mode === u.actor.kind)) drawSymbol(u, x, y, h);
    if (uiHidden || (arrows && !active && !hover)) continue;
    if (active || hover) {
      ctx.strokeStyle = u.color;
      ctx.lineWidth = 2;
      const r = clamp(h.r + 3, 15, 60);
      for (let a = 0; a < 4; a++) {
        const sx = a % 2 ? -1 : 1,
          sy = a < 2 ? -1 : 1;
        ctx.beginPath();
        ctx.moveTo(x + sx * r, y + sy * (r - 8));
        ctx.lineTo(x + sx * r, y + sy * r);
        ctx.lineTo(x + sx * (r - 8), y + sy * r);
        ctx.stroke();
      }
    }
    if (!active && !hover && (!settings.labels || !u.label)) continue;
    if (view.chosen.size > 8 && active && !hover && view.focus !== u.id) continue;
    const text =
      u.type === 'building' ? u.name + ' ' + Math.floor(u.hp) + '%' : u.lost ? u.name + ' 损失' : u.name;
    ctx.font = 'bold 11px "Segoe UI", "Microsoft YaHei", sans-serif';
    const w = Math.ceil(ctx.measureText(text).width) + 25;
    // Prefer a free label position. In dense groups or under HUD panels
    // retain the arrow until a label really can be painted.
    let lx, ly;
    const offset = active ? Math.max(h.r + 34, CFG.zoom * 0.32) : 41;
    for (const dy of [-offset, offset - 20, -offset - 28, offset + 8]) {
      for (const left of [x + 15, x - 15 - w]) {
        const top = y + dy;
        if (left < 3 || left + w > innerWidth - 3 || top < 3 || top + 21 > innerHeight - 3) continue;
        if (
          hudRects.some(
            (r) => left + w + 4 > r.left && left - 4 < r.right && top + 24 > r.top && top - 3 < r.bottom,
          )
        )
          continue;
        if (used.some(([px, py, pw]) => Math.abs(top - py) < 25 && left < px + pw + 5 && left + w + 5 > px))
          continue;
        lx = left;
        ly = top;
        break;
      }
      if (lx != null) break;
    }
    if (lx == null) {
      if (!arrows && u.label && u.actor) drawSymbol(u, x, y, h);
      continue;
    }
    h.rect = [lx, ly, lx + w, ly + 21];
    used.push([lx, ly, w]);
    ctx.strokeStyle = u.color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    const signY = ly < y ? -1 : 1;
    ctx.moveTo(x, y + signY * 6);
    ctx.lineTo(x, y + signY * 12);
    ctx.lineTo(lx > x ? lx + 5 : lx + w - 5, ly + (ly < y ? 20 : 1));
    ctx.stroke();
    ctx.fillStyle = 'rgba(11,23,29,.83)';
    ctx.beginPath();
    ctx.roundRect(lx, ly, w, 21, 4);
    ctx.fill();
    ctx.fillStyle = u.color;
    ctx.beginPath();
    ctx.arc(lx + 9, ly + 10.5, 3, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#f4f8f9';
    ctx.fillText(text, lx + 17, ly + 14);
  }
  if (boxSelect && !uiHidden) {
    const { x, y, end } = boxSelect;
    ctx.fillStyle = '#81d6fa24';
    ctx.strokeStyle = friendly;
    ctx.lineWidth = 1.25;
    ctx.fillRect(x, y, end.x - x, end.y - y);
    ctx.strokeRect(x, y, end.x - x, end.y - y);
  }
}
function paintMap() {
  const map = document.getElementById('map');
  if (!map || uiHidden) return;
  const ctx = map.getContext('2d'),
    { w, h } = mapBounds,
    size = w / 36000;
  ctx.setTransform(map.width / w, 0, 0, map.height / h, map.width / 2, map.height / 2);
  ctx.fillStyle = '#16272b';
  ctx.fillRect(-w / 2, -h / 2, w, h);
  const path = (pts, col, line, fill) => {
    ctx.beginPath();
    for (const p of pts) ctx.lineTo(p[0], p[1]);
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    ctx.strokeStyle = col;
    ctx.lineWidth = line;
    ctx.stroke();
  };
  ctx.setTransform(map.width / 1200, 0, 0, map.height / 840, map.width / 2, map.height / 2);
  for (let i = -600; i <= 600; i += 100) {
    path(
      [
        [i, -420],
        [i, 420],
      ],
      '#2a3c40',
      2,
    );
    path(
      [
        [-600, i],
        [600, i],
      ],
      '#2a3c40',
      2,
    );
  }
  ctx.setTransform(map.width / w, 0, 0, map.height / h, map.width / 2, map.height / 2);
  for (const r of mapSim.sections)
    path(
      r.pts.map((p) => [p.x, p.z]),
      ['#ff755c', '#f0b65c', '#687c73'][world.s.health[r.i]],
      105 * size,
    );
  for (const [i, b] of mapSim.fields.entries()) {
    ctx.save();
    ctx.translate(b.x, b.z);
    ctx.scale(15 * size, 15 * size);
    ctx.translate(-b.x, -b.z);
    ctx.fillStyle = '#152c35';
    ctx.fillRect(b.x - 65, b.z - 43, 130, 86);
    ctx.strokeStyle = i === view.base ? amber : healthy;
    ctx.lineWidth = 6;
    ctx.strokeRect(b.x - 65, b.z - 43, 130, 86);
    ctx.fillStyle = 'white';
    ctx.font = 'bold 55px sans-serif';
    ctx.fillText(b.code, b.x - 31, b.z + 17);
    ctx.restore();
  }
  if (CFG.zoom > modelLimit()) {
    const corners = SCREEN_CORNERS.map(([x, y]) => {
      const p = screenGround(x, y, 0);
      return [p.x, p.z];
    });
    path([...corners, corners[0]], '#ffda7f', 96 * size, '#ffe39214');
    ctx.strokeStyle = amber;
    ctx.lineWidth = 64 * size;
    ctx.beginPath();
    ctx.arc(CAM_TGT.x, CAM_TGT.z, 460 * size, 0, TAU);
    ctx.stroke();
  }
  for (const m of markers) {
    if (!m.actor || m.hidden || !m.label || m.lost) continue;
    const { x, z } = m.p;
    ctx.fillStyle = m.color;
    if (m.air) {
      ctx.save();
      ctx.translate(x, z);
      ctx.scale(14 * size, 14 * size);
      ctx.rotate(m.h);
      ctx.beginPath();
      ctx.moveTo(18, 0);
      ctx.lineTo(-9, -10);
      ctx.lineTo(-9, 10);
      ctx.fill();
      ctx.restore();
    } else ctx.fillRect(x - 123 * size, z - 123 * size, 246 * size, 246 * size);
  }
}

// Cache a relief chart for continental zooms. The camera projection, positions
// and routes remain identical to the local 3D view.
let relief;
function drawRelief() {
  const c = document.createElement('canvas'),
    w = (c.width = 1800),
    h = (c.height = 1260);
  const ctx = c.getContext('2d'),
    pixels = ctx.createImageData(w, h),
    a = pixels.data;
  const grid = new Float32Array(256 * 256);
  let seed = 108;
  for (let i = 0; i < grid.length; i++) grid[i] = (seed = (seed * 16807) % 2147483647) / 2147483647;
  function noise(x, z) {
    const i = Math.floor(x),
      j = Math.floor(z),
      u = x - i,
      v = z - j;
    const rx = u * u * (3 - 2 * u),
      ry = v * v * (3 - 2 * v);
    const p = i & 255,
      q = (i + 1) & 255,
      s = (j & 255) * 256,
      t = ((j + 1) & 255) * 256;
    return lerp(lerp(grid[s + p], grid[s + q], rx), lerp(grid[t + p], grid[t + q], rx), ry);
  }
  const row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    let prev = 0.4;
    for (let x = 0; x < w; x++) {
      const u = x * 0.0053,
        v = y * 0.0053;
      const dx = noise(u, v),
        dz = noise(v, u + 12);
      const g =
        noise(u + dz, v + dx) * 0.5 +
        noise(2 * u + dx, 2 * v + dz) * 0.27 +
        noise(5 * u + dz, 5 * v + dx) * 0.13 +
        noise(u * 13, v * 13) * 0.06 +
        noise(u * 27, v * 27) * 0.04;
      const grain = noise(x * 0.71, y * 0.71);
      const k = clamp((g - 0.32) * 2.5, 0, 1);
      const slope = clamp((row[x] + prev - 2 * g) * 1400, -38, 38) * k;
      row[x] = g;
      prev = g;
      const contour = (g * 22) % 1 < 0.055 ? -7 : 0;
      const shade = slope + grain * 9 + contour;
      const ridge = clamp((g - 0.53) * 4.5, 0, 1);
      const i = (y * w + x) * 4;
      if (g < 0.254) {
        a[i] = 29 + g * 28;
        a[i + 1] = 65 + g * 97;
        a[i + 2] = 78 + g * 114;
      } else {
        a[i] = 56 + 32 * k + ridge * 66 + shade;
        a[i + 1] = 90 + 21 * k + ridge * 38 + shade;
        a[i + 2] = 79 + 10 * k + ridge * 42 + shade;
      }
      a[i + 3] = 255;
    }
  }
  ctx.putImageData(pixels, 0, 0);
  return c;
}
function paintTheater(ctx) {
  const project = (x, z) => {
    const p = screenVec.set(x, 0, z).project(camera);
    return [(1 + p.x) * innerWidth * 0.5, (1 - p.y) * innerHeight * 0.5];
  };
  const { X, Z } = mapSim;
  const boundary = [
    [-X, -Z],
    [X, -Z],
    [X, Z],
    [-X, Z],
  ];
  ctx.save();
  ctx.beginPath();
  for (const p of boundary) ctx.lineTo(...project(...p));
  ctx.closePath();
  ctx.strokeStyle = '#d7dba991';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.rect(0, 0, innerWidth, innerHeight);
  ctx.fillStyle = CFG.zoom <= sceneLimit() ? '#101f23' : 'rgba(12,24,29,.94)';
  ctx.fill('evenodd');
  ctx.beginPath();
  for (const p of boundary) ctx.lineTo(...project(...p));
  ctx.closePath();
  ctx.clip();
  if (CFG.zoom < modelLimit()) {
    relief ??= drawRelief();
    const [x, y] = project(-X, -Z),
      [rx, ry] = project(X, -Z),
      [bx, by] = project(-X, Z);
    ctx.save();
    ctx.transform(
      (rx - x) / relief.width,
      (ry - y) / relief.width,
      (bx - x) / relief.height,
      (by - y) / relief.height,
      x,
      y,
    );
    ctx.globalAlpha = clamp((modelLimit() - CFG.zoom) / (modelLimit() - sceneLimit()), 0, 1);
    ctx.drawImage(relief, 0, 0);
    ctx.restore();
  }
  ctx.fillStyle = 'rgba(16,34,41,.16)';
  ctx.fill();
  ctx.strokeStyle = '#f4ffe421';
  ctx.lineWidth = 0.8;
  ctx.beginPath();
  const step = CFG.zoom < 1 ? 2000 : CFG.zoom < 5 ? 500 : 100;
  for (let i = -X; i <= X; i += step) {
    ctx.moveTo(...project(i, -Z));
    ctx.lineTo(...project(i, Z));
    ctx.moveTo(...project(-X, i));
    ctx.lineTo(...project(X, i));
  }
  ctx.stroke();
  for (const r of mapSim.sections) {
    ctx.beginPath();
    for (const p of r.pts) ctx.lineTo(...project(p.x, p.z));
    ctx.lineWidth = world.s.health[r.i] === 2 ? 1.6 : 2.4;
    ctx.strokeStyle = ['#ff7761', '#ffd368', '#eee5c391'][world.s.health[r.i]];
    ctx.stroke();
    if (world.s.health[r.i] < 2) {
      const [x, y] = project(r.center.x, r.center.z);
      ctx.fillStyle = danger;
      ctx.fillRect(x - 5, y - 5, 10, 10);
      hitAreas.push({ x, y, r: 13, id: r.id });
    }
  }
  const wings = new Set();
  if (settings.labels)
    for (const m of markers) {
      const u = m.actor;
      if (u?.lift && !u.dead) {
        const { leg, from, base } = u.lift;
        const dest = mapSim.fields[[from, base, u.base][leg]];
        ctx.beginPath();
        ctx.moveTo(...project(u.x, u.z));
        ctx.lineTo(...project(dest.x, dest.z));
        ctx.strokeStyle = amber;
        ctx.lineWidth = 1.5;
        ctx.setLineDash([6, 5]);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (
        !u ||
        u.dead ||
        u.enemy ||
        u.mode !== 'flight' ||
        !u.tour ||
        u.manual ||
        u.receiver ||
        u.refuel ||
        u.assignment ||
        u.cover != null ||
        u.contact ||
        u.back ||
        wings.has(u.wing)
      )
        continue;
      wings.add(u.wing);
      let [x, y] = project(u.x, u.z);
      for (let j = u.leg; j < u.tour.length; j++) {
        const z = mapSim.zones[u.tour[j]];
        const [px, py] = project(z.x, z.z);
        ctx.setLineDash([5, 6]);
        ctx.strokeStyle = j === u.leg ? '#ace6ffdf' : '#b9e6ff69';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(px, py);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.strokeRect(px - 2, py - 2, 4, 4);
        if (j === u.leg && innerWidth > 670) {
          ctx.fillStyle = '#deedfa';
          ctx.font = 'bold 11px sans-serif';
          ctx.fillText(z.name, px + 6, py - 6);
        }
        x = px;
        y = py;
      }
    }
  ctx.restore();
  for (const [i, b] of mapSim.fields.entries()) {
    const [x, y] = project(b.x, b.z);
    const small = innerWidth < 680;
    const state = world.s.bases[i],
      col = state.level > 1 ? danger : i === view.base ? amber : healthy;
    const name = b.name + (state.occupied ? ' · 沦陷' : small ? '' : ' · ' + mapSim.levels[state.level].name);
    const w = small ? 44 : 92,
      h = small ? 22 : 26,
      l = x - w / 2,
      t = y + (i > 2 ? -h - 12 : 13);
    ctx.fillStyle = 'rgba(11,24,30,.90)';
    ctx.beginPath();
    ctx.roundRect(l, t, w, h, 5);
    ctx.fill();
    ctx.fillStyle = col;
    ctx.font = 'bold 12px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(name, x, t + h * 0.5 + 4);
    ctx.textAlign = 'start';
    ctx.beginPath();
    ctx.arc(x, y, i === 0 ? 6 : 4, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = '#0d2229';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    hitAreas.push({ x, y, id: 'base:' + i, r: 12, rect: [l, t, l + w, t + h] });
  }
}

let boxSelect = null;
const streetLens = new THREE.PerspectiveCamera();
// A long lens approaches the map projection at the transition. Close to
// the horizon the camera pivots at eye height, never under the terrain.
function eyeView() {
  const k = clamp((23 - CFG.camElev) / 17, 0, 1);
  view.nearView = k > 0;
  if (!view.nearView) return;
  const eye = streetLens;
  const d = camera.top / (0.61 * Math.max(0.004, k * k * (3 - 2 * k)));
  const el = CFG.camElev * DEG;
  const axis = new V3(Math.cos(el) * Math.cos(camAz), Math.sin(el), Math.cos(el) * Math.sin(camAz));
  camera.position.copy(CAM_TGT).addScaledVector(axis, d);
  camera.position.y = Math.max(1.45, CAM_TGT.y + 0.65, camera.position.y);
  camera.lookAt(camera.position.clone().sub(axis));
  eye.fov = (2 * Math.atan2(camera.top, d)) / DEG;
  eye.aspect = innerWidth / innerHeight;
  // Protect sub-centimetre pavement layers at long lens distances.
  eye.near = camera.near = Math.max(
    0.12,
    d - Math.max(camera.top * 6, 80),
    Math.min(d * 0.12, camera.position.y * 0.55),
  );
  eye.far = camera.far = d + Math.max(1600, camera.top * 7);
  eye.coordinateSystem = camera.coordinateSystem;
  eye.updateProjectionMatrix();
  camera.projectionMatrix.copy(eye.projectionMatrix);
  camera.projectionMatrixInverse.copy(eye.projectionMatrixInverse);
}
function groundPoint(x, y) {
  const a = new V3((x * 2) / innerWidth - 1, 1 - (y * 2) / innerHeight, 0.2),
    b = a.clone();
  a.unproject(camera);
  b.z = 0.8;
  b.unproject(camera);
  b.sub(a);
  if (b.y >= -0.000001) return null;
  a.addScaledVector(b, -a.y / b.y);
  return { x: a.x, z: a.z, radius: view.radius };
}
function projectPixel(p) {
  const a = screenVec.set(p.x, p.y || 0, p.z).project(camera);
  return [(1 + a.x) * innerWidth * 0.5, (1 - a.y) * innerHeight * 0.5];
}
function drawOrders(ctx) {
  if (uiHidden) return;
  const radar = view.radar;
  ctx.save();
  if (radar.show && !view.nearView) {
    const angle = Math.abs(Math.sin(CFG.camElev * DEG));
    for (const enemy of [false, true])
      for (const type of ['radar', 'e3', 'air', 'ground']) {
        if (!radar[type] || (radar.side !== 'all' && (radar.side === 'enemy') !== enemy)) continue;
        const color = enemy ? danger : type === 'radar' ? healthy : type === 'e3' ? amber : friendly;
        ctx.beginPath();
        for (const m of markers) {
          const u = m.actor || m.p;
          if (
            !!u.enemy !== enemy ||
            (radar.base !== 'all' && +radar.base !== u.base) ||
            (u.role === 'e3' ? 'e3' : u.kind) !== type
          )
            continue;
          const rx = mapSim.coverage(u) * ENV.ppu,
            ry = rx * angle;
          if (!rx) continue;
          const [x, y] = projectPixel({ x: u.x, z: u.z });
          if (x + rx < 0 || y + ry < 0 || x - rx > innerWidth || y - ry > innerHeight) continue;
          ctx.moveTo(x + rx, y);
          ctx.ellipse(x, y, rx, ry, 0, 0, TAU);
        }
        ctx.fillStyle = color + '12';
        ctx.strokeStyle = color + '9a';
        ctx.lineWidth = 1.2;
        ctx.setLineDash(type === 'radar' ? [] : [5, 4]);
        ctx.fill();
        ctx.stroke();
      }
  }
  ctx.setLineDash([5, 4]);
  ctx.lineWidth = 1.4;
  for (const m of markers) {
    const u = m.actor;
    if (!u || u.dead || !(view.chosen.has(u.id) || view.focus === m.id)) continue;
    const dest =
      u.manual?.to ||
      world.byId.get(u.rival || u.track || u.service?.unit || u.service?.driver) ||
      world.s.sites.find((p) => p.id === (u.service?.bay || u.job)) ||
      (u.order || u.back || u.leaving
        ? u.leaving
          ? mapSim.nodes[u.entry]
          : mapSim.fields[u.dest ?? u.base]
        : u.mode === 'flight'
          ? mapSim.zones[u.zone]
          : null);
    if (!dest || view.nearView) continue;
    const [x, y] = projectPixel(dest);
    ctx.strokeStyle = m.color;
    ctx.beginPath();
    ctx.moveTo(...projectPixel(u));
    if (u.path?.length && !u.manual)
      for (const [px, pz] of u.path) ctx.lineTo(...projectPixel({ x: px, z: pz }));
    ctx.lineTo(x, y);
    ctx.stroke();
    const r = u.manual?.action === 'patrol' ? u.manual.radius * ENV.ppu : 6;
    ctx.beginPath();
    ctx.ellipse(x, y, r, Math.max(4, r * Math.sin(CFG.camElev * DEG)), 0, 0, TAU);
    ctx.stroke();
  }
  ctx.restore();
}
