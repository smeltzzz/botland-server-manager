# Changelog

Notable changes to botLANd Server Manager are recorded here. This project follows [Semantic Versioning](https://semver.org/).

## 1.2.44

### Application updates and Windows releases

- Add confirmed in-app updates from the official GitHub release channel, with NSIS installer selection, size and SHA-256 verification, approved redirects, and safe shutdown before launch.
- Publish one normalized NSIS Windows installer and a fresh `SHA256SUMS.txt`; remove the retired portable executable and stale release assets.
- Harden update download cleanup and preserve unsaved configuration edits or running servers when an update cannot be installed safely.

## 1.2.42

### Functionality and reliability

- Detect Multiplayer-only Steam installs and artwork across split Call of Duty Steam AppIDs (MW2 `10190`, BO1 `42710`, BO2 `202990`, MW3 `42690`/`42680`/`42750`).
- Scan non-English Steam `zone/` language folders for CoD4, MW2 and MW3 maps instead of assuming `zone/english`.
- Fix mode-file backup listing, restore preview, restore and pruning when an MW3 `.dsr` or BO2 `.cfg` ruleset is missing or damaged.
- Record `launchPath` and `pathSource` on active server instances so running or restarting servers retain their launched folder even if Steam detection changes.
- Surface Bot Warfare `verified`/`installable` pin status in the UI before clicking Install/Update, with a direct link to botLANd Releases when an upstream release awaits a new build.
- Add local loopback UDP `getinfo` live telemetry (current map and player count), live server uptime, friendly Call of Duty map names, one-click Restart, Dashboard bulk Start/Stop, Cod4R interactive console commands, a 500-line filtered console view, one-click `connect` command copy, and proactive UDP port-conflict warnings.

### Security and performance

- Write elevated firewall `result.json` exclusively with `FileMode.CreateNew`, route `openConfig` through `configTarget()` path-safety checks, make `ipc-validate.cjs` an exhaustive action allowlist, terminate timed-out IW4x launcher trees on Windows, and validate/fsync the cached Plutonium updater.
- Tighten log redaction so plain English messages stay intact while bare credential commands remain masked.
- Update Electron to `45.8.1` and Vite to `6.4.6`.
- Skip the discarded pre-window startup broadcast and redundant post-action snapshots, cache `KeyStore.has()` presence by file SHA-256 digest, batch Windows Firewall status reads, and isolate Dashboard card artwork state in a memoized `GameCard`.

### UX, accessibility and Windows desktop polish

- Replace the single global busy lock with scoped per-game busy tracking, bring Dashboard server cards above the fold, compact the sidebar with distinct engine badges (`IW3`/`T4`/`IW4`/`T5`/`IW5`/`T6`), raise the UI typography floor to 12–13 px, and add a directional hero artwork gradient.
- Enhance the Configuration editor with a prominent relative filename, Show in Explorer, sticky save bar with Discard and `Ctrl+S`, `EDITED` field highlights, preserved search queries, CoD `^0`–`^9` hostname color preview, and friendlier Bot Warfare field labels.
- Align native Windows chrome with the dark theme (`nativeTheme.themeSource = 'dark'` outside High Contrast), persist keyboard zoom across restarts, add taskbar progress/running-server overlay signals, and offer opt-in Minimize to system tray and Desktop crash notifications.
- Fix selected-map checkmark and visibility-switch contrast, sticky notice/sidebar focus clearance, missing i18n keys, ARIA landmark/switch/alertdialog semantics, and RTL mirroring.

## 1.2.41

### Security and reliability

- Update the embedded Electron runtime to 45.7.0, including upstream Chromium and platform-component fixes.

## 1.2.40

### Accessibility

- Prevent a pending keyboard-tab focus callback from overriding the main-content focus when navigating between games or back to the Dashboard.

## 1.2.39

### Verification

- Replace a flaky DevTools computed-color check for `prefers-contrast` with a stable stylesheet invariant; keep runtime emulation coverage for the preference itself.

## 1.2.38

### Verification

- Wait for renderer media styles to settle before packaged-smoke assertions for reduced-motion, increased-contrast and forced-colors emulation.

## 1.2.37

### Verification

- Make the release-workflow assertions accept both LF and CRLF checkouts so Windows CI can validate the separated publication job.

## 1.2.36

### Security and reliability

- Reject linked child paths for configuration, starter-config, mode and rotation access while continuing to support game folders selected through a junction.
- Bound config and mode-file reads at 8 MiB, detect file replacements in verification caches, and report oversized server configs as a launch blocker.
- Migrate legacy settings through a flushed temporary copy and exclusive atomic publication, so interruption leaves the old file intact and can be retried.

### UX and accessibility

- Respect reduced-motion preferences when setup navigation scrolls to a server key, announce startup status, and provide feedback when opening session logs fails.

### Release pipeline

- Restrict repository write permission to the artifact-only GitHub Release publication job; preserve repeat-run uploads and publish an existing draft after its assets are refreshed.

## 1.2.28

### Reliability

- Fix a 1.2.26 regression where the Dashboard rendered a literal `` `r`n `` text node left by an editor script; a source-hygiene test now rejects shell escape artifacts in the renderer.

### Performance and packaging

- Artwork is served over a dedicated `botland-art://` scheme instead of base64 data URLs over IPC: covers and headers are downscaled once, cached with ETags, and loaded as `<img>` layers. Cards fall back to the decorative treatment when a cache image is missing instead of showing a blank box.
- The two Barlow Condensed fonts are WOFF2 subsets (about 23 KB each instead of 85 KB), with a committed regeneration script (`npm run fonts:subset`) and Latin unicode ranges.

### Internationalization

- Every renderer string is extracted to a typed English catalog (`src/i18n/en.json`) with `t()`/`tp()` helpers, placeholder checks and an extraction script (`npm run i18n:extract`). Main-process error and log text stays English technical detail by design.
- Locale persists in settings, updates `<html lang/dir>`, and formats times and dates with `Intl`. A language picker appears once a user-facing translation exists.
- RTL layout uses logical CSS properties plus mirrored directional icons. The accessibility smoke adds pseudo and pseudo-rtl passes that assert expansion, sidebar mirroring and no horizontal overflow.
- Schema field labels, hints, choices and section headings can be translated without touching the main-process schema, falling back to the English labels.

## 1.2.26

### Security and packaging

- Serve the renderer from a custom `app://botland` protocol that only returns files inside dist/, and enable grantFileProtocolExtraPrivileges: false; packaged builds now flip every recommended Electron fuse (runAsNode, NODE_OPTIONS, --inspect off; ASAR integrity, onlyLoadAppFromAsar on).

### Reliability

- Keep scanning supported when Steam returns no libraries: the cards still update but a notice explains the scan looked incomplete instead of failing silently.
- File prerequisites (executables, mss32.dll, Bot Warfare archives, mode files) are checked with isFile, so a directory with the right name can no longer satisfy the checklist.
- Launch arguments derive config/rotation names from the profile instead of hard-coded strings.
- Creating a starter config over an existing file reports an actionable message and keeps EEXIST.
- A manual game folder can be replaced with the folder Steam currently reports via "Use detected folder".

### Performance

- Coalesce console lines (80 ms) into one render instead of re-rendering the app per line, and compute configuration edits with key maps instead of scanning every entry per keystroke.

### UI and accessibility

- New console toolbar: filter, pause/resume (with buffered-line count), jump to latest, copy visible output and open the session-log folder; errors keep a text token and paused output is announced politely.
- Skip-to-content link, per-game window titles, dialog focus starts at the heading, review rows read "Before/After" with decorative arrows hidden, map pool is a labelled group, and the main toggles have stable accessible names.
- Explicit disabled-reason text for Bot Warfare actions, forced-colors styling for state chips/toggles, a sticky top bar with elapsed seconds for long operations, and the dashboard notices a no-libraries scan.

## 1.2.25

- Report reduced-opacity/inactive controls as manual-review notes instead of CI failures in the accessibility smoke; a runner can catch a panel mid-transition from disabled to enabled, where the composited colour is not a user-visible state.

## 1.2.24

- Exclude inactive controls from the accessibility audit: WCAG 1.4.3 exempts them, and axe could evaluate a control that was disabled while a panel was still loading.

## 1.2.23

- Re-audit the settled page in the accessibility smoke until two runs agree, and skip inactive controls, so an async panel load that flips a control from disabled to enabled cannot be reported as a contrast failure.

## 1.2.22

- Settle the DOM before the accessibility audit and confirm any violation in a second axe run; a React re-render during the audit could make axe describe a replaced button with colours it never had.

## 1.2.21

- Give the PowerShell-backed firewall script tests a generous process timeout; a loaded CI runner exceeded the old 20 s cap and reported slow startup as a behaviour failure.

## 1.2.20

- Wait for a settled reflow in the accessibility layout audit instead of sampling two frames after a resize/zoom; loaded CI runners could read a torn layout and report a false horizontal overflow.

## 1.2.19

- Make the Bot Warfare download idle-limit regression test timing-tolerant; the 20 ms margins failed on a loaded CI runner while the behaviour under test was correct.

## 1.2.18

### Safety and correctness

- Keep a pending automatic restart when a game-folder change, firewall elevation or Bot Warfare/engine change is in flight: the retry now waits and resumes instead of disappearing without a log or cutoff.
- Refuse to re-point the game folder while its server is running or restarting, so the UI can no longer describe one installation while a different one runs and restarts.
- Bound an interactive Cancel start so a long Plutonium update or slow folder reports that the launch will abort on its own; quitting still waits for the full cleanup.
- Restore configuration backups when the live config is missing or was replaced by a directory, and preview the restore as "missing" with the correct byte counts.
- Flush settings and rotations before their rename, retry transient sharing errors on rotation writes, and replace raw `EACCES`/`EBUSY` Start errors with actionable text.

### Security and hardening

- Bot Warfare Stable installs are pin-or-refuse: a tag newer than the digest pinned in this build is still announced but refused before download. The explicit development channel remains documented as unverified.
- Add Electron fuses for packaged builds (`runAsNode`, `NODE_OPTIONS` and `--inspect` off; ASAR integrity and `onlyLoadAppFromAsar` on) and remove the dev WebSocket origin plus add `form-action 'none'` to the shipped CSP (Vite widens the dev policy only). `grantFileProtocolExtraPrivileges` stays enabled until the renderer is served over a custom protocol; disabling it today makes the packaged window fail to load.
- Migrate `keys.json` and `botwarfare-sources.json` alongside `settings.json`, and honour `safeStorage` `shouldReEncrypt` so keys survive OS key rotation.

### UI and accessibility

- Restore keyboard text zoom (Ctrl+Plus/Minus/0) in releases, declare `color-scheme: dark`, and raise placeholder/meta contrast plus the pointer target size of text actions.
- Make "Start server"/"Stop server"/"Cancel start" accessible names contain their visible labels, give the game tabs real tab semantics and a panel announcement, and add a textual ERROR token to console lines.
- Report "CHECK REQUIRED" with the blocking reason when every checklist step is green but a preflight blocker still refuses Start, and warn on the Overview when no matching inbound firewall rule exists instead of claiming everything looks good.
- Document the new invariants, the accessibility smoke in CI and the pin-or-refuse rule.

## 1.2.17

### Safety and correctness

- Refuse ambiguous chained config commands and quotes before returning config values or writing changes, preventing a trailing secret command from appearing as a non-secret setting. Preserve literal quoted comment markers and block-comment bytes, including duplicate assignments.
- Reject malformed BOM-marked UTF-8 instead of silently replacing invalid bytes; valid encodings, BOMs, mixed line endings and exact-byte backups remain preserved.
- Redact bare unquoted credential commands before delivering or truncating session output.
- Reserve launch identity before installer recovery and prevent folder publication from racing Start, engine updates or Bot Warfare changes. Real recovery recognizes only its exact pre-spawn launch reservation.
- Revoke pending firewall permission on timeout so late UAC approval cannot execute a canceled change. Already-started elevated work retains an unresolved reservation and recovery journal across app restarts until a terminal outcome can be recovered.
- Verify firewall readiness against traced effective ActiveStore policy, refusing duplicate, Group Policy and unprovenanced rules.
- Cancel Bot Warfare Remove if a selected managed file changes before staging. Install/Update/Reinstall retain their intentional overwrite behavior.
- Rename resolved engine transactions into a disposable cleanup namespace before deletion, so interrupted housekeeping cannot damage an active recovery journal. Failed/interrupted external IW4x runs still retain blocking journals.
- Update Electron from 45.2.2 to 45.3.2.

### UI and UX

- Lock rotation controls during Save, preserve drafts across snapshot updates, and bind drafts to their original game folder with an explicit discard/recovery warning after folder changes.
- Reconcile firewall status after asynchronous changes even when navigating to another game or Dashboard during elevation.
- Label saved LAN/Public settings as next-start visibility and separate observed firewall state from the proposed Apply target and its immediate effects.
- Apply conditional-field cleanup consistently in Guided and Advanced configuration views.
- Reveal and focus configuration errors, preserve the distinction between a completed save and a failed reload, and respect reduced motion during navigation.
- Improve contrast for sidebar descriptions, heading counts, map identifiers, rotation labels and console guidance; hide decorative card glyphs from assistive technology.
- Model applied firewall ports in the browser preview instead of silently moving rules when saved ports change.

### Verification and documentation

- Add deterministic security, encoding, installer fault-injection, lifecycle and real-recovery integration regressions, plus deferred synthetic renderer cases.
- Add an offline axe-core accessibility/layout smoke to CI, covering all game Overviews, available editor/rotation/console pages, compact widths and 200% content zoom. Automated results are not a claim of complete accessibility conformance.
- Refresh public screenshots from synthetic data and document safe screenshot generation, verification commands, config compatibility and unresolved-firewall recovery.

## 1.2.16

- Clarify Black Ops 1 joining through the Plutonium server browser rather than suggesting unsupported connection guidance.

## 1.2.15

- Stabilize application columns at compact desktop widths.

## 1.2.13

- Stack game details at compact desktop widths rather than allowing minimum column widths to overflow.

## 1.2.12

- Improve synthetic smoke diagnostics for compact-window overflow.

## 1.2.11

- Prevent Overview content from overflowing compact desktop layouts.

## 1.2.10

- Keep updater reservations through process completion and fix navigation edge cases, with synthetic regression coverage.

## 1.2.9

- Fail closed on unsafe Bot Warfare recovery, uncertain automatic-restart ports, unreadable base configs, and BO1 firewall changes racing a Start. Check that MW3/BO2 base configs execute the generated rotation at the correct path.
- Bound pending session-log writes when disk I/O stalls; keep other servers and the live console responsive.
- Preserve intended map selection across rescans without silently saving vanished selections as all maps. Improve BO1 status guidance, configuration path-change safety, disabled-Start explanations, engine-update readiness, and browser-demo key messaging.
- Extend synthetic regression coverage for config save/restore, map rescans, independent Stop/Cancel, and narrow-window layouts.

## 1.2.7

- BO1/T5 now requires a verified public inbound UDP firewall rule instead of a LAN-only rule. Existing BO1 rules can be updated on the Overview tab; BO1's rule cannot be removed while its server is active. Public access still requires router port forwarding and does not guarantee a server-browser listing.

## 1.2.6

- Moved Cod4R DedRun and IW4x Install/Update buttons from game Overviews into the bottom-left sidebar, alongside Plutonium. Setup checklists now point there and retain the official guide links.

## 1.2.5

### Explicit CoD4 and MW2 engine setup

- Added Install/Update controls for the Cod4R DedRun server executable and the official IW4x launcher. Engine downloads are restricted to official sources, pinned to exact SHA-256 digests and sizes, and never happen automatically on Start.
- The CoD4 action updates only DedRun; use the IW3x hosting guide for required client and fast-file updates. The MW2 action invokes the IW4x launcher with `--skip-launch` after an explicit confirmation; it may update additional IW4x-managed files.
- Engine work blocks same-game Start, restart, folder changes and Bot Warfare changes. Existing unknown executables require confirmation; failed or interrupted external IW4x updates retain a journal and block Start rather than attempting an incomplete rollback.

## 1.2.4

- Fixed BO1 LAN firewall readiness and unsafe firewall-rule removal; hardened Plutonium updater integrity and concurrency and key redaction at log truncation boundaries.
- Preserved unsaved configuration/rotation drafts after an installation disappears and improved map-scan recovery, setup action availability, accessibility and narrow layouts.

## 1.2.3

### Firewall

- Fixed "The firewall change failed: Firewall rule is not owned by botLANd." after pressing Update firewall rule. Rules made by the old launcher scripts (same `botLANd <Game> UDP` name, no owner or description) can now be replaced in one click with **Replace with botLANd rule**. The replacement is created and verified as a botLANd-owned rule before the old one is removed; only a rule with that exact fingerprint qualifies, and duplicates, Group Policy rules and any other unmarked rule are still refused.
- **Remove rule** now stays available whenever a rule exists, including a mismatched or old-launcher rule. Previously it was hidden whenever the rule did not match the server's visibility and port, so such a rule could not be cleared from the app.
- The panel explains when an existing rule came from the old launcher, and that it allows connections from any address.

## 1.2.2

### Bot Warfare

- Removed previous managed versions. Install, Update and Reinstall now always provide the latest Bot Warfare and overwrite every Bot Warfare file in place, including files you edited, waypoints that already existed and unrecognized mods. Nothing is kept as a backup and the **Previous managed version** list and **Restore previous** button are gone.
- Version history folders (`.botland-versions-*`) left by earlier releases are deleted automatically the next time that game's Bot Warfare is checked, installed or removed.
- An interrupted or failed install still rolls back to the files that were there before it started. Remove still skips a managed file you edited.

## 1.2.1 (2026-11-10)

### Plutonium keys

- Fixed the unusable server-key paste when stored keys cannot be read. The key store now reports why (unreadable, damaged, or encryption unavailable), and the paste form stays available to replace an unreadable key.
- **Reset key storage** keeps a damaged `keys.json` aside instead of discarding it.
- The green **Paste key** button now explains what is wrong instead of doing nothing.
- A failed key save restores the previously stored key.

## 1.2.0 (2026-11-10)

Standalone-setup release. It also carries the bug-fix and polish work from sweeps 7 and 8; see [`docs/sweep-7-plan.md`](docs/sweep-7-plan.md). (Previously tracked here as "1.1.1 (unreleased)".)

### Standalone setup

- botLANd is now the only tool needed to set up and run servers. The legacy scripts folder setting and **Import from legacy launcher** were removed; keys are pasted on the game page. An old scripts folder saved in settings is ignored.
- Each game page has a click-by-click setup checklist (find the game, engine, Plutonium, server key, Bot Warfare, server config, maps, firewall rule, Start). Dashboard cards show **Finish setup** instead of a disabled Start.
- botLANd installs and updates Plutonium itself using the official, SHA-256-pinned updater: automatically before a Plutonium server starts (at most every six hours) and from the sidebar's **Update Plutonium** button.
- Server cards use the wide Steam hero art with the game's logo instead of a cropped portrait cover, and the game page header shows more of its artwork.
- The Configuration tab no longer overflows sideways when the config file path is long.

### Fixed

- Stop and Cancel start stay available for every server while another action (a Bot Warfare download, a firewall prompt, a folder picker) is in progress.
- An install interrupted before its journal was written no longer blocks every Bot Warfare action until a hidden folder is deleted by hand.
- A failed update check (offline or rate limited) is retried after about 10 minutes instead of being cached for 18 hours, which could also disable CoD4 development installs.
- Stray files or a half-deleted version in the Bot Warfare version history no longer break status, install, remove or restore.
- A successful Bot Warfare install is no longer reported as failed when only the final cleanup fails; real rollback failures name their cause and journal folder.
- Crash recovery works when the game folder path differs only in letter case.
- Config backups can be listed, restored and pruned for games reached through a junction (for example, moved to another drive). Symbolic or hard-linked config files are refused with a clear message instead of being silently replaced.
- MW3 and BO2 no longer fail the rotation `exec` check when their base config is saved as UTF-16.
- Config saves and backup restores of the same file can no longer interleave.
- Read-only or locked config folders report a clear message on save and restore; pruning reports how many backups were removed when some cannot be.
- A completed restore or starter-config creation is no longer reported as failed when only the status refresh fails.
- The remainder of an over-long server output line is discarded instead of being logged without its setting name, and player GUIDs in `games_mp.log` event lines are redacted.
- A UAC prompt left open past the timeout reports that the firewall change may still apply, and the rule status is re-read after any firewall error.
- Removing a firewall rule asks for confirmation, with explicit wording for Black Ops, whose rule is its only LAN guard.
- The restart panel's attempt number matches the console, and a restart blocked by preflight no longer claims the retry limit was reached.
- Key import shows why it failed and is disabled until a scripts location is chosen.
- Update-check status is shown in plain language instead of internal codes.
- The configuration tab no longer flashes an error when it opens, and offers Retry when a config cannot be opened.
- Long values in the save review wrap instead of being clipped.
- A server's own socket is no longer reported as a possible unmanaged process while it is starting or stopping.
- Remove and Restore no longer clear the Bot Warfare update badge incorrectly.
- Session logs keep working when an old log file is locked, and stop retrying after a failed write.
- Smaller wording and accessibility fixes: "Save 1 change", "Takes effect the next time the server starts", "Set up", Black Ops visibility explanation for screen readers, Console tab available for a running server whose folder disappeared, and covers that survive one unreadable image.

## 1.1.0 (2026-11-07)

Bug-fix and polish release. Full-pass error, bug, UI and UX sweep; see [`docs/sweep-5-plan.md`](docs/sweep-5-plan.md) and [`docs/sweep-6-plan.md`](docs/sweep-6-plan.md).

### Fixed

- Redact secrets printed with `seta`, `sets`, `setu`, `+seta` and quoted bare console commands in session logs, not just `set` and `+set`.
- Read and save UTF-16LE/UTF-16BE configs while preserving their BOM, byte order and line endings.
- Create missing starter configs on game folders formatted without hard-link support, such as exFAT and FAT.
- Re-arm periodic possible-orphan scanning when a quit-time stop cannot stop every server.
- Find Steam artwork when Steam is installed outside the default Program Files location.
- Accept `set KEY = VALUE` and quoted launcher assignments in addition to the original legacy syntax.
- Prompt before closing the window when a configuration or rotation draft has unsaved edits.
- Possible-unmanaged-process warnings no longer print "PID null". When the owning process
  cannot be identified (the two address families disagree, or one query failed), the
  warning now says so plainly and the snapshot type admits a missing PID.
- Dashboard server cards respond to a click again. The cards were styled as clickable and
  every control inside them stopped event propagation, but the card itself had no handler,
  so clicking the artwork, title or body did nothing.
- A renderer exception now shows a recovery screen with a reload button instead of leaving
  a blank window.
- The connect-address panel asks you to choose an interface when several are available
  instead of claiming no address exists.
- A map search with no matches no longer suggests checking your game folder.
- Cover and header artwork can be reset independently, so restoring Steam art for one no
  longer discards a custom image chosen for the other.
- The browser preview uses each title's real game mode names (CoD4/MW2 `war`, WaW/BO1
  `tdm`, IW5 ruleset names) instead of one shared list.
- The server launch control now displays a disabled "Stopping…" stop button when a server is stopping instead of abruptly flipping to a disabled "Start server" button. While a launch is being cancelled, the button now indicates "Cancelling…".
- The server console status and terminal indicator accurately report `STARTING` and `STOPPING` instead of claiming the server is `OFFLINE` and `IDLE` during startup and shutdown.
- Ambiguous UDP listeners (`pid: null`) on a port belonging to a running managed server are no longer falsely reported as unmanaged rogue processes.
- The connect address panel now correctly directs the user to "Choose an interface above" when multiple network adapters are available.
- Enforce the 18-slot limit on both player slots and bot fill targets in the configuration workspace and browser demo for MW2, MW3, and BO2.
- Clearing or backspacing an unset configuration field without a schema default is no longer falsely marked as a dirty edit.
- Localize Bot Warfare manifest and version timestamps in the UI instead of rendering raw ISO 8601 strings.
- Add dismiss buttons to configuration notices in the configuration workspace.
- Accurately track active ports in the browser preview fixture for simulated server runs and firewall checks.

### Changed

- The test suite also runs on non-Windows developer checkouts: config-fixture cleanup no
  longer leaves `LOCALAPPDATA` set to the literal string `undefined`, and the Windows path
  and registry assertions are pinned or platform-gated instead of failing off Windows.

## 1.0.0 (2026-11-05)

First public release.

- Detect installed Steam games and compatible server engines, with a manual game-folder fallback and first-run checklist.
- Launch and stop servers directly without the legacy launch scripts. Plutonium keys can be saved with Electron `safeStorage` or explicitly imported from a private launcher.
- Create missing starter base configs without overwriting existing files, including the required MW3/BO2 rotation execs.
- Install, update, reinstall, remove, and restore Bot Warfare for all six games, with official-source ZIP validation, the Cod4R `clientid` patch, per-file backups and rollback, preserved user-edited waypoints, and release-update checks.
- Edit server, bot, match, and mode settings with preview tokens, byte-for-byte backups, preserved encodings and line endings, and protection against saving over external changes. Restore or prune individual config backups on request.
- Build per-game map rotations, enforce title-specific slot caps, switch each server between LAN-only and Public launch modes, and manage matching Windows Firewall rules.
- Copy local connect addresses, follow source-labelled file logs, keep bounded redacted session logs, opt in to crash restart with backoff, use Cod4R console-first graceful stop, and show read-only possible-orphan warnings.
- Journal Bot Warfare file changes for interrupted-update recovery, stage confirmed firewall replacements before removing previously marked rules, and keep running servers controllable if an installation disappears.
- Package NSIS and portable Windows executables, published with SHA-256 checksums and GitHub build-provenance attestations.
