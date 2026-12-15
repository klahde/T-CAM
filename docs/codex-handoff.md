# Codex handoff — current user and product direction

Updated 2026-12-15.

## User and local environment

- Writable GitHub fork: klahde/T-CAM. Upstream KS-Three/T-CAM is read-only.
- Local checkout: C:\Users\KeithLahde\TrailCam.
- Windows PowerShell 5.1; Node.js v26.15.0; Git 2.56.1.
- Local project data is in the gitignored spypoint-data directory, including SQLite database and photos.
- The user's local Start-TrailCam.ps1 has an intentional uncommitted security change binding the server to 127.0.0.1. Preserve it.
- The user has encrypted DPAPI credentials in .credentials.xml. Never request, read, print, or transmit them.
- User wants Codex to implement changes directly, run tests, and explain results plainly. Do not make the user manually edit source files.
- User is a beginner with PowerShell. Give exact short commands only when needed.

## Before doing anything

Run git status --short, inspect current branch/remotes/recent commits, and preserve all existing changes. Do not assume the checkout is clean. Never reset, clean, stash, or overwrite local changes.

Read:
- AGENTS.md
- docs/product-vision.md
- docs/roadmap.md
- docs/environmental-intelligence.md
- docs/state-of-play.md
- docs/design.md
- README.md
- CLAUDE.md

The three product documents are the durable source of truth for the user's future goals. This handoff is operational context, not a substitute for those specifications.

## Current project and user setup

T-CAM is a local-first trail-camera and hunting-analysis application. The user currently has six SpyPoint FLEX-M2 cameras. Five have been communicating; one has had no cellular signal. The user has said all six show GPS Coordinates as N/A in the SpyPoint app. The user does not plan to visit cameras during winter.

Do not ask the user to go to cameras, power-cycle, reset, or conduct field GPS tests during winter. Physical camera GPS troubleshooting is paused until spring. Do not spend current development time inventing API endpoints or chasing GPS. Manual map placement is an important product requirement and must work independently of device GPS.

The user's actual photos, camera identifiers, coordinates, account data, and credentials must remain local and private. Never request --raw diagnostics or ask the user to paste credentials.

## Existing application capabilities — inspect before changing

The repository already documents substantial features. In particular:
- Full-screen interactive map, multiple basemaps, offline tile caching, property/parcel boundaries, LiDAR/terrain, scouting markers, fields, routes, and measuring.
- Stands, shooting lanes, wind suitability, walk-in routes, track recording, sit planning, and hunting journal.
- Camera records/status/health, manual camera pin correction, camera-facing bearing/detection cone, and photo review.
- Human-confirmed detections separate from camera AI claims.
- Named bucks and buck review workflow.
- Weather/forecast functionality and a design decision for hourly weather including quiet hours.
- An installable/offline-oriented /tonight experience.

Do not rebuild camera pins, arrows, stands, weather, or PWA foundations without first inspecting their current implementation and documenting the precise gap.

## Recent buck-ranking work — user-reported

The user reports that the ranked buck-choice feature was implemented and verified:
- Ranks bucks using confirmed visit-level sightings on the current camera.
- Prioritizes time-of-day matches within ±2 hours.
- Excludes AI guesses and duplicate burst photos.
- Shows same-time/recent counts and explains ranking.
- Keeps alphabetical fallback.
- Focused review/page tests: 37 passed.
- Full test suite: 1,013 passed.
- Preserved the localhost-only Start-TrailCam.ps1 change.
- No camera data, photos, credentials, or GPS data were accessed.

Verify the actual checkout and current tests before assuming this work is present in the current branch. If present, preserve it and update state-of-play if that has not already been done.

## User's complete next-stage goals

The user wants T-CAM to become an integrated hunting platform, not a collection of disconnected tools. Read docs/product-vision.md and docs/roadmap.md for full detail.

Key requirements:
1. Camera pins: manually place each physical camera, associate it to the stable provider camera record, edit/move it without losing photo history, and retain provider GPS separately from manual correction.
2. Camera direction: directional arrow/bearing, rotatable and clearable, with field-of-view where appropriate. Existing facing/cone code may already cover much of this.
3. Stands: manage locations and direction; preserve existing stands, shooting lanes, wind analysis, routes, and journal links.
4. Weather: automatically populate after camera sync, using the camera's effective location and each photo's actual capture timestamp.
5. Environmental window: for every photo/visit, include 24 hours before, conditions at the photo time, and 24 hours after. Include weather, pressure/wind trends, precipitation, cloud cover, humidity, and other reliable fields.
6. Moon/solar: include moon phase and illumination, moonrise/moonset, lunar transit where reliable, sunrise/sunset, twilight, and time relative to these events.
7. The 24 hours after a new photo cannot be fully historical at import. Mark it pending and fill elapsed hours on later refreshes. Never silently substitute forecast values for observed history.
8. Store hourly weather for quiet/no-photo hours as well, so activity rates have a valid control population.
9. Buck profiles and cross-camera confirmed sighting history.
10. Deer activity heat maps by selectable time chunks, species/buck, camera, property, and date range. Use visit-level counts and show camera coverage; do not treat offline periods as zero activity.
11. Explainable AI recommendations for stand choice, timing, camera placement, and camera/stand direction. Suggestions must show evidence and uncertainty and require user approval.
12. iPhone use. Assess and extend the existing responsive PWA first. Same-Wi-Fi and away-from-home access are separate; do not expose localhost or add cloud hosting/remote access without explicit security/product approval.
13. Camera health and configurable alerts.

## Recommended immediate work

Start with Phase 0 in docs/roadmap.md: orient to the active checkout, verify the ranked buck feature, and audit existing camera map/facing/stand/mobile/weather capabilities.

Then propose the smallest Phase 1 implementation gap. The user asked to begin with the interactive map/camera placement experience, but the repo already has manual pin correction and camera-facing arrows/cones documented. Determine whether the remaining gap is a camera-specific manual placement flow, provider-camera association UX, persistent location history, clarity of the direction arrow, or something else. Do not assume or duplicate.

The next major foundation after spatial audit is environmental intelligence. Follow docs/environmental-intelligence.md precisely.

## Product and technical guardrails

- This is a zero-dependency Node.js application with flat .mjs modules and built-in node:sqlite; no package.json/framework/bundler.
- SQLite migrations are append-only.
- Keep camera AI claims distinct from human-confirmed sightings.
- Never automatically assign or merge buck identities.
- Use visit-level observations for movement counts; do not count every burst frame independently.
- Store hourly quiet periods and use camera liveness/quota coverage as denominators.
- Missing data means unknown, not zero.
- Separate forecasts from observed history.
- Camera bearing describes where the camera points, not deer movement direction.
- Do not claim a camera photo proves a deer travelled to a stand or between cameras.
- Do not add cloud photo upload, telemetry, credentials sync, or public remote access without explicit approval.
- Use synthetic coordinates in tests/docs. Never commit real camera coordinates, photos, camera IDs, SIM/IMEI, account data, raw API payloads, or credentials.
- Preserve the local server binding to 127.0.0.1.

## Commands

Full tests:
    Set-Location "$HOME\TrailCam"
    node --test

Start the server without triggering a camera sync:
    Set-Location "$HOME\TrailCam"
    node .\serve.mjs --host 127.0.0.1 --port 8787 --open

Stop with Ctrl+C. Restart after source changes because modules/page templates load at startup.

Do not use the full launcher unless a camera sync and hunt-plan refresh are intended.
