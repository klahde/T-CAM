# Codex handoff — current project status

Updated 2026-12-15.

## User and local environment

- The active user maintains the writable fork klahde/T-CAM.
- Local checkout: C:\Users\KeithLahde\TrailCam.
- Windows PowerShell 5.1; Node.js v26.15.0; Git 2.56.1.
- Local project data is in the gitignored spypoint-data directory, including trailcam.db and photos.
- The user's local Start-TrailCam.ps1 has an intentional uncommitted change binding the server to 127.0.0.1. Preserve it.
- The user has an encrypted DPAPI .credentials.xml; never request or expose its contents.
- User prefers that Codex implement changes directly, run tests, and provide concise results rather than asking them to copy/paste source edits.

## Current Git state at handoff

The latest shared main commit is 908ccb6629d5f50fe995e2f0c7d3f316a6a54758 (short SHA 908ccb6), including the GPS pin override timestamp diagnostic. The user's local checkout was just fast-forwarded from 50c101b to 908ccb6.

Remote setup in the user's local checkout:
- origin points to upstream KS-Three/T-CAM (read-only).
- fork points to klahde/T-CAM (writable).
- Work against the user's fork, never push to upstream.

Before doing anything, run git status --short and preserve the local Start-TrailCam.ps1 modification. Do not assume the working tree is clean.

## What the application does

TrailCam is a local-first trail-camera and hunting analysis application:
- Syncs SpyPoint cameras and photos to the local machine.
- Stores camera, photo, detection, buck, property, stand, weather, and hunting records in SQLite.
- Provides a map/dashboard, photo review queue, season journal, tonight/sit planning, weather/radar, and analysis tools.
- Uses Node built-ins and no package dependencies.
- Main pages: /, /review, /journal, and /tonight.
- Local dashboard: http://127.0.0.1:8787.

Read README.md, CLAUDE.md, docs/design.md, and docs/state-of-play.md for the authoritative architecture and feature history.

## GPS investigation — paused until spring

The user installed six SpyPoint FLEX-M2 cameras last week. All six:
- Have GPS enabled in camera configuration.
- Run firmware V1.0.5.
- Show GPS Coordinates as N/A in the official SpyPoint app.
- Have no GPS coordinates in the camera documents returned by the currently used private API, and inspected photo metadata also had no location fields.

Five cameras communicate and sync around 5:00 AM; one camera has no cellular signal and is not updating. The map has not shown any cameras since installation. The user does not plan to visit the cameras during winter. Do not ask them to go to the cameras, power-cycle, reset, or test outdoors until spring. Do not spend current development effort chasing GPS or invent endpoint names. Return to field GPS diagnosis in spring.

T-CAM has manual pin correction support. A diagnostic showed a saved manual override for Middle Pasture at 2026-12-15T21:29:02.717Z (UTC = 3:29 PM CST), but do not assume who created it. GPS work should remain isolated from unrelated feature development.

## Immediate development priority: ranked buck choices in review

The next code task is the unfinished item already called out in docs/design.md section 4:

- The review page lets the user name a confirmed deer detection as a known buck.
- The current buck list comes from allBucks(db) and is alphabetically ordered.
- The design calls for ranking buck choices by which bucks have actually been seen on the current camera recently and at a similar time of day, with useful counts shown.
- This should be a prior derived from the user's own confirmed records, not an image-recognition or identity guess.
- Do not automatically assign a buck. The user must make the identity decision.
- Inspect the current query/data model and existing tests before implementation. Design a transparent, testable ranking (including sensible fallback ordering for bucks with no relevant history), add tests, and update state-of-play documentation.
- Consider the right grain carefully: confirmed human detections only, and sightings/visits rather than counting every frame in a multi-photo burst as a separate independent encounter. Follow the existing visit model and design document.

## More planned work

The user also has additional feature ideas they intend to describe. Do not invent or start a long list of unrelated features. First complete the ranked buck-choice improvement, then ask for and capture the user's other ideas. Keep a small prioritized roadmap and discuss trade-offs before major scope changes.

Future work already contemplated:
- Individual buck sighting history and statistics.
- Compare buck activity across cameras and time of day.
- Camera activity summaries by hour/day, while distinguishing inactivity from offline/no-signal cameras.
- Weather correlations using stored hourly weather history, with quiet hours as the comparison/control sample.
- Improve camera map/management without requiring GPS; revisit real GPS coordinates in spring.

## Test and run commands

From PowerShell:

    Set-Location "$HOME\TrailCam"
    node --test

For a focused test:

    Set-Location "$HOME\TrailCam"
    node --test .\test\individuals.test.js

Start the server without triggering another camera sync:

    Set-Location "$HOME\TrailCam"
    node .\serve.mjs --host 127.0.0.1 --port 8787 --open

Or use .\start-trailcam.cmd when a sync and hunt-plan refresh are intended. Stop the server with Ctrl+C. Restart it after source updates; modules and page templates are loaded at startup.

The user previously reported 1,011 tests passing, but always run the current suite rather than assuming the count remains unchanged.
