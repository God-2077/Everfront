'use strict';
/* ===== Airframe catalogue =====
   Specs and model builders used by the regional actor pool. The wallpaper's flight
   dynamics, AI and callsign allocation are not needed: src/sim owns all movement.
   `park` selects the wake behaviour: fixed wing / heavy / drone / helicopter. */
const FW_SPEC = { scale: 1.25, park: 'f', len: 2.4, span: 1.7 };
const HELI_SPEC = { scale: 1.25, park: 'heli', len: 1.9, span: 1.6 };
const fighter = (o) => Object.assign({}, FW_SPEC, o);
const heavy = (o) => Object.assign({}, FW_SPEC, { scale: 1.05, park: 'h' }, o);
const airframe = (spec, buildModel) => ({ spec, buildModel });

const AIRCRAFT_TYPES = {
  f15: airframe(fighter({ key: 'f15', tag: 'F-15E' }), buildF15),
  f16: airframe(fighter({ key: 'f16', tag: 'F-16C', len: 1.9, span: 1.2 }), buildF16),
  f22: airframe(fighter({ key: 'f22', tag: 'F-22A' }), buildF22),
  f35: airframe(fighter({ key: 'f35', tag: 'F-35A', len: 2.0, span: 1.4 }), buildF35),
  a10: airframe(fighter({ key: 'a10', tag: 'A-10C', len: 2.1, span: 2.2 }), buildA10),
  e3: airframe(heavy({ key: 'e3', tag: 'E-3', len: 4.9, span: 4.6 }), buildE3),
  kc46: airframe(heavy({ key: 'kc46', tag: 'KC-46', len: 5.3, span: 5.0 }), buildKC46),
  c130: airframe(heavy({ key: 'c130', tag: 'C-130J', len: 3.2, span: 4.2 }), () => buildC130('c130')),
  kc130: airframe(heavy({ key: 'kc130', tag: 'KC-130J', len: 3.2, span: 4.2 }), () => buildC130('kc130')),
  ac130: airframe(heavy({ key: 'ac130', tag: 'AC-130J', len: 3.2, span: 4.2 }), () => buildC130('ac130')),
  c17: airframe(heavy({ key: 'c17', tag: 'C-17', len: 5.6, span: 5.4 }), buildC17),
  mq9: airframe(
    fighter({ key: 'mq9', tag: 'MQ-9', scale: 1.15, park: 'd', len: 1.3, span: 2.3 }),
    buildMQ9,
  ),
  uh60: airframe(Object.assign({}, HELI_SPEC, { key: 'uh60', tag: 'UH-60' }), buildUH60),
  ah64: airframe(Object.assign({}, HELI_SPEC, { key: 'ah64', tag: 'AH-64D' }), buildAH64),
  uh1: airframe(Object.assign({}, HELI_SPEC, { key: 'uh1', tag: 'UH-1Y' }), buildUH1),
};
