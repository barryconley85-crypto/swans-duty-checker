alter table public.master_contracts
  add column if not exists am_route jsonb not null default '[]'::jsonb,
  add column if not exists pm_route jsonb not null default '[]'::jsonb,
  add column if not exists am_route_distance_km numeric(10,2),
  add column if not exists am_route_drive_minutes integer,
  add column if not exists am_route_planning_minutes integer,
  add column if not exists am_route_calculated_at timestamptz,
  add column if not exists pm_route_distance_km numeric(10,2),
  add column if not exists pm_route_drive_minutes integer,
  add column if not exists pm_route_planning_minutes integer,
  add column if not exists pm_route_calculated_at timestamptz;
