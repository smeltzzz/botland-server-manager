# Full-pass application sweep 8 — December 2026

## Scope and approach

Review the desktop product end to end: Electron lifecycle and trust boundaries, IPC,
process management, game setup and configuration, downloads/installers, filesystem safety,
secrets and logging, firewall/network behavior, renderer workflows, localization, UI
accessibility, production build size, and dependency health. Use the existing unit,
integration, smoke, and accessibility suites as evidence; avoid changing stable code without
a reproducible issue.

The assessment is source- and test-based. It is not a Windows/game-install penetration test
or a substitute for assistive-technology review with a human tester.

## Findings and changes

| # | Severity | Area | Finding | Resolution / disposition |
|---|---|---|---|---|
| 1 | P1 | Electron runtime / Chromium | The lockfile shipped Electron 45.5.0, while Electron 45.7.0 was the latest 45.x release on 2026-12-15 and its release notes report backported upstream ANGLE, Chromium, Dawn, ICU, Skia, V8, and WebRTC fixes. | Raised the supported minimum to `^45.7.0` and refreshed the lockfile to 45.7.0. |
| 2 | P2 (dev tooling only) | Dependency audit | `npm audit` reports 10 moderate entries, all from one transitive `glob <=14.0.5` advisory (GHSA-c6wh-w8c3-cv3g) in the electron-builder packaging chain (`@electron/asar` 3.x and the Windows installer helper). `npm audit --omit=dev` reports zero. The current stable electron-builder 26.x still pins the incompatible glob 7 API; forcing glob 14 would break consumers, and audit's suggested downgrade to electron-builder 25.1.8 is not an appropriate safe fix. electron-builder 27 remains an alpha on the checked registry dist-tags. | No unsafe override or downgrade. Keep the existing CI `npm audit --audit-level=high` gate, monitor for a stable builder release that upgrades/removes these paths, then re-evaluate with packaging tests. This finding concerns build-time tooling, not the shipped runtime dependency tree. |
| 3 | P1 | Release workflow | The artifact-only `publish-release` job intentionally has no checkout, but its `gh release` commands did not pass a repository. The Windows build and provenance succeeded, while publication failed on every tag since this job was added. | Pass `--repo $env:GITHUB_REPOSITORY` to view/create/upload/edit and add a regression assertion. Re-run the 1.2.41 tag after the workflow fix merges. |
| — | — | Application findings | No new reproducible functional, path traversal, command injection, arbitrary URL, data exposure, or regression defect was established in the reviewed code and test suite. The app already uses an app-origin renderer with CSP, sandboxing, context isolation, disabled Node integration, navigation restrictions, sender/frame checks, narrow preload methods, validated IPC payloads, fixed upstream download origins, bounded archive processing, transactional config writes, encrypted key storage, and log redaction. | No speculative edits. Existing tests cover these controls and their failure cases. |

## Area notes

- **Functionality and lifecycle:** reviewed six game profiles, setup/preflight, start/stop,
  restart, ports/orphan detection, config preview/commit/backups, Bot Warfare installation and
  recovery, Plutonium/engine updates, key handling, and quit/shutdown coordination. The test
  suite exercises real manager logic with synthetic paths and data; no installed game was
  available for a live launch.
- **Security and privacy:** reviewed the Electron renderer boundary, main/preload IPC,
  path and payload validation, pinned upstream fetches and checksums, archive resource limits,
  key encryption, diagnostics/log redaction, firewall rule allowlisting, and dependency audit.
  The local desktop product does not expose a network API or user-account authentication flow;
  API authentication/session controls are not applicable to this architecture.
- **Network/firewall behavior:** checked the CoD/Plutonium-specific configuration and server
  setup context against upstream documentation, and the firewall implementation against
  Microsoft guidance to scope rules to the necessary program/protocol/port/profile/address.
  Router port forwarding remains an operator/network-edge step and cannot be verified by this
  local manager.
- **UX/UI and accessibility:** source review plus the existing accessibility/layout harness
  covers labels, accessible names, dialogs, keyboard focus, narrow viewport/reflow, pseudo-wide
  text and RTL. The actual Electron smoke could not execute in this environment because the
  Electron binary download failed (`fetch failed`); therefore this pass does not claim a fresh
  axe/layout run or manual screen-reader verification.
- **Performance:** production build transforms 1,585 modules into one 363.02 kB JS entry
  (102.31 kB gzip), 63.98 kB CSS (13.96 kB gzip), and two 23.70 kB WOFF2 font subsets. The
  entry is already modest for this desktop UI; no speculative chunking or UI virtualization
  change was justified. Archive CPU work uses bounded workers and artwork caching is bounded
  and tested.
- **Localization and responsive behavior:** `npm run i18n:extract` completed with 742 keys;
  localization and responsive/RTL cases are included in the suite/harness.

## Verification

| Check | Result |
|---|---|
| `npm test` | 501 pass / 0 fail / 13 skipped (514 total) |
| `npm run build` | Passed; Vite production build completed |
| `npm run lint` | Passed |
| `npm run format:check` | Passed |
| `npm run i18n:extract` | Completed; 742 keys |
| `npm audit --omit=dev` | 0 vulnerabilities |
| `npm audit` | 10 moderate dev-tool findings, one underlying glob advisory; disposition above |
| `tests/packaged-smoke.cjs` | Not run: Electron binary download unavailable in this environment |
| `npm run test:accessibility` | Not run: Electron binary download unavailable in this environment |
| Windows release packaging / live game launch | Not run: Windows/game installation unavailable |

## Current external references

- Electron security guidance: <https://www.electronjs.org/docs/latest/tutorial/security>
- Electron 45.7.0 release notes: <https://releases.electronjs.org/release/v45.7.0>
- OWASP ASVS 5.0.0: <https://owasp.org/www-project-application-security-verification-standard/>
- OWASP API Security Top 10 (2023): <https://owasp.org/API-Security/editions/2023/en/0x11-t10/>
- WCAG 2.2: <https://www.w3.org/TR/WCAG22/>
- Plutonium dedicated-server documentation: <https://plutonium.pw/docs/server/t6/setting-up-a-server/>
- Bot Warfare upstream projects: <https://github.com/ineedbots/iw3_bot_warfare> and <https://github.com/ineedbots/iw4_bot_warfare>
- Microsoft Windows Firewall guidance: <https://learn.microsoft.com/en-us/windows/security/operating-system-security/network-security/windows-firewall/configure>
