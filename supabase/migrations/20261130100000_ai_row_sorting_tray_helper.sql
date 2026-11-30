-- 30 Nov 2026: Claude sorts the Transactions rows, and a helper answers Needs a look.
--
-- 1. intake_actions gains the kind 'tray_answered': a Needs a look question the helper answered.
--    Its Undo takes off what the answer added (the row lines and rows in the same group) and puts
--    the question back in Needs a look, marked so the helper leaves it to a person.
-- 2. intake_runs gains the kind 'tray' (the helper's runs).
-- 3. Switches, all off until the owner has seen a dry run:
--      ai_sort_rows         the agendas let Claude split and place the lines the matcher is unsure of
--      tray_helper_enabled  the helper answers Needs a look on its timer
--      tray_helper_max      the most questions one helper run looks at
--      ai_model             the model both use
--
-- Rollback: restore the two check constraints without the new kinds (after deleting any rows that
-- use them), re-create undo_intake_action from 20261123100000, and delete the four settings.

alter table public.intake_actions drop constraint if exists intake_actions_kind_check;
alter table public.intake_actions add constraint intake_actions_kind_check
  check (kind in ('version_filed', 'row_update', 'row_moved', 'row_created', 'note_added', 'project_created',
                  'tray_answered'));   -- a Needs a look question the helper answered

alter table public.intake_runs drop constraint if exists intake_runs_kind_check;
alter table public.intake_runs add constraint intake_runs_kind_check
  check (kind in ('agendas', 'sheet_sync', 'load', 'documents', 'mail', 'projects', 'tray'));

insert into public.intake_settings (key, value) values
  ('ai_sort_rows', 'false'::jsonb),
  ('tray_helper_enabled', 'false'::jsonb),
  ('tray_helper_max', '40'::jsonb),
  ('ai_model', '"claude-opus-5-5"'::jsonb)
on conflict (key) do nothing;

create or replace function public.undo_intake_action(p_action_id uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a        public.intake_actions;
  s        public.intake_actions;
  d        public.intake_documents;
  v_number integer;
  v_doc    uuid;
  v_undone integer := 1;
  t        public.intake_tray;
  v_tray   boolean := false;
begin
  if not public.is_firm_member(auth.uid()) then
    raise exception 'Only firm members can undo this.';
  end if;

  select * into a from public.intake_actions where id = p_action_id for update;
  if not found then
    raise exception 'That entry no longer exists.';
  end if;
  if a.undone_at is not null then
    return jsonb_build_object('undone', false, 'already', true);
  end if;

  if a.kind = 'version_filed' then
    if a.version_id is not null then
      select version_number, matter_document_id into v_number, v_doc from public.document_versions where id = a.version_id;
    end if;
    if v_doc is not null then
      if exists (select 1 from public.document_versions v where v.matter_document_id = v_doc and v.version_number > v_number) then
        raise exception 'A later version has been filed on top of this one. Remove it from the document''s page instead.';
      end if;
      if exists (select 1 from public.ai_review_runs where document_version_id = a.version_id)
         or exists (select 1 from public.redline_suggestions where document_version_id = a.version_id)
         or exists (select 1 from public.ai_chat_threads where document_version_id = a.version_id) then
        raise exception 'Someone has already worked on this version (a review, changes or a chat). Remove it from the document''s page instead.';
      end if;

      -- The version leaves the project; its file stays in storage and on SharePoint.
      delete from public.document_versions where id = a.version_id;
      update public.matter_documents m
         set last_version_number = coalesce((select max(v.version_number) from public.document_versions v where v.matter_document_id = m.id), 0)
       where m.id = v_doc;
      -- A document the intake created for this file, now empty, goes with it.
      if coalesce((a.detail->>'created_document')::boolean, false)
         and not exists (select 1 from public.document_versions v where v.matter_document_id = v_doc) then
        delete from public.matter_documents where id = v_doc;
      end if;
    end if;

    -- The row line the same arrival wrote goes too.
    for s in select * from public.intake_actions
              where group_id = a.group_id and id <> a.id and undone_at is null and kind in ('row_update', 'row_moved') loop
      perform public.intake_undo_row_action(s);
      update public.intake_actions set undone_at = now(), undone_by = auth.uid() where id = s.id;
      v_undone := v_undone + 1;
    end loop;

    -- The file goes back to Needs a look, so it can be placed properly or dropped.
    if a.intake_document_id is not null then
      update public.intake_documents
         set outcome = 'undone', handled_at = now(), matter_document_id = null, document_version_id = null,
             version_number = null, row_id = null, reason = 'undone by a person'
       where id = a.intake_document_id
       returning * into d;
      if found then
        insert into public.intake_tray (kind, payload, guess)
        values ('document_undone',
                jsonb_build_object('intake_document_id', d.id, 'file', d.filed_name, 'title', d.title,
                                   'transaction', coalesce(d.transaction_name, d.code), 'person', d.sender,
                                   'chat', d.chat, 'date', d.sent_at, 'web_url', d.web_url,
                                   'was_matter_id', a.matter_id),
                null);
      end if;
    end if;

  elsif a.kind in ('row_update', 'row_moved', 'row_created') then
    perform public.intake_undo_row_action(a);

  elsif a.kind = 'note_added' then
    if a.note_id is not null then
      delete from public.matter_notes where id = a.note_id;
    end if;

  elsif a.kind = 'tray_answered' then
    -- A Needs a look question the helper answered: what the answer added comes off, and the
    -- question goes back to Needs a look for a person (the helper never answers it again).
    if a.detail ? 'tray_id' then
      select * into t from public.intake_tray where id = (a.detail->>'tray_id')::uuid for update;
      v_tray := found;
    end if;
    if v_tray and coalesce((t.resolution->>'filed')::boolean, false) then
      raise exception 'The document has already been filed from this answer. Undo the filing instead.';
    end if;
    for s in select * from public.intake_actions
              where group_id = a.group_id and id <> a.id and undone_at is null
                and kind in ('row_update', 'row_moved', 'row_created')
              order by created_at desc loop
      perform public.intake_undo_row_action(s);
      update public.intake_actions set undone_at = now(), undone_by = auth.uid() where id = s.id;
      v_undone := v_undone + 1;
    end loop;
    if v_tray then
      if t.status = 'dropped' and t.kind in ('document_no_project', 'document_unsure', 'document_undone') then
        update public.intake_documents set outcome = 'trayed', reason = null
         where id = (t.payload->>'intake_document_id')::uuid and outcome = 'skipped' and reason = 'dropped by a person';
      end if;
      update public.intake_tray
         set status = 'open', resolution = null, resolved_by = null, resolved_at = null,
             payload = coalesce(payload, '{}'::jsonb)
                       || jsonb_build_object('helper', coalesce(payload->'helper', '{}'::jsonb) || '{"undone": true}'::jsonb)
       where id = t.id;
    end if;

  else
    raise exception 'This cannot be undone from here.';
  end if;

  update public.intake_actions set undone_at = now(), undone_by = auth.uid() where id = a.id;
  return jsonb_build_object('undone', true, 'kind', a.kind, 'count', v_undone);
end $$;

revoke all on function public.undo_intake_action(uuid) from public, anon;
grant execute on function public.undo_intake_action(uuid) to authenticated;
