# AGENTS.md — botLANd Server Manager

## Quick context

- Windows desktop app (Electron main process + React/TS renderer) that configures and launches six Call of Duty bot servers: CoD4, WaW, MW2, BO1, MW3, BO2.
- This repo is `ServerManager/` (in this checkout under `D:\GameServers`). The app is the only way servers are set up and launched: there are no batch launchers or legacy script folders, and no code reads them. It writes configs/rotations into the _installed game folder_.
- Setup is click-by-click: each game's Overview has a setup checklist driven by the snapshot's per-game `setup` flags (`folder`, `engine`, `plutonium`, `key`, `bots`, `config`, `maps`; `null` = not applicable), computed in `check()`.
- Direct commits to `main`; PRs are not used (see `CONTRIBUTING.md`). CI runs on push to `main` and tags `v*`.
- Runtime state lives in Electron `userData` under `%APPDATA%` (`settings.json`, `keys.json`, `botwarfare-sources.json`, `session-logs/`), not in the repo. Old `settings.json`, `keys.json` and `botwarfare-sources.json` in `%APPDATA%\BotLANd Server Manager` are migrated on launch by `electron/settings-migration.cjs`; staged copies are flushed and atomically published without overwriting current files.

## Commands (repo root)

| Command                  | Purpose                                                                                                                                           |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm ci` / `npm install` | Install deps (Node 22+).                                                                                                                          |
| `npm run dev`            | Vite on `127.0.0.1:5173` (`strictPort`) + Electron. Opening the Vite page without Electron uses `src/demo.ts` fixtures; it never launches a game. |
| `npm run build`          | `tsc --noEmit && vite build`. Typechecks only `src` + `vite.config.ts`; `electron/*.cjs` is not typechecked.                                      |
| `npm run lint`           | ESLint over `src`, `electron`, `scripts`, `tests`, `vite.config.ts`, `eslint.config.mjs`.                                                         |
| `npm run format`         | Prettier write limited to `.prettierrc.json`, `eslint.config.mjs`, `.github`.                                                                     |
| `npm run format:check`   | Prettier check limited to `.prettierrc.json`, `eslint.config.mjs`, `.github`.                                                                     |
| `npm test`               | Node test runner: `node --test tests/*.test.cjs` (no game install or network needed).                                                 |
| `npm run dist:win`       | Build + electron-builder (NSIS installer only) → `release/`, then prune old artifacts.                                                        |
| `npm run verify:packaged` | Read and verify all required fuses in `release/win-unpacked`; never flips fuses or launches the EXE.                                           |
| `npm run fonts:subset`   | Regenerate the committed WOFF2 subsets from the Barlow Condensed TTFs after changing the character set.                                          |
| `npm run i18n:extract`   | Rebuild `src/i18n/en.json` from every `t()`/`tp()` literal; see `docs/i18n.md`.                                                                   |

- Before committing (per `CONTRIBUTING.md` + CI): `npm test`, `npm run build`, `npm run lint`, `npm run format:check`.
- Single test file: `node --test tests/core.test.cjs`
- Single case: `node --test --test-name-pattern="renders engine-specific rotations" tests/core.test.cjs`
- `npm run format` formats the same explicit tooling/workflow scope as `npm run format:check`. Use `npm run format -- <paths>` or `npx prettier --write <paths>` for another scoped set. Source is intentionally not globally Prettier-formatted; do not reformat the repo.
- Smoke tests need `npm run build` first:
  - `node_modules\.bin\electron.cmd tests\packaged-smoke.cjs` — synthetic data, read-only IPC, never loads a real install.
  - `npm run test:accessibility` — axe-based accessibility smoke (runs in CI; `npm run capture:demo` refreshes `docs/images/*.png` from synthetic fixtures).
  - `node_modules\.bin\electron.cmd tests\visual.cjs` — optional; uses real local setup data. Screenshots only with `BOTLAND_VISUAL_SCREENSHOTS=1`.

## Architecture

| File                    | Role                                                                                          |
| ----------------------- | --------------------------------------------------------------------------------------------- |
| `electron/main.cjs`     | App/window lifecycle, the single `manager:action` IPC switch, `manager:event` broadcasts      |
| `electron/manager.cjs`  | `ServerManager`: state, detection, launch/stop, config/rotation/backup/firewall orchestration |
| `electron/preload.cjs`  | `window.manager` (`ManagerApi`), context-isolated bridge                                      |
| `electron/profiles.cjs` | Per-title source of truth: config, rotation, executable, port, default mode |
| `electron/schema.cjs`   | Editable settings schema + upstream source repos                                              |
| `electron/maps.cjs`     | Map scanning, mode discovery, rotation generation                                             |
| `electron/config.cjs`   | Config parse/preview/commit, secret masking, encoding/BOM/line-ending preservation            |
| `electron/artwork.cjs`  | Steam cache artwork + custom images                                                           |

Other main-process modules, grouped by feature:

- Detection/setup: `detection.cjs` (Steam registry + `libraryfolders.vdf`), `starter-config.cjs`.
- Bot Warfare: `botwarfare-source.cjs` → `botwarfare-download.cjs` → `botwarfare-recipes.cjs` → `botwarfare-install.cjs`, plus `mod-archive.cjs`. Explicit, upstream-only, SHA-256/inspection-checked, journaled installs. Install/Update/Reinstall always overwrite every managed file with the latest version; there is deliberately no version history, snapshot or Restore (leftover `.botland-versions-*` folders from old releases are deleted). Keep the transaction journal: it only rolls back an interrupted install, it does not retain old versions. ZIP inspection/planning runs through `archive-cpu.cjs`'s bounded worker pool (2 workers, 160 MiB aggregate input cap, 120 s timeout, shared queue) — keep heavy archive parsing off the main thread via its async helpers rather than calling `readModArchive` directly; tests inject fake workers and lowered limits through its constructor.
- Plutonium: `plutonium-update.cjs` downloads the pinned official updater from `cdn.plutonium.pw` and runs `plutonium.exe -update-only` (visible window, no pipes — it hangs otherwise). It runs before a Plutonium launch at most every 6 h, is skipped while another Plutonium server or the Plutonium launcher is open, closes only the launcher process it spawned, and only blocks a launch when Plutonium is not installed.
- CoD4/MW2 engines: the **bottom-left sidebar** (not game Overviews) exposes `engine-update.cjs`'s **explicit-only** CoD4R DedRun binary installation (pinned official IW3x bytes, not client/fast files) and IW4x updating via a pinned official launcher ZIP run with `--skip-launch --no-self-update --no-shortcuts --no-connect-protocol`. Do not update either on Start. The external IW4x launcher can change additional client files outside botLANd's control; if it fails or is interrupted after starting, retain its journal and block future Start for manual inspection rather than rolling back only some files. Never bundle engine binaries or commit `.botland-engine-stage-*` recovery folders.
- Application updates: `app-update.cjs` checks the official GitHub latest-release API, selects only the recognized NSIS installer, verifies its GitHub SHA-256 digest and size, and launches it only after explicit renderer confirmation, normal server/mod-work shutdown checks, and an approved Electron `will-quit` handoff. It never downloads the portable asset or accepts renderer-supplied URLs.
- Config/runtime: `config-backups.cjs`, `session-logs.cjs` + `log-tail.cjs`, `connect-address.cjs`, `orphan-detect.cjs`, `diagnostics.cjs`, `key-store.cjs`, `firewall-rule.cjs`, `window-state.cjs`.

Renderer:

- `src/App.tsx` is the main UI; `src/ConfigWorkspace.tsx` is the configuration editor; `src/confirm.tsx` owns the in-app confirmation dialog.
- State is snapshot-driven: call `window.manager`, then rely on `manager:event` state broadcasts (`App.tsx` subscribes via `window.manager.subscribe`).
- `src/demo.ts` implements `ManagerApi` for the browser preview; `src/main.tsx` only loads it when `window.manager` is absent and `import.meta.env.DEV`.

**Adding IPC**: add the preload method, a `case` in `main.cjs`'s `manager:action` switch, a validation entry (either `idOnly` or a `case`) in `electron/ipc-validate.cjs`'s `validatePayload` (keep it in sync with `preload.cjs` and `src/types.ts`), and the `ManagerApi` signature in `src/types.ts`. Main also validates the sender window/frame; payload validation goes through `validatePayload` plus checks in the switch. Also implement the method in `src/demo.ts` (it implements `ManagerApi`, so `npm run build` fails otherwise); `tests/demo-parity.test.cjs` checks that the browser preview behaves like the real app. Events use `manager:event` + `subscribe`.

## Critical invariants (do not break)

- **Transactional config saves**: `previewSettings` returns a 64-char SHA-256 token; `commitSettings` requires it, rejects writes after external edits or a changed `expectedPath`, writes a byte-for-byte `.bak-*`, and preserves encoding (UTF-8/UTF-16 with BOM), BOM and line endings. Config reads are capped at 8 MiB; game-root junctions are supported, but linked child paths are rejected before config, starter-config, mode, backup or rotation access. Tests cover concurrent/external edits and linked paths.
- **Secrets**: Plutonium keys are pasted by the user, stored via Electron `safeStorage` (Windows DPAPI) in `keys.json`, never included in snapshots/logs/IPC responses, and fail closed if encryption is unavailable. `rcon_password` and GUIDs are masked by `config.cjs`; game configs/backups still contain plaintext secrets by game requirement.
- **Rotations**: generated on every Start and overwrite the profile's rotation file. Never hand-edit them. MW3/BO2 base configs must `exec` the generated rotation or launch preflight blocks.
- **Process management**: only processes spawned by this app are managed. Stop = Cod4R `quit` on its console pipe first, then `taskkill /T /F` for the owned PID; other engines use `taskkill`. Orphans are reported read-only and never adopted/killed. UDP conflicts are checked via `netstat -ano -p udp` for IPv4 and IPv6; auto-restart refuses an unknown port state.
- **Destructive prompts are in-app**: every confirmation goes through `confirmAction()` (`src/confirm.tsx`), a promise-based `<dialog>` that keeps the renderer responsive, is localized, and returns focus to its trigger. Never reintroduce blocking `window.confirm`/`alert`, and keep `tests/packaged-smoke.cjs` answering the dialog rather than stubbing it.
- **Window bounds are a preference**: `window-state.cjs` clamps a saved rectangle to a connected work area and ignores corrupt files; it must never be able to open the window off-screen or fail the launch.
- **A running server owns its launch folder**: the game folder cannot be re-pointed while a server is `running` or `restarting`, and an automatic restart that lands during a folder change, firewall elevation or installer action waits for it to finish instead of being dropped. Interactive Cancel reports when preparation cannot be interrupted yet; quitting still waits for the full cleanup.
- **Bot Warfare Stable installs are pin-or-refuse**: `botwarfare-source.cjs` reports `verified` per source; `botwarfare-install.cjs` refuses a Stable archive without a digest pinned in this build (a newer upstream tag is announced but needs a botLANd release). The explicit development channel stays unverified and is documented as such in `SECURITY.md`.
- **Artwork is served, not embedded**: steam/custom images are resolved by `electron/artwork.cjs` and sent over the `botland-art://` scheme (`electron/artwork-protocol.cjs`, LRU + ETag cache in `electron/artwork-cache.cjs`). The URL only carries a known game id and `cover|hero|logo`; no URL text becomes a path, the scheme has no fetch/CORS privileges, and the renderer must not reintroduce base64 image payloads over IPC.
- **Layered desktop hardening**: renderer sandbox/context isolation, deny-all navigation and permissions, strict CSP (`script-src 'self'`, no dev WebSocket origin in the built HTML), and packaged builds flip all recommended Electron fuses (`electronFuses` in `package.json`: `runAsNode`, `NODE_OPTIONS` and `--inspect` off; ASAR integrity, `onlyLoadAppFromAsar` and `grantFileProtocolExtraPrivileges: false`). The renderer is served from a custom `app://botland` protocol that only returns files inside `dist/`; `file://` is never used for app content.
- **Fonts and languages**: the UI uses committed WOFF2 subsets (`npm run fonts:subset`), not the full TTFs; `src/i18n/en.json` is generated from `t()`/`tp()` literals and checked by `tests/i18n.test.cjs`; RTL layouts rely on logical CSS properties plus the `[dir=rtl]` layer, and the accessibility smoke must keep passing in `pseudo-rtl`.
- **Title-specific rules stay in profiles/schema/maps**: CoD4 `dedicated 1→2`, MW2 `sv_lanonly 1→0`, Plutonium `-lan` present/absent (BO1 has no `-lan`). BO2 needs at least two maps; MW3/BO2 mode files are `.dsr`/`gameSettings/*.cfg`; MW3 caps at 18 slots and requires `fs_game mods/bots`.
- **BO1 public access**: cannot pass `-lan`, so its Windows Firewall rule must allow inbound UDP from any address on the current port; a verified botLANd-owned public rule is required before Start and cannot be removed while BO1 is active. Firewall rules are applied through elevated PowerShell NetSecurity cmdlets; only rules named `botLANd <Game> UDP` are touched. A rule is replaced only if botLANd-marked, or (original rule only) it has the exact old-launcher fingerprint: empty Group and Description plus every filter botLANd would write. The replacement is always created and verified strictly marked before the old rule is removed; duplicates and Group Policy rules fail closed.
- **Config/launch options apply on the next Start**, not mid-match. Firewall rule changes apply immediately.
- **Application updates are separate from game updates**: the installed Windows app checks its own official GitHub release channel in Settings. A manual check never downloads anything; installation requires a second confirmation, downloads only the recognized NSIS asset with its GitHub digest, and closes the app through the existing server/mod-work quit guards. It does not invoke Bot Warfare, engine, or Plutonium update paths. `git pull` updates source only and never downloads a release EXE; there is no automatic update of a running app.
- **Single instance**: a second app instance quits and focuses the first.

## CI (`.github/workflows/ci.yml`)

On push to `main` and tags `v*`: `npm ci` → `npm test` → `npm run build` → packaged smoke → accessibility smoke → `npm run lint` → `npm run format:check` → `npm audit --audit-level=high` → Gitleaks full-history scan.

Tag releases (`v*`) additionally require the tag to equal `v<package.json version>`, run `npm run dist:win`, verify every required fuse in the unpacked Electron executable with `npm run verify:packaged`, verify exactly one NSIS installer EXE, write `release/SHA256SUMS.txt`, upload provenance attestations, upload the EXEs + checksums as a workflow artifact, and automatically publish them as a GitHub Release (latest tag becomes the Latest release). The build job has no repository write permission or persisted checkout credential; only the artifact-only publication job receives `contents:write`. Builds are unsigned, so SmartScreen warnings are expected. `dist/` and `release/` are generated/gitignored; use `npm run build` for routine verification mid-work, and `dist:win` only at the end of a sweep (see below).

## End of every sweep (required)

A "sweep" is a batch of fixes/features the user asks for. When one is finished, always do all of the following without being asked, in order, and stop to report if any step fails:

1. `git fetch origin`. If `origin/main` has commits that local `main` lacks, stop and ask before doing anything else (never force-push).
2. Bump the patch version: `npm version patch --no-git-tag-version` (e.g. 1.2.0 → 1.2.1). Use a minor bump only if the user asks for one.
3. Run `npm test`, `npm run build`, `npm run lint`, `npm run format:check`. All must pass.
4. Commit the sweep's changes plus `package.json`/`package-lock.json` to `main` with a descriptive "Sweep N: …" message. Never commit protected data (see below).
5. `npm run dist:win` to rebuild only the NSIS installer in `release/`.
6. Create an annotated tag matching the version: `git tag -a v<version> -m "Release <version>"`.
7. `git push origin main`, then `git push origin v<version>`. CI then builds the tag, uploads the EXEs + `SHA256SUMS.txt` as a workflow artifact, and publishes/updates the corresponding GitHub Release with those assets.
8. Confirm `git status -sb` shows `main...origin/main` with nothing ahead/behind, then report the version, the exe paths in `release/`, and the pushed commit/tag.

## Testing quirks

- Node's built-in test runner, CommonJS (`tests/*.test.cjs`); no Jest/Vitest.
- Launch/lifecycle tests intercept `node:child_process` through `Module._load`; preserve that seam.
- Temp dirs use `%LOCALAPPDATA%\Temp\opencode` with an `os.tmpdir()` fallback; tests clean up after themselves.
- `electron/*.cjs` is not typechecked, so tests are its safety net. `tsconfig.json` has `noUnusedLocals`/`noUnusedParameters`; unused code fails `npm run build`.
- The suite is expected to pass off Windows too: platform-specific paths/registry/firewall assertions are gated or pinned. Don't add unguarded Windows-only assumptions.
- `tests/packaged-smoke.cjs` and `tests/visual.cjs` are not picked up by the `*.test.cjs` glob.

## Protected data (never commit)

- Game installs, engine files, downloaded Bot Warfare mods.
- Private launch scripts (may contain plaintext Plutonium keys), live configs/backups, logs, keys, personal paths, unredacted screenshots.
- `.gitignore` already excludes `settings.json`, `keys.json`, `botwarfare-sources.json`, `botland-install.json`, `session-logs/`, `.botland-stage-*`, `.botland-engine-stage-*`, `.botland-engine-done-*`, `.botland-versions-*`, `*.bak-*`, `.env*`, `screenshots/`, `*.screenshot.png`, `dist/`, and `release/`.
