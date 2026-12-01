-- Search Email: every search, every email opened and every attachment
-- fetched through the Hub, with who did it. The Hub's mail search reaches
-- every firm mailbox (the mail app's firm-wide Mail.Read), and only senior
-- counsel, the founder and admins may use it; this is the record of that
-- use. Written by the chat service (service role) only; the founder and
-- admins can read it.
create table if not exists public.mail_lookup_log (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  action text not null check (action in ('search', 'open', 'attachment')),
  query text,
  mailbox text,
  message_id text,
  subject text,
  attachment_name text,
  result_count integer,
  created_at timestamptz not null default now()
);
create index if not exists mail_lookup_log_created_at_idx on public.mail_lookup_log (created_at desc);
create index if not exists mail_lookup_log_user_idx on public.mail_lookup_log (user_id, created_at desc);
alter table public.mail_lookup_log enable row level security;
drop policy if exists "Founder and admins read the mail lookup log" on public.mail_lookup_log;
create policy "Founder and admins read the mail lookup log" on public.mail_lookup_log
  for select to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role) or public.has_role(auth.uid(), 'founder'::public.app_role));
revoke insert, update, delete on public.mail_lookup_log from anon, authenticated;
