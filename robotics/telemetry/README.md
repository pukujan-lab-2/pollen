# Pollen shift history

Octo's Pollen workspace owns the run log, evaluation reports and project notes. The local viewer sends batches to the workspace's PostgreSQL table `public.pollen_events`. Octo appends new IDs to the DuckLake dataset `pollen-telemetry` every five minutes. Query the workspace table for recent frames and DuckLake for historical analysis.

| Record | Coverage |
| --- | --- |
| `run_start`, `run_end` | Run ID, random seed, model fingerprints, policy, layout and end-of-run summaries on graceful shutdown |
| `decision` | Each truck at 10 Hz. Sensor summaries, 36 LiDAR sectors, near-field XYZ in mm, planner points, 52 input features, candidate predictions, proposal, approved command, guard reason, load state and both one-second forecasts when available |
| `guard` | Intervening 20 ms ticks. Read with decisions to reconstruct all 50 Hz brake, speed and steering commands and measured clearance checks |
| `supply` | Pip’s order ID, part, truck, lot, bays, retries, and times of pickup, receipt and clearance. Match `detail.order` to the greenhouse dispatch and deposit. |
| `transfer` | Posted warehouse move with role, material, quantity, batch, slot when applicable and order ID. A garden move also produces a supply receipt. |
| `outcome` | A completed encounter, pickup, job, rack strike or unsupported release. Includes controller, verdict and supporting evidence. A moving breach fails even if contact occurs after the truck stops |
| `scene` | Observer state at 20 Hz on the integrated viewer, including poses, workers, parcels, hazards and disturbances. Kept outside the driving inputs |
| `disturbance`, `contact` | Accepted pushes and person contacts. The contact detector checks every 5 ms. Point velocities alone cannot establish responsibility |
| `observation`, `attach` | The recorder attached to an older viewer receives its public sensor summaries, forecasts and scene samples at up to 10 Hz. The stream can skip frames. Unavailable commands remain null |
| `clip` | Previously saved contact windows. These can overlap a streaming run. Do not pool them with continuous observations |
| `evaluation`, `note` | Historical reports and experiment decisions, also available from `public.pollen_memory` |

In a run with `forecast_role = action_selection`, use `decision.detail.selection` to see the policy, proposed speed and lift, options and selection before the guard. The approved action and the two observer forecasts are separate. `load_match` pairs a constant command with the readings at the forecast horizon. The actual mass appears only in observer outcomes. Older attached shifts used both models for observation. A front-range forecast cannot identify a side collision. LiDAR tops out at 20 m. The cameras supply summaries. The recorder omits image streams, synthetic noise draws, intermediate neural network states and physics solver internals.

## Query a shift

For runs with `run_start.detail.surround_horizons_ms`, read `detail.surround` on guard and decision rows to see current gap, predicted stopping gap, direction and closing speed. Missing coverage stays unknown. Each JEPA option under `detail.selection.options` includes its predicted minimum gap, time of minimum and first breach of 0.50 m, when present. Those alternatives are forecasts. Only one action can run. The observer's encounter outcome includes `near_miss`, `contact`, `closest`, `moving_approach` and `exposure_ns`. Its timestamp closes the encounter. Use the nested `at_ns` for the closest approach.

Use simulation time in nanoseconds within a run. The wall timestamp records when the row was captured or imported. `public.pollen_forecast_errors` matches a prediction to a valid observation from the same run, truck and stream exactly one second later. Commands can change within that second. Missing outcomes and unmatched forecasts near the end of a clip are excluded.

```sql
SELECT run_id, source, truck, count(*) AS matched,
       avg(h_error_m) AS h_jepa_m, avg(dots_error_m) AS dots2_m,
       avg(last_reading_error_m) AS repeat_last_m
FROM public.pollen_forecast_errors
WHERE kind IN ('decision', 'observation') AND source <> 'recorder_check'
GROUP BY run_id, source, truck
```

```sql
SELECT run_id, truck, detail::jsonb->>'policy' AS controller,
       detail::jsonb->>'category' AS category, detail::jsonb->>'verdict' AS verdict,
       count(*) AS cases
FROM public.pollen_events WHERE kind = 'outcome'
GROUP BY 1, 2, 3, 4, 5
```

For a contact, select rows by run ID between `sim_ns - 2000000000` and the event's `sim_ns`, and include truck 0 for shared scene context. Filter by event kind to distinguish clip reimports. The `detail` column holds JSON text. Use `detail::jsonb` in PostgreSQL. DuckLake has two registered queries, `ws:pollen-run-summary@1` and `ws:pollen-forecast-errors@1`. The latter groups by run, stream and truck. Join to the summary by run ID to identify verification runs.

## Local setup and recovery

The viewer reads the workspace ID from `POLLEN_OCTO_WORKSPACE` or `~/.config/octo/pollen-workspace`. For a Vault-managed workspace key set `POLLEN_VAULT_ITEM` to its item label. A directly supplied workspace key can instead live in `~/.config/octo/pollen-analytics.key` with mode 0600. A workspace key is distinct from a Vault grant. Keep both outside the repository. Machines without a workspace configured run offline. `POLLEN_RECORD=0` disables recording for a viewer launch. Tests and offline evaluations do not automatically connect.

From the repository root use the robotics Python environment to run these commands.

```sh
python -m robotics.telemetry status
python -m robotics.telemetry backfill
python -m robotics.telemetry flush
python -m robotics.telemetry note --run RUN_ID < experiment-note.txt
```

`setup` creates the SQL objects from [schema.sql](schema.sql). The Pollen workspace already has the export schedule. For an older running viewer only, `attach` follows its local event stream until the viewer exits. Subsequent regular viewer launches include the recorder automatically. The status endpoint `/api/recording` belongs to the integrated viewer.

Uploads run off the simulation thread. The recorder journals compressed batches in the ignored per-workspace outbox under `robotics/artifacts/outbox` and removes each batch after acknowledgement. An outage leaves queued files for retry. A hard process exit can lose the current in-memory batch. Queue overflow, serialization errors or a full disk can cause drops. Monitor the dropped count and outbox size. PostgreSQL uses a unique event identity so repeated uploads of the same batch are safe. The exporter uses an increasing ID, allowing later imports of old events. No automated deletion of history is enabled.
