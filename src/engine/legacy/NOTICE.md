# Third-party notice

## Forward Air Base (air-base-wallpaper)

Parts of the rendering host, procedural models, airfield layout, terrain, weather
and effects in this directory are adapted from:

- **Forward Air Base / air-base-wallpaper**
- https://github.com/wladbelsky/air-base-wallpaper
- Copyright the air-base-wallpaper authors
- Licensed under the GNU General Public License, version 3 (GPL-3.0)

The adapted files are:

- `core.js`
- `models.js`
- `base.js`
- `terrain.js`
- `airframes.js`
- `aircraft-types.js`
- `effects.js`
- `weather.js`
- `groundops.js`
- `combat-visuals.js`
- `host.js`

Everfront keeps only the rendering and model code that its regional simulation and
actor pool use. The upstream flight dynamics, combat, radio, missions, persistence,
ground traffic, airfield operations and Wallpaper Engine integration are not included.
Changes include removing baked vehicles and weapons from the base, replacing the
upstream world size and vegetation mask, and replacing screen-space helpers with the
project's own `screenGround` function.

This directory is distributed as part of Everfront under GPL-3.0-only. See the
repository root `LICENSE.md`.

## Three.js

- https://threejs.org/
- Copyright 2010-2026 Three.js Authors
- MIT License

Three.js is installed from npm as `three@0.187.0`; it is not copied into this
repository.

## Fonts and icons

- Chakra Petch: SIL Open Font License, via `@fontsource/chakra-petch`
- Lucide icons: ISC License, via `lucide-react`
