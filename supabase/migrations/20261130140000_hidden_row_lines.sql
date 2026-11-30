-- 30 Nov 2026: a row line can be hidden instead of deleted.
--
-- Agendas copy the same task forward day after day, and a person sometimes posts a revised agenda for the
-- same day, so rows filled up with repeated lines. Repeats and lines of a replaced agenda version are now
-- hidden: they stay in the table (hidden_at, hidden_reason) but nobody sees them, the row's latest update
-- ignores them, and they can be brought back by clearing hidden_at.
-- Rollback: re-create the select policy without the hidden_at condition, re-create intake_undo_row_action
-- from 20261123100000, drop the two columns.

alter table public.transaction_updates add column if not exists hidden_at timestamptz;
alter table public.transaction_updates add column if not exists hidden_reason text;
create index if not exists transaction_updates_visible_idx on public.transaction_updates (row_id, at desc) where hidden_at is null;

drop policy if exists "Firm members can view transaction updates" on public.transaction_updates;
create policy "Firm members can view transaction updates" on public.transaction_updates
  for select using (public.is_firm_member(auth.uid()) and hidden_at is null);

-- Undo works out the row's latest update from the lines people can see.
create or replace function public.intake_undo_row_action(p_action public.intake_actions)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_latest record;
begin
  if p_action.update_id is not null then
    delete from public.transaction_updates where id = p_action.update_id;
  end if;
  if p_action.row_id is null then
    return;
  end if;

  if p_action.kind = 'row_created' then
    -- A row the intake added is hidden, not deleted, unless people have since written on it.
    if not exists (select 1 from public.transaction_updates u where u.row_id = p_action.row_id and u.source in ('hub', 'excel')) then
      update public.transaction_rows set archived_at = now() where id = p_action.row_id and archived_at is null;
    end if;
    return;
  end if;

  if p_action.before is not null and p_action.after is not null then
    update public.transaction_rows r
       set status = case when p_action.before ? 'status' and r.status = p_action.after->>'status'
                         then p_action.before->>'status' else r.status end,
           currently_with = case when p_action.before ? 'currently_with'
                                  and r.currently_with is not distinct from p_action.after->>'currently_with'
                                 then p_action.before->>'currently_with' else r.currently_with end
     where r.id = p_action.row_id;
  end if;

  -- The row's latest update follows whatever line is now the newest.
  select u.body, u.at, u.source into v_latest
    from public.transaction_updates u where u.row_id = p_action.row_id and u.hidden_at is null
   order by u.at desc, u.created_at desc limit 1;
  if found then
    update public.transaction_rows
       set latest_update = v_latest.body, latest_update_at = v_latest.at, updated_source = v_latest.source
     where id = p_action.row_id;
  else
    update public.transaction_rows set latest_update = null, latest_update_at = null where id = p_action.row_id;
  end if;
end $$;

revoke all on function public.intake_undo_row_action(public.intake_actions) from public, anon, authenticated;
