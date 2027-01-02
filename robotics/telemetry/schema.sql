CREATE TABLE IF NOT EXISTS public.pollen_events (
    id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    run_id TEXT NOT NULL,
    seed BIGINT,
    kind TEXT NOT NULL,
    truck INTEGER NOT NULL,
    sim_ns BIGINT NOT NULL,
    seq BIGINT NOT NULL,
    source TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL,
    target_ns BIGINT,
    front_m DOUBLE PRECISION,
    rear_m DOUBLE PRECISION,
    speed_mps DOUBLE PRECISION,
    requested_mps DOUBLE PRECISION,
    command_mps DOUBLE PRECISION,
    steering_rad DOUBLE PRECISION,
    brake DOUBLE PRECISION,
    guard TEXT,
    phase TEXT,
    h_jepa_m DOUBLE PRECISION,
    dots2_m DOUBLE PRECISION,
    detail TEXT NOT NULL,
    UNIQUE (run_id, kind, truck, sim_ns, seq)
);
CREATE INDEX IF NOT EXISTS pollen_run_time ON public.pollen_events (run_id, sim_ns, truck);
CREATE INDEX IF NOT EXISTS pollen_kinds ON public.pollen_events (kind, id);
CREATE OR REPLACE VIEW public.pollen_forecast_errors AS
SELECT p.run_id, p.source, p.truck, p.sim_ns AS issued_ns, p.target_ns, p.phase,
       p.h_jepa_m, p.dots2_m, o.front_m AS observed_m,
       abs(p.h_jepa_m - o.front_m) AS h_error_m,
       abs(p.dots2_m - o.front_m) AS dots_error_m,
       abs(p.front_m - o.front_m) AS last_reading_error_m, p.kind
FROM public.pollen_events p
JOIN public.pollen_events o ON o.run_id = p.run_id AND o.truck = p.truck
    AND o.sim_ns = p.target_ns AND o.kind = p.kind AND o.seq = p.seq
WHERE p.kind IN ('decision', 'clip', 'observation') AND o.front_m IS NOT NULL;
CREATE OR REPLACE VIEW public.pollen_memory AS
SELECT id, run_id, kind, recorded_at, detail::jsonb AS content
FROM public.pollen_events WHERE kind IN ('note', 'evaluation', 'run_start', 'run_end');
