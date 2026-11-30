-- 30 Nov 2026: the WhatsApp groups' chat text is read for work updates, a group-day at a time
-- (intake-service/intake/chats.py). Each group-day read is recorded here so it is read once.
-- The messages themselves stay on the VM (/opt/whatsapp-filer/state/chat); only the lines Claude
-- places reach the Hub. Rollback: drop table public.intake_chat_days; restore the run-kind check;
-- delete the chats_enabled setting.
create table if not exists public.intake_chat_days (
  chat          text not null,
  day           date not null,
  messages      integer not null default 0,
  updates       integer not null default 0,
  processed_at  timestamptz not null default now(),
  primary key (chat, day)
);
alter table public.intake_chat_days enable row level security;   -- the service role only

alter table public.intake_runs drop constraint if exists intake_runs_kind_check;
alter table public.intake_runs add constraint intake_runs_kind_check
  check (kind in ('agendas', 'sheet_sync', 'load', 'documents', 'mail', 'projects', 'tray', 'chats'));

insert into public.intake_settings (key, value) values ('chats_enabled', 'false'::jsonb)
on conflict (key) do nothing;
