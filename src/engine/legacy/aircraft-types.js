'use strict';
// Only model constructors live here. Multiple aircraft types can use one builder.
const airframeBuilders = {
  f15: buildF15, f16: buildF16, f22: buildF22, f35: buildF35, a10: buildA10,
  e3: buildE3, kc46: buildKC46, c130: () => buildC130('c130'),
  kc130: () => buildC130('kc130'), ac130: () => buildC130('ac130'),
  c17: buildC17, mq9: buildMQ9, uh60: buildUH60, ah64: buildAH64, uh1: buildUH1,
};
const AIRCRAFT_TYPES = {};
for (const [key, asset] of Object.entries(mapSim.assets)) {
  if (asset.type !== 'air' || asset.model === 'bomber') continue;
  const buildModel = airframeBuilders[asset.model];
  if (!buildModel) throw Error('未知飞机模型 · ' + asset.model);
  AIRCRAFT_TYPES[key] = { spec: { key, ...asset.airframe }, buildModel };
}
