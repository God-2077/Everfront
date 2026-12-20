// Everfront world state. All durations (including the upstream animation pulses)
// use simulation seconds. Moving the observer must never advance the world.
const RT = () => T;
const AUD = { armed: false, fighting: false, heavy: 0 };
const storageKey = saveKey(mapSim.mapId);
const defaults = {
  distance: 'far',
  pressure: 1,
  autoSupply: true,
  autoFlight: true,
  season: 'spring',
  weather: 'auto',
  light: 'cycle',
  labels: true,
  shadows: true,
  bloom: true,
  quality: 'high',
};
// All zoom thresholds use the same scene/chart transition.
const sceneLimit = () => ({ normal: 2, far: 0.8, ultra: 0.32 })[settings.distance] ?? 0.8;
const modelLimit = () => ({ normal: 5, far: 1.6, ultra: 0.62 })[settings.distance] ?? 1.6;
const simRate = () => speed * 0.5;
let settings = { ...defaults },
  speed = 1,
  notice = null;
let daySeconds = 9 * 3600 + 16 * 60,
  day = 1,
  saveTimer = 0,
  canSave = false;
let world;
let saveBlocked = false;
let writeFailed = false;
const pad = (n) => String(n).padStart(2, '0');
function clockText(daySeconds = worldSeconds()) {
  return (
    pad(Math.floor(daySeconds / 3600)) +
    ':' +
    pad(Math.floor(daySeconds / 60) % 60) +
    ':' +
    pad(Math.floor(daySeconds % 60))
  );
}
function worldSeconds() {
  return (9 * 3600 + 16 * 60 + world.s.t * 8) % 86400;
}
function checkpoint() {
  if (!canSave || saveBlocked) return false;
  try {
    localStorage.setItem(storageKey, JSON.stringify(world.s));
    if (writeFailed) world.log('自动存档已恢复', 'ok', true);
    writeFailed = false;
    return true;
  } catch {
    if (!writeFailed) world.log('无法写入存档 · 请检查浏览器存储空间', 'warn', true);
    writeFailed = true;
    return false;
  }
}
function setupWorld() {
  if (!launch.fresh) {
    try {
      const saved = localStorage.getItem(storageKey);
      if (saved !== null) {
        const raw = JSON.parse(saved);
        if (!mapSim.compatibleSave(raw)) throw Error('存档与地图不匹配');
        world = new mapSim.Region(settings, raw);
        world.validate();
        settings = world.s.settings;
      } else if (mapSim.mapId === 'songling' && localStorage.getItem('everfront.world.1') !== null) {
        saveBlocked = true;
      }
    } catch {
      world = null;
      saveBlocked = true;
    }
  }
  Object.assign(settings, launch.graphics);
  world ??= new mapSim.Region(settings, null, Math.floor(Math.random() * 1e8) + 1);
  world.validate();
  if (saveBlocked) world.log('旧存档未能读取 · 本次暂停保存，保留原存档', 'warn', true);
  T = world.s.t;
  daySeconds = worldSeconds();
  Object.assign(CFG, {
    baseName: mapSim.mapId.toUpperCase(),
    subtitles: false,
    showPanel: false,
    saveState: false,
    timeMode: 'fixed',
    shake: false,
    volumetric: false,
    missions: 5,
    flyby: 4,
    season: settings.season,
    weatherMode: settings.weather,
    auto: settings.autoFlight,
    shadows: settings.shadows,
    bloom: settings.bloom,
    camElev: 38,
  });
  WEATHER.timer = rand(320, 480);
  applyLight();
  // A dark green valley with pale paving and warm morning light.
  Object.assign(SEASONS.spring, {
    ground: 0x84975f,
    grass: [0x93a867, 0x68804d, 0xabb66e, 0x96a364],
    leaf: [0x416447, 0x698643, 0x668744, 0x3b643e, 0x53774c],
    roof: 0x546472,
  });
  Object.assign(GRADE.day, { sat: 0.96, con: 0.98 });
}
function applyLight() {
  CFG.fixedHour = settings.light === 'cycle' ? daySeconds / 3600 : Number(settings.light);
}
function setOption(key, value) {
  if (!(key in defaults)) return;
  settings[key] = value;
  saveGraphics(key, value);
  if (key === 'pressure') {
    world.s.next = T + world.interval();
    world.log('自动来袭 · ' + mapSim.levelsOfPressure[value][0]);
  }
  if (key === 'weather') {
    CFG.weatherMode = value;
    if (value === 'auto') WEATHER.timer = rand(60, 150);
    else {
      WEATHER.kind = value;
      Object.assign(WEATHER, WX_TARGET[value]);
    }
  }
  if (key === 'quality' || key === 'distance') resize();
  CFG.season = settings.season;
  CFG.auto = settings.autoFlight;
  CFG.shadows = settings.shadows;
  CFG.bloom = settings.bloom;
  applyLight();
  updateEnvironment();
  updateLights();
  sunLight.shadow.needsUpdate = CFG.shadows;
  checkpoint();
}
