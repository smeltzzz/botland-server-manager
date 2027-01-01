# Security policy

## Reporting a vulnerability

Do not disclose vulnerabilities or secrets in a public issue. Use GitHub's **Report a vulnerability** (private vulnerability reporting) for this repository if enabled. If it is not enabled, contact the maintainers privately through the repository owner's profile and ask for a secure reporting channel before sharing details. Do not email a key or upload a config containing secrets to a public tracker.

Include the affected version, impact, and a minimal reproduction with synthetic data. Allow the maintainer time to investigate before publishing details. If a server key has been exposed, rotate it with the provider immediately; deleting a post or commit does not invalidate the key.

## Supported versions

Security fixes target the latest release. Always run the latest published version.

## Threat model note

Plutonium keys saved in botLANd are encrypted for the current Windows user with Electron `safeStorage` and kept separate from ordinary preferences. botLANd never reads batch launchers. Plutonium still requires the key on the game process command line, so keep process diagnostics and screenshots private.

The Plutonium updater (`plutonium.exe`) is downloaded only from `cdn.plutonium.pw` over HTTPS, redirects are limited to `plutonium.pw` hosts, and the file must match a pinned SHA-256 digest before it is saved or run, because its signing certificate does not chain to a trusted root. It runs with `-update-only`; botLANd closes only the Plutonium launcher process that this updater started.


Installed-app updates are separate from Bot Warfare, engine, and Plutonium updates. A manual check queries only the official `smeltzzz/botland-server-manager` GitHub latest-release endpoint. Only the recognized NSIS installer asset is eligible; its metadata must have an approved official download URL and GitHub SHA-256 digest. Downloads are size-limited, redirects are restricted to approved HTTPS GitHub release endpoints, and the digest and byte count are checked again after download. The installer is launched only after explicit renderer confirmation, the normal managed-server/mod-work quit safeguards, and Electron’s approved `will-quit` handoff. Renderer-supplied URLs, silent replacement, and portable-EXE downloads are not supported.

The renderer is served from the custom app://botland scheme (only files inside dist/) and artwork from botland-art://. The artwork handler accepts only GET/HEAD for the artwork host, an allowlisted game id and cover|hero|logo; the file is resolved by the main process from Steam's cache or a user-selected image, never from URL text. The scheme is standard+secure but has no fetch or CORS privileges, and the CSP allows it only for img-src. Images are downscaled and cached with ETags; no image bytes are encoded into IPC payloads. font-src is limited to the bundled WOFF2 subsets.
Bot Warfare downloads happen only after a user action and use the official ineedbots GitHub repositories and GitHub's release-asset CDN. Archives are size-limited and rejected for unsafe ZIP paths. A **Stable** install is accepted only when its bytes match the digest pinned in this build: a newer upstream release is announced but refused until a botLANd release pins it. The explicitly selected **development** channel is not digest-verified and requires the Advanced panel. An install, update or reinstall overwrites every Bot Warfare file in the target folder with the latest version, including edited files and existing unmanaged copies; no copy of the replaced files is kept. Unrelated files in the folder are not touched. Updates publish individual files with in-process rollback, so a failed or interrupted update returns to the files that were there before it started. Updates are still per-file rather than a single atomic directory swap, but a durable adjacent journal lets the next status/action recover interrupted changes. A damaged journal or a conflicting external edit fails closed; inspect the retained staging files before retrying. Windows cannot guarantee directory-entry durability after sudden power loss.

Engine output is also tailed from known log files and saved in bounded per-session files under Electron userData. Keys and common password/GUID fields are redacted before display or disk writes, but log redaction is best effort and can miss unusual formats or secrets split across multiple lines. Never upload raw session logs or config backups (which may contain plaintext engine secrets) without reviewing them.
