-- 30 Nov 2026 (audit): a nightly copy of the WhatsApp Filer's own record (filed.sqlite on the VM), so losing the
-- VM disk does not lose what was filed where (and cause a wave of duplicate filings). One row per Filer row, the
-- whole row kept as JSON with phone numbers masked. The service role only: no policy, nobody reads it in the Hub.
-- Rollback: drop table public.filer_record_backup.
create table if not exists public.filer_record_backup (
  filer_id     bigint primary key,
  action       text,
  sha256       text,
  filed_name   text,
  folder       text,
  created      text,
  data         jsonb not null,
  backed_up_at timestamptz not null default now()
);
create index if not exists filer_record_backup_sha_idx on public.filer_record_backup (sha256);
alter table public.filer_record_backup enable row level security;

alter table public.intake_runs drop constraint if exists intake_runs_kind_check;
alter table public.intake_runs add constraint intake_runs_kind_check
  check (kind in ('agendas', 'sheet_sync', 'load', 'documents', 'mail', 'projects', 'tray', 'chats', 'filer_backup'));
