# Repository Guidelines

## Project Structure & Module Organization

- `src/sim/` owns simulation state and rules. Start with `region.js` for the simulation loop, `runways.js` for sequencing, and `motion.js` for movement.
- `src/engine/` renders the world with Three.js. Vite combines these scripts and `src/engine/legacy/` into `virtual:airfield` in dependency order. Register new renderer scripts in `vite.config.js` and check for duplicate top-level names.
- `src/App.tsx` and `src/style.css` define the React interface. Keep shared types in `src/model.ts` and renderer declarations in `src/engine.d.ts`.
- `public/` holds static assets. `docs/` contains screenshots and verification notes. Keep builds independent of `Reference/` and preserve `src/engine/legacy/NOTICE.md`.

## Build, Test, and Development Commands

Use Node.js 22.12+ or 24 and pnpm 12. Check `package.json` for the pinned pnpm version.

- `pnpm install --frozen-lockfile` installs locked dependencies.
- `pnpm dev` starts Vite. Append `?gl=webgl2` to the local URL to exercise the WebGL 2 fallback.
- `pnpm build` runs TypeScript checks and bundles into `dist/`.
- `pnpm preview` serves the production build locally.
- `pnpm test` runs Playwright simulation and browser tests. Install Chromium with `pnpm exec playwright install chromium` if needed.

## Coding Style & Naming Conventions

Use two-space indentation, single quotes, and camelCase for functions and variables. Use PascalCase for React components and classes. Follow each file’s semicolon style. Simulation modules generally omit semicolons, while renderer scripts retain them. TypeScript uses strict mode. No repository-wide formatter or lint script is configured.

## Testing Guidelines

Add behavior-focused regressions in `tests/<feature>.spec.js`. Run a focused suite with `pnpm test tests/arrival-merge.spec.js`. For scheduling changes, exercise both fresh and restored state. Check that units complete their tasks and maintain separation. Verify visual changes in a browser.

Use `pnpm test:soak 886` for a reproducible 90-minute simulation covering sustained attacks and recovery. Measure rendering performance separately.

## Commit & Pull Request Guidelines

Follow recent history with scoped subjects such as `fix(sim): 修复跑道出口拥堵` or `feat(sim): 增加返航调度`. Keep commits focused. In pull requests, describe the behavior change, link relevant issues, and include verification commands and results. Include seeds for simulation bugs and screenshots or clips for visible changes.
