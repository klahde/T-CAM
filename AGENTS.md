# AGENTS.md — TrailCam project instructions

Read these before making changes:

1. docs/state-of-play.md — verified current behaviour, completed work, and what remains.
2. docs/design.md — settled design decisions and their reasoning. Do not relitigate a decision without new evidence.
3. docs/product-vision.md — the user's complete product goals and non-negotiable product principles.
4. docs/roadmap.md — phased priorities, dependencies, and acceptance criteria.
5. docs/environmental-intelligence.md — required 24-hours-before/at/24-hours-after weather, solar, and lunar data design.
6. README.md — user-facing purpose, commands, and safety expectations.
7. CLAUDE.md — detailed architecture, platform-specific traps, and test guidance. Its guidance applies to Codex too.
8. docs/codex-handoff.md — current context for the active user's local setup and immediate next work.

## Working style

- The user's local project is C:\Users\KeithLahde\TrailCam. Work directly in this checkout when running locally.
- The user prefers complete implementations, not instructions to manually edit or paste code. Make changes, run relevant tests, and report exactly what changed and what remains.
- Before every change, inspect git status --short and understand existing modifications. Preserve unrelated user work. Never reset, clean, stash, or overwrite user changes without explicit approval.
- Make small, coherent changes. Add or update tests with each behaviour change. Run focused tests, then node --test when practical.
- Update docs/state-of-play.md when a feature is completed, including how it was verified. Update docs/design.md only for a genuinely new or changed design decision.
- Do not claim a feature was tested in a real browser, with real cameras, or against live services unless that test was actually performed.
- Ask one concise question only when a required product decision cannot safely be inferred. Otherwise proceed with sensible, reversible choices.
- Inspect existing capabilities before implementing roadmap items. The map, camera-facing, manual pin correction, stands, weather, terrain, and planning already have substantial implementations; extend them rather than duplicating them.

## Privacy and data safety — critical

This is a public GitHub repository, but actual camera data is private.

- Never commit, print, paste into chat, or upload real camera coordinates, camera IDs, SIM/IMEI identifiers, account details, photos, or raw API payloads.
- Never use or request --raw diagnostic output. Redacted diagnostics are the default.
- The local spypoint-data directory, SQLite database, downloaded photos, and credential files must remain untracked and private. Check git status --short before committing.
- Never ask the user to paste their SpyPoint username/password. Their .credentials.xml is encrypted with Windows DPAPI and must stay local.
- Do not read, print, or transmit .credentials.xml. If an authenticated local sync is needed, use the project's safe launcher or ask the user to run the established local sync flow.
- Never put real GPS coordinates in fixtures, documentation, tests, screenshots, logs, or commits. Use the invented fixture cluster documented in CLAUDE.md.
- Treat camera locations and photos as sensitive property information. Do not add cloud services, telemetry, external image uploads, or remote access without explicit discussion and approval.

## Preserve the local security setting

The user's local Start-TrailCam.ps1 contains an intentional, uncommitted security change: it binds the server to 127.0.0.1 rather than 0.0.0.0. Preserve it. Do not overwrite it, revert it, or broaden network exposure. The server should remain local-only unless the user explicitly approves a different access design.

## Architecture and implementation constraints

- This is a zero-dependency Node.js application using flat .mjs modules and built-in node:sqlite; there is no package.json, bundler, or framework.
- Follow the supported Node version and actual project conventions documented in README.md and CLAUDE.md. Do not introduce dependencies casually.
- SQLite schema migrations are append-only. Never edit a migration that has shipped; add a new migration.
- Keep machine-generated camera-AI claims distinct from human-confirmed detections. Never silently promote a machine guess into a human sighting.
- Do not infer a buck's identity from image similarity or automatically merge individual deer. Buck identity is manually confirmed by the user.
- Missing data means unknown, not zero. Avoid plausible-looking guesses when a provider does not supply a field.
- Keep forecast weather distinct from observed historical weather. Environmental context must retain source, units, timestamp, location basis, and completeness/quality.
- Camera direction describes the camera's field of view, not deer travel direction. Camera sightings do not prove a path between cameras or a stand.
- For generated browser scripts/templates, follow escaping and compilation rules in CLAUDE.md; page-script tests are important.
- Restart the server after source changes because page templates are assembled at startup.

## Git workflow

- The user's writable fork is klahde/T-CAM; upstream KS-Three/T-CAM is read-only.
- Do not push to upstream. When a remote GitHub workflow is needed, target the user's fork.
- Do not create commits or push changes unless the user has asked for that workflow or the task clearly authorizes it. For normal local Codex work, edit and test in the local checkout and show results.
- Preserve existing branches and local changes.
