-- 30 Nov 2026 (audit): the hourly check of the intake writes here, so a part that stops is seen.
-- One row per check: ok, or the plain-language problems. The Transactions page shows the newest row
-- to firm members as a strip. Rollback: drop table public.intake_health.
create table if not exists public.intake_health (
  id          uuid primary key default gen_random_uuid(),
  checked_at  timestamptz not null default now(),
  ok          boolean not null,
  problems    jsonb not null default '[]'::jsonb
);
create index if not exists intake_health_checked_idx on public.intake_health (checked_at desc);
alter table public.intake_health enable row level security;
drop policy if exists "Firm members can view intake health" on public.intake_health;
create policy "Firm members can view intake health" on public.intake_health
  for select using (public.is_firm_member(auth.uid()));
