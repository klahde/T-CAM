# T-CAM development roadmap

Updated 2026-12-15. Read product-vision.md for full user intent and environmental-intelligence.md for the weather/lunar technical specification.

## Guiding rule

Before implementing any roadmap item, inspect the current code and database and identify what already exists. This repository already has substantial mapping, camera-facing, stand, weather, terrain, and planning functionality. Do not rebuild an existing capability just because it appears here.

Each slice must keep the application working, add focused tests, run the complete node --test suite, verify UI work in a browser using the existing CDP harness where possible, and update docs/state-of-play.md with what was actually verified.

## Current baseline

The repository documents:
- Full-screen interactive map with satellite/other basemaps, offline tile caching, property/parcel layers, LiDAR/terrain, scouting markers, fields, routes, and measuring.
- Stands, shooting lanes, wind suitability, walk-in routes, track recording, sit planning.
- Camera records/health, manual GPS pin correction, camera-facing direction/detection cone, and photo review.
- Human-confirmed detections distinct from camera AI claims; named bucks and buck review.
- Weather/forecast and a design decision for hourly weather including quiet hours.
- An installable/offline-oriented /tonight experience.

Recent user-reported work: ranked buck choices have been implemented using confirmed visit-level sightings on the current camera, prioritizing time-of-day within ±2 hours, excluding AI guesses and duplicate burst frames, showing counts/reasons, and retaining alphabetical fallback. User reports 37 focused tests and 1,013 full-suite tests passing. Verify the feature and current suite in the active checkout; do not assume the report proves the current branch state.

## Phase 0 — orient and reconcile

1. Inspect git status --short, branch, remotes, and recent commits. Preserve all existing work.
2. Read AGENTS.md, CLAUDE.md, README.md, docs/state-of-play.md, docs/design.md, this roadmap, and docs/environmental-intelligence.md.
3. Verify the ranked-buck feature exists and its reported tests pass.
4. Inspect current schema/API/UI for stable camera identity, manual pin correction, camera facing, stand orientation, hourly weather, solar/lunar calculations, and PWA/mobile support.
5. Correct stale handoff/status documentation only when verified.
6. Report existing capability, remaining gaps, and the smallest next implementation before coding.

## Phase 1 — camera map and spatial record completion

Goal: every physical camera is reliably placeable and directionally represented without relying on GPS.

Existing manual pin correction and camera-facing/detection-cone functionality are documented. Extend these rather than duplicate them.

Acceptance:
- Each synced provider camera maps to one stable internal camera record.
- User can find/select a camera and place/correct its marker manually.
- Provider GPS and manual effective position remain distinct when both exist.
- Manual position and direction survive sync and rename.
- Direction is an editable bearing/arrow with an explicit unset state; rotate and clear work.
- Field-of-view is understandable and adjustable where supported.
- Camera details expose identity, placement, direction, and health.
- Historical photos/sightings remain associated after camera move/rename.
- Historical spatial analysis can identify the location effective at capture time if the camera was moved.
- No real coordinates in fixtures or docs.

Browser verification: use synthetic camera/provider records; place, associate, rotate, reload, simulate sync/upsert, and verify marker/facing persist.

## Phase 2 — stand and property map completion

Goal: make the map the trusted spatial workspace.

Reuse current stands, scouting, routes, fields, boundaries, terrain, and property functionality.

Acceptance:
- Create/edit/move/delete stands without breaking journal/history.
- Record stand orientation where meaningful.
- Keep stand facing distinct from shooting lanes.
- Preserve stand notes/type/access/wind suitability.
- Camera-to-stand relationships are labelled proximity/coverage, not proof of deer travel.
- Property boundaries and ground selection remain consistent.
- Mobile map controls work at iPhone dimensions.

## Phase 3 — environmental intelligence foundation

Goal: associate complete environmental timelines with photos/visits and retain quiet-hour control data.

Follow environmental-intelligence.md.

Acceptance:
- Store hourly weather for relevant camera locations, including hours without photos.
- Backfill T-24h through photo time.
- Associate photo-time conditions using a documented method.
- Track and fill T through T+24h as hours become historical.
- Include solar and lunar context over the same period.
- Distinguish observed historical data from forecasts.
- Store source, units, timestamp, retrieval time, quality, and completeness.
- Use idempotent upserts, bounded retries, resumable backfills.
- A successful camera sync queues environmental updates for new photos and pending windows.
- Weather failure never fails camera/photo sync.
- Keep quiet-hour exposure and camera liveness as analysis denominators.

## Phase 4 — buck profiles and cross-camera history

Goal: useful longitudinal records for manually named bucks.

Acceptance:
- Profiles, first/last confirmed sighting, visit/photo counts, cameras, time-of-day, season, and supported environmental summaries.
- Chronological cross-camera sighting timeline with time gaps/distances.
- Possible movement is labelled as inference, not a known route.
- Only user-confirmed identity feeds named-buck history.
- Corrections/unassignments are auditable where the schema permits.

## Phase 5 — deer activity heat maps

Goal: show where deer have been photographed in selected time windows.

Acceptance:
- Configurable time buckets with defaults in product-vision.md.
- Filters for species, named buck, camera, property, dates, season, day/time.
- Visit-level counts, not burst-frame counts.
- Display monitored camera-hours/days and sample sizes.
- Offline, quota-dark, silent, and unknown periods are not treated as confirmed zero activity.
- Explicitly explain that map density is observation density, not continuous tracking.
- Works on desktop and iPhone map layouts.

## Phase 6 — environmental correlation and activity analytics

Analyze activity against temperature/change, wind/gusts, pressure/trend, humidity, precipitation/snow, cloud cover, sunrise/sunset/twilight, moon phase/illumination/rise/set/transit, season/rut, and camera uptime/coverage.

Acceptance:
- Compare visit rates against monitored quiet hours, not raw photo totals.
- Show sample size, exposure, date range, and missing data.
- Separate correlation from causation.
- Refuse or qualify low-sample comparisons.
- Allow comparison by camera, buck, species, season, and time bucket.
- Account for confounding such as date, rut, pressure, camera placement, vegetation, and season.

## Phase 7 — explainable hunting intelligence

Goal: combine forecast-based WHEN and observation-based WHERE.

Acceptance:
- Rank existing stands for a selected date/time.
- Explain weather/wind/forecast factors separately from local observed evidence.
- Include relevant buck activity and nearby camera context.
- Explain why stands are unsuitable as well as why one ranks first.
- Show evidence counts and refuse unsupported rankings.
- Consider access, shooting lanes, wind, terrain, and legal light where relevant.
- Suggestions are advisory, never guarantees.

## Phase 8 — AI-assisted camera and stand placement

Inputs may include property boundaries/fields, terrain/LiDAR, access, scouting markers, confirmed sightings, camera coverage, wind, sun/glare, and vegetation when known.

Acceptance:
- Suggestions are scoped to the explicitly selected property.
- Every candidate explains evidence and assumptions.
- Proposed direction/field-of-view is not saved automatically.
- User explicitly accepts, edits, or rejects each proposal.
- Unknown access, vegetation, and land ownership are called out.
- No automatic placement or rotation.

## Phase 9 — iPhone experience

Goal: use the core application from an iPhone.

Initial direction: assess/extend the responsive PWA and existing API before committing to a separate native client.

Acceptance:
- Responsive map, camera/stand detail, review, buck history, heat maps, weather, tonight plan, and journal.
- Install/add-to-home-screen flow where supported.
- Deliberately cached offline maps/data.
- Touch-friendly map, arrows, drawers, forms, and photo review.
- Clear sync freshness and connectivity status.
- Same-Wi-Fi and away-from-home access treated separately.
- Remote access requires explicit approval and threat model; never expose the local server by default.

## Phase 10 — alerts, reports, refinement

- Configurable named-buck alerts.
- Camera offline/quota/battery/signal alerts.
- Unusual activity and sit-window alerts with explanation.
- Daily/weekly/season summaries.
- Compare logged hunt outcomes with recommendations.
- Export private reports with explicit control over what leaves the machine.

## Prioritization and scope control

At each phase, Codex should propose a small, testable slice. Do not attempt the entire phase in one change or begin later phases while the current slice is unverified. User prefers complete implementation and testing, not manual source editing, but also wants small coherent changes rather than broad rewrites.

## Non-goals unless the user changes direction

- No public hosting or multi-user accounts by default.
- No automatic buck identity assignment.
- No invented GPS/weather data or unlabelled AI certainty.
- No reliance on physical camera GPS for manual map placement.
- No cloud photo upload or public sharing by default.
