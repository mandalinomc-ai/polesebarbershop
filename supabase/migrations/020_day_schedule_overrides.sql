-- Per-day schedule overrides (open a Sunday, half-day, custom hours per barber).
-- Does not change the weekly SHOP_HOURS template — only the named date.

create table if not exists public.day_schedule_overrides (
  id uuid primary key default gen_random_uuid(),
  schedule_date date not null,
  barber_id text not null,
  closed boolean not null default false,
  open_time time null,
  close_time time null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint day_schedule_overrides_unique unique (schedule_date, barber_id),
  constraint day_schedule_overrides_hours_check check (
    (closed = true and open_time is null and close_time is null)
    or (
      closed = false
      and open_time is not null
      and close_time is not null
      and close_time > open_time
    )
  )
);

create index if not exists day_schedule_overrides_date_idx
  on public.day_schedule_overrides (schedule_date);

comment on table public.day_schedule_overrides is
  'One-off open/close/offline hours per barber for a single civil date (festività, mezza giornata).';
