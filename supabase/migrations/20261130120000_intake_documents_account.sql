-- 30 Nov 2026: a second WhatsApp account (Ahmed Yasin's) is read beside the first (Usama Siddiqui's).
-- Whose account a document came through is recorded here, for accuracy; the pages show only the
-- group and the sender. Rollback: alter table public.intake_documents drop column account;
alter table public.intake_documents add column if not exists account text;
comment on column public.intake_documents.account is
  'Whose WhatsApp account the document came through (the Filer reader). Recorded, not shown.';
