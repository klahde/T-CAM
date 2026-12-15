# Environmental intelligence specification

Updated 2026-12-15. This document defines how T-CAM should associate weather, solar, and lunar context with trail-camera observations.

## 1. Objective

For every imported photo and associated visit/sighting, T-CAM should show:
- The 24 hours before the photo.
- Conditions at the photo timestamp.
- The 24 hours after the photo.

This is a per-observation view over reusable hourly environmental history. It should help investigate deer movement, not claim weather or lunar conditions caused it.

## 2. Core model

Use two concepts:

1. **Environmental observations:** reusable weather/solar/lunar values for a camera location and time interval.
2. **Photo context window:** a link or derived view associating a photo/visit with observations from T-24h through T+24h.

Do not create a separate copy of the same hourly weather record for every photo. The existing design decision in docs/design.md calls for a full hourly table, including quiet hours. Inspect and extend that implementation rather than creating a competing store.

## 3. Timeline semantics

Let T be the trusted photo capture timestamp, normalized to UTC for storage.

- Start: T minus 24 elapsed hours.
- Centre: T.
- End: T plus 24 elapsed hours.

Use elapsed hours, not matching wall-clock times on adjacent calendar days, so daylight-saving transitions do not create 23/25-hour ambiguity. Keep UTC instants canonical. Convert to local civil time for display when the correct timezone is known. The repository's solar-day convention for some daily bins must not be silently applied to every display or provider query.

Hourly provider values may represent an interval, not an instantaneous measurement. Document whether each timestamp marks interval start, midpoint, or end. At T:
- Prefer a provider interval covering T.
- Interpolate only continuous variables when defensible, retaining method/source values.
- Do not naively interpolate categorical conditions or wind direction across 0°/360°.
- Otherwise use nearest valid hour only within a documented tolerance and show its time offset.
- If no defensible value exists, show unknown.

## 4. Weather variables

Collect only fields actually supplied by the selected provider. Preserve source and units.

Core:
- Air temperature at 2 m.
- Apparent/feels-like temperature when available.
- Relative humidity and dew point when available.
- Wind speed, direction, and gusts.
- Barometric pressure, identifying mean sea-level vs surface pressure.
- Precipitation amount; rain and snowfall separately where available.
- Cloud cover.
- Weather condition/code.

Additional where reliable:
- Visibility.
- Snow depth.
- Other variables only when meaning, unit, temporal resolution, and provenance are documented.

Derived context:
- Temperature change over prior 3/6/12/24 hours.
- Pressure change over prior 3/6/12/24 hours.
- Wind shift/persistence.
- Cumulative precipitation over prior 3/6/12/24 hours.
- Hours since measurable precipitation.

Derived values must retain source observations and calculation windows. Do not calculate a trend across missing intervals as though the series were complete.

## 5. Solar and lunar data

### Solar/light
Where calculable for the effective camera location:
- Sunrise and sunset.
- Civil, nautical, and astronomical dawn/dusk.
- Day length.
- Minutes before/after sunrise or sunset at photo time.
- Daylight/twilight/dark classification.

### Lunar/astronomical
For the relevant date/time/location:
- Named phase: new, waxing crescent, first quarter, waxing gibbous, full, waning gibbous, last/third quarter, waning crescent.
- Illuminated fraction (0–1) and percentage for display.
- Moonrise and moonset.
- Lunar transit/upper culmination where supported.
- Moon altitude/azimuth at photo time if dependable.
- Moon overhead/underfoot windows only if algorithm and terminology are defined and tested.
- Time from photo to nearest moonrise, moonset, or transit.

Moon phase is mostly a function of time; rise/set and apparent position depend on location. Store calculation/source/version metadata. Keep calculated astronomical events distinguishable from provider-supplied weather.

Do not assume moon phase or position predicts deer movement. Collect it so local multi-season observations can test whether a relationship exists.

## 6. Location resolution and history

Use this order:
1. User's explicit manually placed/corrected camera position.
2. Valid provider GPS position, if present and accepted.
3. User-confirmed property-level fallback only if explicitly configured and labelled as property-level, not camera-precise.
4. Unknown.

Never use real coordinates in public fixtures, docs, tests, screenshots, logs, or commits.

If a camera moves, new lookups use the new effective position. Historical observations should retain the location effective at capture time, or an auditable location-version reference, so a move does not retroactively rewrite historical context.

Camera direction is not a substitute for location. Bearing may matter for later sun/glare analysis, but weather lookup uses location/provider grid.

## 7. Provider strategy and provenance

The existing design references Open-Meteo Archive for historical hourly weather. Before implementing or expanding, verify current official documentation for endpoint, variables, historical coverage, licence/attribution, timezone semantics, and rate limits.

Use a provider adapter so core logic does not depend on one response format.

Persist, where applicable:
- Provider/source and product/dataset.
- Observation timestamp and interval semantics.
- Retrieval timestamp.
- Provider timezone and units.
- Normalized values and source-field mapping.
- Quality/status: observed, forecast, interpolated, nearest-hour, missing, unavailable.
- Retry/error state.

Do not add API keys, paid services, cloud dependencies, telemetry, or external photo uploads without user approval. Verify provider terms, attribution, limits, and availability.

## 8. Automatic update lifecycle

A successful camera sync should trigger or enqueue environmental work. Weather failure must never fail camera/photo sync.

Recommended idempotent flow:
1. Sync imports/updates cameras and photos.
2. Resolve photo capture timestamp, camera, and effective location version.
3. Ensure historical hourly series covers T-24h through T.
4. Derive conditions at T.
5. Create/update a pending after-window through T+24h.
6. On later sync/app start/local scheduled refresh, fetch newly elapsed hours.
7. Recompute derived trends and completeness.
8. Expose per-camera and per-photo environmental status.

The after-window is incomplete at initial import. As time passes, fetch actual historical observations for elapsed hours. Do not silently fill with forecasts. If forecasts are displayed before the hour occurs, label them as forecast and keep them separate from observed history.

The refresh must be repeatable, idempotent, resumable, bounded, rate-limit aware, retry transient failures with backoff, surface unavailable data, and avoid re-fetching complete fresh history unnecessarily. Consider both refresh-on-app-start and a local scheduled job so the after-window can fill even if no camera sync happens the next day.

## 9. Completeness and quality

For every photo window, make it possible to answer:
- Expected hourly intervals and how many are present.
- Missing intervals.
- Variables unavailable from the provider.
- Whether photo-time values are observed, interpolated, or nearest-hour.
- Whether after-window is pending.
- Whether any displayed data is forecast rather than observed.
- Which location version and data source were used.

Do not collapse this into one misleading weather-available boolean. A context may be partially complete.

## 10. Association grain

Store environmental hourly observations once per effective location/grid and hour where practical. Associate photo/visit with:
- Camera.
- Visit.
- Location version effective at capture.
- Environmental time range or context record.

A visit can contain multiple photos with slightly different timestamps. Preserve photo timestamps and allow a visit summary. For movement statistics, count the visit once, not each frame. Document the visit anchor used for time buckets (for example, first confirmed photo timestamp) while preserving individual photo times.

Avoid materializing a separate 49-hour weather copy for every burst frame. Prefer shared hourly records and indexed range joins, or a compact visit-level context reference.

## 11. Analysis rules

- Use visit-level confirmed detections for deer activity.
- Use monitored camera-hours/days and liveness/quota states as exposure denominators.
- Compare activity against quiet hours under comparable camera coverage.
- Separate all deer, bucks, does, species, and manually named buck analysis.
- Stratify by season, time of day, and camera where useful.
- Show counts and monitored exposure beside rates.
- Refuse or qualify low-sample comparisons.
- Do not infer causation from correlation.
- Account for date, rut, hunting pressure, camera placement, vegetation, and camera changes as potential confounders.
- Treat lunar variables as hypotheses, not established predictors.

## 12. User experience

At photo/visit detail, show a timeline centred on the photo, preceding/following 24 hours, photo-time marker, weather series with units, wind, pressure/temperature trends, precipitation/cloud cover, moon phase/illumination, lunar and solar events, and missing/pending/forecast indicators. Show source/freshness in details.

Keep review workflow compact: a short environmental summary with an expandable detailed view is preferable to overwhelming every photo card.

At analysis level, support filtering and aggregation across observations.

## 13. Testing requirements

Use synthetic coordinates and fixed timestamps. Test:
- T-24h and T+24h boundaries.
- DST transitions using elapsed UTC hours.
- Local display conversions.
- Missing intervals and partial variable coverage.
- Provider timezone/unit normalization.
- Duplicate/repeated sync idempotency.
- Interrupted/retried after-window completion.
- Forecast vs observed separation.
- Camera moved between observations and location-version association.
- No location available.
- Multi-photo burst with one visit.
- Moon phase/illumination and rise/set edge cases, including unsupported/polar conditions.
- Trend calculations with missing hours.
- Provider failure not breaking photo sync.

All fixtures must use invented coordinates and must not reveal actual camera locations, photos, camera IDs, or account details.
