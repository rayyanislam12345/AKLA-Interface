-- The WhatsApp number can now find emails too (sharepoint-whatsapp), for
-- the owners and the people they let in to it. Its lookups go in the same
-- log as the Hub page's, marked channel 'whatsapp' with the sender's phone
-- number; a WhatsApp sender has no Hub account, so user_id is empty there.
alter table public.mail_lookup_log alter column user_id drop not null;
alter table public.mail_lookup_log add column if not exists channel text not null default 'hub';
alter table public.mail_lookup_log add column if not exists phone text;
alter table public.mail_lookup_log drop constraint if exists mail_lookup_log_channel_check;
alter table public.mail_lookup_log add constraint mail_lookup_log_channel_check check (channel in ('hub', 'whatsapp'));
alter table public.mail_lookup_log drop constraint if exists mail_lookup_log_who_check;
alter table public.mail_lookup_log add constraint mail_lookup_log_who_check check (user_id is not null or phone is not null);
