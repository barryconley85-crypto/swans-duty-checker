create table if not exists public.master_contracts (
  id uuid primary key default gen_random_uuid(),
  service_code text not null unique,
  contract_name text not null,
  service_name text not null,
  service_type text not null default 'SCHOOL',
  regular_driver text,
  regular_vehicle text,
  start_area text,
  start_location text,
  am_arrival_time text,
  am_average_minutes integer,
  finish_area text,
  finish_location text,
  pm_finish_time text,
  pm_average_minutes integer,
  operating_days text[] not null default array['MON','TUE','WED','THU','FRI'],
  notes text,
  active boolean not null default true,
  protected boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint master_contracts_am_time check (am_arrival_time is null or am_arrival_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint master_contracts_pm_time check (pm_finish_time is null or pm_finish_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  constraint master_contracts_am_average check (am_average_minutes is null or am_average_minutes >= 0),
  constraint master_contracts_pm_average check (pm_average_minutes is null or pm_average_minutes >= 0)
);
create index if not exists master_contracts_active_idx on public.master_contracts(active, service_code);
drop trigger if exists master_contracts_updated_at on public.master_contracts;
create or replace function public.set_master_contracts_updated_at() returns trigger language plpgsql as $$
begin new.updated_at = now(); return new; end; $$;
create trigger master_contracts_updated_at before update on public.master_contracts for each row execute function public.set_master_contracts_updated_at();
insert into public.master_contracts(service_code,contract_name,service_name,service_type)
values
('OHGS-R1','Oldham / Hulme Grammar','R1','SCHOOL'),
('OHGS-R2','Oldham / Hulme Grammar','R2','SCHOOL'),
('OHGS-R3','Oldham / Hulme Grammar','R3','SCHOOL'),
('OHGS-R4','Oldham / Hulme Grammar','R4','SCHOOL'),
('SB1','St Bede''s College','SB1','SCHOOL'),
('SB2','St Bede''s College','SB2','SCHOOL'),
('SB3','St Bede''s College','SB3','SCHOOL'),
('SB4','St Bede''s College','SB4','SCHOOL'),
('SB5','St Bede''s College','SB5','SCHOOL'),
('SB6','St Bede''s College','SB6','SCHOOL'),
('SB7','St Bede''s College','SB7','SCHOOL'),
('MGS-ALT-SEN-1','Manchester Grammar School','Altrincham Seniors 1','SCHOOL'),
('MGS-ALT-SEN-2','Manchester Grammar School','Altrincham Seniors 2','SCHOOL'),
('MGS-ALT-JUN','Manchester Grammar School','Altrincham Juniors','SCHOOL'),
('MGS-CITY','Manchester Grammar School','City Centre Shuttle','SCHOOL'),
('MGS-CHEADLE-1','Manchester Grammar School','Cheadle & Bramhall 1','SCHOOL'),
('MGS-CHEADLE-2','Manchester Grammar School','Cheadle & Bramhall 2','SCHOOL'),
('MGS-WORSLEY','Manchester Grammar School','Worsley','SCHOOL'),
('MACC-COL-1','Macclesfield College','Macclesfield College 1','COLLEGE'),
('STAFF-RADBROKE-1','Staff Services','Staff Service 1, Radbroke','STAFF'),
('STAFF-RADBROKE-2','Staff Services','Staff Service 2, Radbroke','STAFF'),
('STAFF-CURRENT-BODY','Staff Services','Staff Service 3, Current Body','STAFF')
on conflict(service_code) do nothing;