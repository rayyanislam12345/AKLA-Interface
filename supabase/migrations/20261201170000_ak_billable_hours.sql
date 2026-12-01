-- The agenda's timesheet has two billable columns: the writer's own "Billable Hours" and "AK Billable Hours"
-- (the founder's time on the same work). The reader took the second for the first whenever the heading was
-- typed on two lines; they are now kept apart.
alter table public.transaction_time_suggestions add column if not exists ak_billable_hours numeric;
comment on column public.transaction_time_suggestions.ak_billable_hours is
  'Ali Khan''s billable hours on this work, from the agenda''s "AK Billable Hours" column.';
