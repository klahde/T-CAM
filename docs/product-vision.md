# T-CAM product vision

Updated 2026-12-15 from the user's product direction and the repository's documented design.

## 1. Purpose

T-CAM is intended to grow from a local-first trail-camera and hunting analysis tool into an integrated property, deer-observation, environmental-analysis, and hunting-planning platform.

It should help answer four connected questions:

1. What was observed: which animals appeared, where, when, and with what level of human confirmation?
2. What were the conditions: what weather, light, solar, and lunar conditions surrounded each observation?
3. What patterns are supported: where and when does deer activity recur, and how does it vary by individual, season, location, and conditions?
4. What should I do next: which stand or camera location appears useful, when might it be worth hunting, and why?

Build these capabilities on one consistent data model rather than as disconnected screens.

## 2. First deployment and user environment

The first deployment is for the user's own hunting ground and six SpyPoint FLEX-M2 cameras. The application must remain useful when a camera has no cellular service, when camera GPS is unavailable, and when the user is away from the Windows computer.

The operational database, actual camera locations, photos, camera identifiers, account information, and credentials are private. They must never enter public source control, test fixtures, public issue text, or unapproved cloud services.

The architecture may support additional properties, camera brands, and users later, but multi-user hosting is not a reason to compromise the local-first design prematurely.

## 3. Product principles

### Evidence before prediction
- The app tags every visit by itself, and those tags count (changed December 2026, at the user's request: reviewing must be a choice). They are stored apart from a person's, always say so on screen, and give way to anything a person says.
- How often the automatic tags are right is measured on the user's own tags and shown, never assumed.
- The camera's own words are kept as it said them.
- Likely matches between individual deer are offered side by side. Naming one is the user's answer: tested on real photos, the computer could not tell one deer from another.
- Derived scores must show inputs, sample sizes, coverage, and uncertainty.
- Lack of observations is not proof of no deer. A camera may be offline, quota-limited, obstructed, or not operating.
- Missing values remain unknown; never turn missing weather or status into zero.

### Local-first and privacy
- Camera credentials remain on the user's computer.
- Photos and the operational database remain local unless the user explicitly approves a secure synchronization design.
- Never expose the local server to the public internet or broaden its bind address without explicit approval.
- Same-Wi-Fi phone access and away-from-home phone access are separate security requirements.
- Do not add cloud services, telemetry, external photo uploads, or remote access without explicit discussion and approval.
- The public GitHub repository must contain only invented coordinates and synthetic data.

### Explainable assistance
AI may summarize evidence, identify gaps, and suggest options. It must explain why, cite underlying observations and conditions, and distinguish measured facts from inference. It must never silently edit camera pins, stand locations, animal identities, or anything a person tagged.

### Incremental development
Keep the existing application working at every milestone. Reuse current SQLite, API, map, weather, terrain, stand, and planning capabilities where appropriate. Inspect before implementing: several requested capabilities already exist in partial or mature form.

## 4. Property map and spatial records

The map is the spatial home for cameras, stands, scouting information, properties, fields, access routes, and future deer activity.

### Camera records and pins
Desired experience:
- Every physical camera is associated with its actual provider camera record using a stable identity, not its editable display name.
- The user can manually place or correct its map position even when camera GPS is unavailable.
- The user can move the pin without losing camera identity, photos, detections, or history.
- If provider GPS exists, preserve the provider-reported fix separately from the user's manually placed/corrected position. Resolve the effective position consistently in one place.
- Camera names are editable labels, not identity keys.
- Camera direction is an editable bearing/directional arrow with a clear unset state. The user can set, rotate, clear, and adjust field of view where supported.
- Camera direction means the direction the camera observes, not the direction a deer travels.
- Camera status, battery, signal, last contact, photo activity, and attention state remain accessible from the map and camera detail.
- Historical observations must not silently move when the camera is physically relocated. Preserve location-at-observation or an auditable location history if historical spatial analysis requires it.

Important existing functionality: the repository already documents manual camera pin correction and camera-facing/detection-cone functionality. Codex must inspect and extend these rather than create duplicate pin or arrow systems.

### Stands and property features
- Create, name, edit, move, and delete hunting stands.
- Record stand notes, type, access, intended wind conditions, and hunting outcomes.
- Preserve shooting-lane geometry, wind evaluation, access routes, scouting markers, fields, property boundaries, terrain, and LiDAR tools.
- Record stand orientation/directional geometry where useful.
- Relate stands to nearby cameras and observed activity without pretending a nearby camera sighting proves a deer passed the stand.

### Spatial analysis
Future map layers may include confirmed sighting density, time-of-day heat maps, individual buck activity, camera coverage gaps, and suggested camera/stand locations.

A heat map represents observation density or a clearly named estimate. It is not a deer GPS track. Camera sightings are discrete observations; travel paths between cameras are unknown unless independently observed.

## 5. Weather, solar, and lunar context

Every camera observation should be associated with environmental context for the 24 hours before the photo, the conditions at the photo timestamp, and the 24 hours after it.

The detailed technical specification is in environmental-intelligence.md.

Weather variables, when reliably available:
- Temperature and apparent temperature.
- Wind speed, direction, and gusts.
- Barometric pressure and pressure trend.
- Humidity and dew point.
- Precipitation, rain, snowfall, snow depth where available.
- Cloud cover, visibility, weather condition codes.
- Temperature/pressure changes and cumulative precipitation.

Solar/light variables:
- Sunrise and sunset.
- Civil, nautical, and astronomical twilight.
- Day length and time relative to sunrise/sunset.
- Whether the photo occurred in daylight, twilight, or darkness.

Lunar/astronomical variables:
- Named moon phase.
- Illuminated fraction/percentage.
- Moonrise and moonset.
- Lunar transit/upper culmination.
- Moon altitude/azimuth at photo time when reliable.
- Time relative to relevant lunar events.

Store only fields actually supplied or defensibly calculated. Keep source, method, units, and quality metadata. Do not assume moon phase or weather causes deer movement; collect data so local multi-season evidence can test relationships.

For a photo at T, the 24-hour-after window is not complete at import. Mark future hours pending, then fill them with historical observations as time passes. Do not silently substitute forecasts for observed history.

Weather must also be stored for hours with no deer photos. Quiet hours are the control population needed for fair movement-rate comparisons.

## 6. Deer and buck intelligence

### Confirmed sightings and visit grain
- Detections remain at animal-in-photo grain so a frame can contain multiple animals.
- Group multi-shot bursts into visits/encounters for independent-encounter statistics.
- Keep photo count, detection count, and visit count distinct.
- Human confirmation remains explicit and traceable.
- Never count every frame in a burst as a separate visit.

### Buck profiles
Each manually named buck should have a profile with user-selected name/notes, confirmed sighting history, first/last seen, visit and photo counts, cameras/properties, time-of-day and seasonal patterns, and environmental summaries only where sample sizes support them.

### Cross-camera history
Show chronological observations across cameras with time gaps and distances. Do not draw a definite route or claim direction from two sightings alone. Label inferred sequences as possible movement and show uncertainty.

The review screen's ranked buck choices are a convenience based on the user's confirmed history, not an image classifier.

## 7. Deer activity heat maps

The user wants selectable time chunks showing where deer have been observed. A sensible default is:
- 12 AM–4 AM
- 4 AM–7 AM
- 7 AM–10 AM
- 10 AM–2 PM
- 2 PM–5 PM
- 5 PM–8 PM
- 8 PM–12 AM

Buckets should be configurable. Filters should eventually include all deer/bucks/does, an individual named buck, camera/property, recent 7/30 days, current/previous season, custom dates, day of week, weather, wind, temperature, precipitation, moon phase, and light conditions.

Display visit counts and monitored camera-hours/days. Offline, quota-dark, silent, and unknown periods must not be treated as confirmed zero activity. Explain that density represents camera observations, not continuous deer location or known travel routes.

## 8. Hunting intelligence and recommendations

Combine current forecasts, historical environmental records, camera observations, stand characteristics, and hunting outcomes.

### Stand recommendations
Potential output:
- Ranked existing stands for a selected date/time window.
- Best time window and suggested arrival/exit times.
- Wind direction/speed suitability.
- Nearby camera evidence and confirmed buck activity.
- Weather and moon context.
- Sample size and camera uptime/coverage.
- Why a stand ranks well or poorly.
- Caveats where evidence is insufficient.

Keep separate: published/forecast-based factors about WHEN to hunt; the user's own observations about WHERE activity was recorded; and human judgement/logged hunting outcomes. A recommendation is not a guarantee. Nearby camera photos alone do not prove a stand is productive.

### Camera recommendations
Suggest areas with poor coverage, candidate locations based on terrain/access/fields/trails/sightings, camera direction and field of view, overlap with existing cameras, and wind/sun/vegetation/access considerations where data exists.

Suggestions are advisory. The user explicitly accepts, edits, or rejects every proposed location or direction.

## 9. iPhone experience

The user wants to use T-CAM from an iPhone rather than always returning to the Windows computer.

Initial direction: assess and extend the responsive web/PWA experience, reusing the existing HTTP API, before committing to a separate native application. The repository already documents an installable/offline-oriented /tonight experience; inspect the current service worker, manifest, and mobile map before choosing implementation.

The iPhone experience should eventually include map and camera/stand details, photo review and human-confirmed tagging, buck profiles, heat maps, weather/moon/sit planning, journal/sit logging, deliberately cached offline data, and configurable notifications.

Same-Wi-Fi access and away-from-home access are separate requirements. Away-from-home access needs an approved secure remote-access or hosted-mirror architecture. Do not expose the local server publicly, add authentication/cloud infrastructure, or upload photos/locations without explicit approval.

## 10. Camera health and notifications

Distinguish camera active/reporting, quota-limited, silent/offline, and unknown. Potential alerts include camera silence, battery/signal changes, new named-buck sightings, activity changes, and promising sit windows. Label camera AI claims separately from confirmed sightings. Notifications must be configurable and non-spammy.

## 11. Success criteria

The user can maintain accurate camera/stand locations without camera GPS; preserve camera/photo associations through moves and renames; review and confirm sightings; see 24-hour-before/at/24-hour-after environmental context; explore observed deer activity by time and place with coverage caveats; compare buck histories; receive explainable stand/camera suggestions; and use the core system from an iPhone without exposing private data or credentials.

## 12. Explicit non-promises

- Manual pins do not make camera GPS work.
- A heat map is not a deer GPS track.
- A camera sighting does not prove travel to a nearby stand.
- Moon/weather relationships are hypotheses until supported by sufficient local data.
- AI does not automatically assign buck identity or alter confirmed records.
- Remote phone access is not permission to expose the local database or publish imagery.
