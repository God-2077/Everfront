let publishState,
  uiHidden = false,
  envTimer = 0,
  statusDue = 0,
  sceneRatio = 1;
const pixelBudget = () =>
  Math.min(devicePixelRatio || 1, 1.5, Math.sqrt(2700000 / (innerWidth * innerHeight)));
function resize() {
  dirtyView = true;
  ratio = Math.min(2, devicePixelRatio || 1);
  sceneRatio =
    settings.quality === 'ultra'
      ? Math.min(
          2.5,
          Math.max(1.75, (devicePixelRatio || 1) * 1.4),
          Math.sqrt(18000000 / (innerWidth * innerHeight)),
        )
      : settings.quality === 'low'
        ? 0.72
        : settings.quality === 'high'
          ? Math.min(2, Math.max(1.15, devicePixelRatio || 1))
          : pixelBudget();
  renderer.setPixelRatio(sceneRatio);
  renderer.setSize(innerWidth, innerHeight, false);
  const layer = document.getElementById('markers');
  layer.width = innerWidth * ratio;
  layer.height = innerHeight * ratio;
  overlay = layer.getContext('2d');
  overlay.scale(ratio, ratio);
  if (view.wide) wideView();
  else if (view.overview) overview(true);
  else updateCamera();
}
function advance(dt) {
  world.step(dt);
  T = world.s.t;
}
function simulate(dt) {
  const steps = Math.ceil(dt / 0.05);
  for (let i = 0; i < steps; i++) advance(dt / steps);
  daySeconds = worldSeconds();
  day = 1 + Math.floor((33360 + T * 8) / 86400);
  applyLight();
  // Only visible updates incur particle and animation costs.
  const el = Math.min(dt, 0.3);
  updateSite(el);
  // A time-lapse frame can span an entire flash. Keep a few frames of
  // animation visible without changing the simulation clock.
  const clipTime = Math.min(el, 0.09);
  syncEffects(clipTime);
  FX.tracers.update(clipTime);
  FX.flash.update(clipTime);
  FX.smoke.update(clipTime, ENV.smokeTint, camera);
  FX.lights.update(clipTime, 0.6 + ENV.night * 0.8);
  FX.fire.update(clipTime);
  WEATHER.update(el);
  TERRAIN.update(el);
  if ((envTimer -= dt) <= 0) {
    envTimer = 2;
    updateEnvironment();
  }
  if ((saveTimer -= dt) <= 0) {
    saveTimer = 5;
    checkpoint();
  }
}
function draw(el) {
  updateView(el);
  const reach = Math.max(900, Math.min(110000, camera.top * 5));
  if (!view.nearView && (camera.near > 0 || Math.abs(camera.far - reach) > reach * 0.12)) {
    camera.near = -reach;
    camera.far = reach;
    camera.updateProjectionMatrix();
  }
  // The chart covers every pixel at this scale. Avoid drawing a full
  // 3D shadow and lighting pass underneath its opaque background.
  if (CFG.zoom <= sceneLimit()) {
    if (actors.size || [...distantActors.values()].some((b) => b.visible)) syncActors(0);
    paintMarkers();
    return;
  }
  sunLight.position.sub(sunLight.target.position).add(CAM_TGT);
  sunLight.target.position.copy(CAM_TGT);
  updateTiles();
  syncActors(paused ? 0 : el * simRate());
  if (!paused) wakes.sample();
  updateLights();
  flutter();
  wakes.draw();
  renderFrame();
  paintMarkers();
}
let adjustAt = 0,
  dirtyView = true,
  hoverDrawn,
  lastDraw = 0;
function viewIsMoving() {
  return (
    Math.abs(CFG.zoom - view.zoom) > 0.02 ||
    Math.abs(CFG.camElev - view.el) > 0.01 ||
    Math.abs(angleWrap(camAz - view.az * DEG)) > 0.0001 ||
    CAM_TGT.distanceToSquared(view.point) > 0.00002
  );
}
function run(ms) {
  if (document.hidden) {
    lastMs = 0;
    requestAnimationFrame(run);
    return;
  }
  const gap = lastMs ? ms - lastMs : 16.7;
  lastMs = ms;
  const el = clamp(gap / 1000, 0, 0.25);
  if (gap > 0 && gap < 500) frameAvg = frameAvg ? frameAvg * 0.95 + gap * 0.05 : gap;
  if (!paused) simulate(el * simRate());
  if (!paused || dirtyView || view.hover !== hoverDrawn || viewIsMoving() || ms - lastDraw > 450) {
    draw(el);
    dirtyView = false;
    hoverDrawn = view.hover;
    lastDraw = ms;
  }
  if (ms >= statusDue) {
    publish();
    statusDue = ms + 200;
  }
  if (settings.quality === 'auto' && ms > adjustAt && !paused) {
    const max = pixelBudget();
    const next = clamp(
      sceneRatio + (frameAvg > 35 ? -0.12 : frameAvg < 18 ? 0.06 : 0),
      Math.min(max, 0.66),
      max,
    );
    if (Math.abs(next - sceneRatio) > 0.035) {
      sceneRatio = next;
      renderer.setPixelRatio(next);
    }
    adjustAt = ms + 4000;
  }
  requestAnimationFrame(run);
}
function baseSummary(b, i) {
  const attached = (kind) =>
    world.assigned(i, kind).filter((u) => !u.external && (!u.order || u.dest != null));
  const air = attached('air'),
    ground = attached('ground');
  const counts = (fn) => ({ air: fn('air'), ground: fn('ground') });
  return {
    level: b.level,
    occupied: !!b.occupied,
    control: Math.round(b.control),
    relief: b.relief,
    recovery: b.recovery || '等待外援',
    fuel: Math.floor(b.fuel),
    ammo: Math.floor(b.ammo),
    depots: world.s.sites
      .filter((p) => p.base === i && ['shop', 'fuel', 'store'].includes(p.kind))
      .map((p) => ({ name: p.name, hp: Math.floor(p.hp) })),
    staff: world.s.units.filter((u) => u.staff && !u.dead && u.base === i).length,
    repairs: [...air, ...ground].filter((u) => ['shop', 'maint', 'hangar'].includes(u.waitFor)).length,
    supplies: [...air, ...ground].filter((u) => ['ammo', 'fueler'].includes(u.waitFor)).length,
    trapped: b.trapped || 0,
    assigned: air.filter((u) => u.assignment).length,
    forming: air.filter((u) => u.assignment && !u.contact).length,
    unassigned: air.filter(
      (u) =>
        (u.fast || u.strike) && !u.assignment && !u.order && !u.lift && (u.cover == null || u.cover === i),
    ).length,
    supporting: world.s.units.filter(
      (u) =>
        !u.dead &&
        !u.enemy &&
        !u.back &&
        u.base !== i &&
        (u.cover === i || world.s.raids.some((r) => r.target === i && u.assignment === r.id)),
    ).length,
    open: world.operable(i),
    lift: ['plane', 'heli'].map((type) => world.carrier(view.base, i, type)?.id ?? null),
    floor: b.floor,
    threat: b.threat,
    ...mapSim.levels[b.level],
    name: mapSim.fields[i].name,
    levelName: b.occupied ? '沦陷' : mapSim.levels[b.level].name,
    air: air.length,
    groundCount: ground.length,
    airborne: air.filter(mapSim.airborne).length,
    wings: new Set(air.filter((u) => u.wing && !u.back).map((u) => u.wing)).size,
    standby: air.filter((u) => u.mode === 'parked' && u.standby).length,
    radar: Math.round(world.s.sites.find((p) => p.kind === 'radar' && p.base === i)?.hp || 0),
    flak: ground.filter((u) => u.role === 'flak').length,
    watch: air.filter((u) => u.role === 'e3' && u.mode === 'flight').length,
    engineers: ground.filter((u) => u.role === 'engineer').length,
    reserves: ground.filter((u) => u.reserve).length,
    room: counts((k) => world.room(i, k, true)),
    transferRoom: counts((k) => world.vacant(i, k).length),
    available: counts((k) => mapSim.exportable(world, i, k).length),
    eta: counts((k) => world.eta(i, k)),
  };
}
function raidStatus(r) {
  const members = world.s.units.filter((u) => u.enemy && u.wing === r.id && !u.dead && u.mode !== 'waiting');
  return {
    id: r.id,
    title:
      mapSim.raidNames[r.kind] +
      (r.mission && r.mission !== 'auto' ? ' · ' + mapSim.objectives[r.mission] : ''),
    base: r.target,
    phase: r.phase,
    side: mapSim.sides[r.side] || '边界',
    split: !!r.split,
    source: r.source || (r.report ? '途中通报' : '尚未接报'),
    count: members.length,
    response: [...world.responses.entries()]
      .filter(([, team]) => team[0].assignment === r.id)
      .map(([id, team]) => ({
        id,
        count: team.length,
        active: team.filter((u) => u.contact).length,
        engaged: team.filter((u) => u.engaged === r.id).length,
        title: mapSim.responseName(team[0].responseRole),
        focus: 'u' + (team.lead || team[0]).id,
      })),
    focus: members.length ? 'u' + members[0].id : null,
  };
}
const raidTypes = Object.fromEntries(
  Object.entries(mapSim.types).map(([kind, ids]) => [kind, Object.fromEntries(ids.map(id => [id, mapSim.assets[id].name]))]),
);
function snapshot() {
  const s = world.s,
    list = units().map(({ p, color, label, h, actor, ...u }) => ({
      ...u,
      height: Math.round(p.y * 10),
      kind: actor?.kind,
      mission: actor?.manual?.text,
      actions: actor && view.chosen.has(actor.id) ? mapSim.commandsFor(actor) : [],
      resources:
        actor || p.role === 'battery'
          ? {
              health: Math.max(0, Math.round((100 * p.hp) / (p.maxHp || 100))),
              bombs: p.bombs,
              maxBombs: p.maxBombs,
              fuel: Math.floor(p.fuel),
              tank: p.tank,
              arcs: Math.floor(p.arcs),
              maxArcs: p.maxArcs,
              rounds: Math.floor(p.rounds),
              maxRounds: p.maxRounds,
              stock: Math.floor(p.stock),
              capacity: p.capacity,
              wing: p.wing,
              job: mapSim.progress(p),
            }
          : null,
      x: p.x,
      z: p.z,
    }));
  const bases = s.bases.map(baseSummary);
  // Transfers stop counting towards either garrison while travelling, but
  // the region still owns the same units. Incoming external cargo is excluded.
  const roster = s.units.filter((u) => !u.dead && !u.enemy && !u.external && !u.escort && !u.staff);
  const aircraft = roster.filter((u) => u.kind === 'air').length,
    ground = roster.length - aircraft;
  const losses = s.lost.filter((u) => u.kind === 'air').map((u) => u.name);
  const raids = s.raids,
    raid = raids.at(-1);
  const event = (e) => ({ ...e, time: clockText((33360 + e.t * 8) % 86400) });
  if (world.toast) {
    notice = { ...event(world.toast), until: performance.now() + 3200 };
    world.toast = null;
  }
  return {
    list,
    bases,
    groups: raids.map(raidStatus),
    selected: view.base,
    commandBase: s.command ?? 0,
    saveBlocked,
    saveVersion: mapSim.saveVersion,
    raidTypes,
    roomRed: mapSim.space(s),
    radar: { ...view.radar },
    mode: view.mode,
    radius: view.radius,
    chosen: [...view.chosen]
      .filter((id) => world.byId.has(id) && !world.byId.get(id).dead)
      .map((id) => 'u' + id),
    pending: view.order,
    fixed: view.fixed,
    elevation: CFG.camElev,
    wide: view.wide,
    focus: view.focus,
    cameraAngle: camAz / DEG,
    zoom: Math.round(CFG.zoom * 100) / 100,
    aircraft,
    ground,
    airborne: bases.reduce((a, b) => a + b.airborne, 0),
    losses,
    groundTotal: ground + s.lost.length - losses.length,
    total: aircraft + losses.length,
    facilities: s.sites.length,
    damaged: s.sites.filter((b) => b.hp < 100).length,
    flying: list.filter((u) => u.launch).length,
    day,
    clock: clockText(),
    weather: WEATHER.kind,
    night: ENV.night > 0.5,
    settings: { ...settings },
    events: s.events.map(event),
    recall: s.recall,
    paused,
    speed,
    toast: notice && notice.until > performance.now() ? notice : null,
    raid: raid ? mapSim.raidNames[raid.kind] : null,
    threats: s.units.filter((u) => u.enemy && !u.dead && u.mode !== 'waiting').length,
    raidTime: raid ? Math.max(0, Math.ceil(raid.until - T)) : 0,
    runway: s.sites.find((p) => p.kind === 'strip' && p.hp < 100)?.name,
    orders: s.orders.map((o) => world.orderInfo(o)),
    room: bases[view.base].room,
    roads: mapSim.sections.map((r) => ({ name: r.name, health: s.health[r.i], id: r.id, job: s.jobs[r.id] })),
    transitLoss: s.transitLoss,
    backend: GPU.webgpu ? 'WebGPU' : 'WebGL 2',
    hidden: uiHidden,
    fps: Math.round(1000 / (frameAvg || 16.7)),
    calls: CFG.zoom <= sceneLimit() ? 0 : renderer.info.render.drawCalls,
  };
}
function publish() {
  if (!canSave) return;
  publishState(snapshot());
  paintMap();
  requestAnimationFrame(measureHud);
}
function command(action, arg, value) {
  if (!canSave) return;
  dirtyView = true;
  switch (action) {
    case 'radar':
      view.radar[arg] = value;
      if (arg !== 'show') view.radar.show = true;
      break;
    case 'radius':
      view.radius = arg;
      break;
    case 'mode': {
      const actor = world.byId.get(Number(view.focus?.slice(1)));
      view.mode = arg;
      view.chosen.clear();
      view.order = null;
      if (actor?.kind === arg) view.chosen.add(actor.id);
      if (arg !== 'observe') {
        view.focus = null;
        view.fixed = false;
        if (view.el < 25) view.el = 38;
      }
      break;
    }
    case 'direct':
      if (['move', 'patrol', 'intercept', 'chase'].includes(arg))
        view.order = view.order === arg ? null : arg;
      else {
        view.order = null;
        if (arg !== 'cancel') mapSim.issue(world, [...view.chosen], arg);
      }
      break;
    case 'fixed':
      if (world.byId.get(Number(view.focus?.slice(1)))?.kind === 'air') {
        view.fixed = !view.fixed;
        if (view.fixed) {
          view.el = 18;
          view.zoom = Math.max(view.zoom, 220);
        }
      }
      break;
    case 'sky':
      view.el = view.el < 0 ? 38 : -15;
      view.zoom = Math.max(155, view.zoom);
      break;
    case 'pause':
      paused = !paused;
      break;
    case 'speed':
      if (!Number.isFinite(arg) || arg < 0.1 || arg > 40) break;
      speed = Math.round(arg * 100) / 100;
      paused = false;
      break;
    case 'option':
      setOption(arg, value);
      break;
    case 'overview':
      overview();
      break;
    case 'zoom':
      zoomBy(arg);
      break;
    case 'rotate':
      view.fixed = false;
      view.overview = false;
      view.az += arg;
      break;
    case 'map':
      panMap(arg, value);
      break;
    case 'focus':
      focusUnit(arg);
      break;
    case 'release':
      view.fixed = false;
      view.focus = null;
      break;
    case 'hud':
      uiHidden = !uiHidden;
      break;
    case 'wide':
      wideView();
      break;
    case 'base':
      view.base = arg;
      overview();
      break;
    case 'level':
      world.s.bases[arg].floor = value;
      world.s.bases[arg].hold = 0;
      break;
    case 'launch':
      world.mass(true);
      break;
    case 'recover':
      world.mass(false);
      break;
    case 'cancelRecall':
      world.s.recall = false;
      world.s.recallComplete = false;
      world.log('恢复自主调度', 'ok', true);
      break;
    case 'single': {
      const u = world.s.units.find((a) => 'u' + a.id === arg);
      if (!u || u.enemy || u.dead) break;
      if (mapSim.canLaunch(u) && !world.s.bases[u.base].occupied) {
        world.launch([u], world.zone(u.base));
      } else if (mapSim.canLand(u)) world.recall(u);
      break;
    }
    case 'repair':
      world.s.priority = arg;
      world.log('已优先安排抢修', 'repair', true);
      break;
    case 'order':
    case 'transfer': {
      const from = action === 'transfer' ? value.from : -1;
      const count = typeof value === 'number' ? value : value.count;
      const via = value.via || 'road';
      const before = world.s.orders.length;
      if (arg === 'mixed') {
        const batch = ++world.s.seq;
        for (const kind of ['air', 'ground']) world.order(view.base, kind, count, from, false, 'auto', batch);
      } else world.order(view.base, arg, count, from, false, via);
      const batches = world.s.orders.slice(before);
      const total = batches.reduce((n, o) => n + o.total, 0);
      if (!total) world.log('暂无可调兵力或接收空位', 'warn', true);
      else if (batches.length > 1 || total < count)
        world.log('区域调度 · ' + batches.length + ' 批，共 ' + total + ' 个单位', 'ok', true);
      break;
    }
    case 'raid':
      if (!world.raid(arg, value, view.base)) {
        const room = mapSim.space(world.s);
        world.log(
          '请检查编队数量 · 还可创建 ' +
            Math.min(120, room.air) +
            ' 架、' +
            Math.min(120, room.ground) +
            ' 辆',
          'warn',
          true,
        );
      }
      break;
    case 'menu':
      if (!saveBlocked && !checkpoint()) {
        world.log('保存失败 · 请检查浏览器存储空间后重试', 'warn', true);
        publish();
        return;
      }
      canSave = false;
      history.replaceState(null, '', saveBlocked ? '#maps' : '#home');
      location.reload();
      return;
    case 'reset':
      try {
        sessionStorage.setItem('everfront.restart', mapSim.mapId);
      } catch {
        world.log('无法重开 · 请检查浏览器存储权限', 'warn', true);
        publish();
        return;
      }
      canSave = false;
      location.reload();
      return;
  }
  if (
    [
      'order',
      'transfer',
      'raid',
      'direct',
      'level',
      'single',
      'recover',
      'launch',
      'option',
      'repair',
      'cancelRecall',
    ].includes(action)
  )
    checkpoint();
  publish();
}
async function startSandbox(canvas) {
  furnish();
  buildRegion();
  wakes.build();
  resize();
  syncActors(0.016);
  updateEnvironment();
  updateLights();
  await warmShaders();
  enableControls(canvas);
  draw(0.05);
  canSave = true;
  if (launch.fresh && !checkpoint()) {
    canSave = false;
    throw Error('新进度无法保存，原存档已保留。请检查浏览器存储空间。');
  }
  window.addEventListener('pagehide', checkpoint);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) checkpoint();
    lastMs = 0;
  });
  publish();
  requestAnimationFrame(paintMap);
  adjustAt = performance.now() + 5000;
  if (import.meta.env.DEV && QS.has('test')) {
    // Controlled simulation for Playwright, without tying tests to the GPU's speed.
    window.sandboxTest = {
      snapshot,
      command,
      simulate(t) {
        simulate(t);
        draw(0.08);
        publish();
        return snapshot();
      },
      state: () => world.s,
      lens() {
        return {
          depth: camera.position.distanceTo(CAM_TGT),
          fog: [scene.fog.near, scene.fog.far],
          near: camera.near,
          far: camera.far,
          elevation: CFG.camElev,
          zoom: CFG.zoom,
        };
      },
      structure(id) {
        const g = structures.get(id) || fieldRigs.get(id)?.root;
        const site = world.s.sites.find(p => p.id === id);
        const obstacle = site && mapSim.obstacles[site.base].find(p => p.id === id);
        const point = g?.getWorldPosition(new V3());
        return {
          height: g?.scale.y, visible: g?.visible, ruin: ruins.get(id)?.d,
          position: point && [point.x, point.z],
          obstacle: obstacle && [obstacle.x, obstacle.z],
        };
      },
      symbols: () =>
        hitAreas
          .filter((h) => h.id.startsWith('u'))
          .map((h) => ({ id: h.id, label: !!h.rect, arrow: !!h.symbol })),
      camera(az = view.az, el = view.el, zoom = view.zoom) {
        Object.assign(view, { az, el, zoom });
        return { az, el, zoom };
      },
      meshPose(id) {
        const a = actors.get(id);
        if (!a) return null;
        const m = a.mesh,
          boom = m.getObjectByName('boom'),
          socket = m.getObjectByName('socket');
        const props = [];
        m.traverse((o) => {
          if (o.name === 'prop') props.push(o.rotation.x);
        });
        return {
          root: m.getWorldPosition(new V3()).toArray(),
          forward: new V3(1, 0, 0).transformDirection(m.matrixWorld).toArray(),
          tip: boom?.localToWorld(new V3(-mapSim.boom.len, 0, 0)).toArray(),
          port: socket?.localToWorld(new V3(0, 0.0625, 0)).toArray(),
          props,
          bombs: bombMesh?.count || 0,
        };
      },
      rigPose(id) {
        const rig = actors.get(id)?.rig;
        if (!rig) return null;
        return {
          yaw: rig.deck.rotation.y,
          tilt: rig.arm.rotation.z,
          actual: rig.arm
            .localToWorld(new V3(2, 0, 0))
            .sub(rig.arm.getWorldPosition(new V3()))
            .toArray(),
        };
      },
      renderInfo: () => ({
        actors: actors.size,
        instances: [...distantActors.values()].reduce((n, b) => n + b.count, 0),
        rigs: [...actors.values()].filter((a) => a.rig).length,
        fixed: fieldRigs.size,
        dishes: fieldDishes.size,
        lights: BASE.skyLights.length,
        tracking: BASE.skyLights.filter((l) => l.regionalTarget).length,
        darts: comets?.count || 0,
        streaks: streakPool?.mesh.visible ? streakPool.items.filter((it) => it.on).length : 0,
        plumes: FX.smoke.mesh.count,
        bursts: world.s.units.filter((u) => u.burst).length,
        arcs: flashes.length,
        tiles: [...regionTiles.values()].filter((t) => t.visible).length,
        ratio: sceneRatio,
        zoom: CFG.zoom,
      }),
      damage() {
        world.damage(world.s.sites[0]);
        world.loss(world.s.units.find((u) => u.kind === 'ground'));
        world.loss(world.s.units.find((u) => u.mode === 'flight'));
      },
      hit(id) {
        const u = world.s.units.find((u) => u.id === id);
        if (u) world.loss(u);
      },
      breakRoad(i) {
        world.damage(mapSim.sections[i]);
      },
      validate() {
        return world.validate();
      },
    };
    if (QS.get('test') === 'manual') return;
  }
  requestAnimationFrame(run);
}
async function start(fn) {
  publishState = fn;
  setupWorld();
  CFG.lat = 25;
  await init();
}
export { start, command };
