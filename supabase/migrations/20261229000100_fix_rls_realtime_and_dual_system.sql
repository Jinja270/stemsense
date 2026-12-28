-- Fix missing RLS policies, add private doubt-audio storage access,
-- add live_server_url + cross-network join RPC, and enable Supabase Realtime.
-- Safe & idempotent: safe to re-run against an already-migrated project.

-- 1. Dual-system live hosting metadata on public.classes
alter table public.classes
  add column if not exists live_server_url text;

-- 2. Missing RLS policies (strict, non-recursive, using (select auth.uid()) & private.* helpers)

-- 2a. public.study_notes (owner-only CRUD)
drop policy if exists "study_notes_select_own" on public.study_notes;
create policy "study_notes_select_own"
  on public.study_notes for select
  to authenticated
  using (owner_id = (select auth.uid()));

drop policy if exists "study_notes_insert_own" on public.study_notes;
create policy "study_notes_insert_own"
  on public.study_notes for insert
  to authenticated
  with check (owner_id = (select auth.uid()));

drop policy if exists "study_notes_update_own" on public.study_notes;
create policy "study_notes_update_own"
  on public.study_notes for update
  to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()));

drop policy if exists "study_notes_delete_own" on public.study_notes;
create policy "study_notes_delete_own"
  on public.study_notes for delete
  to authenticated
  using (owner_id = (select auth.uid()));

-- 2b. public.doubts (student select/insert/update own open rows)
drop policy if exists "doubts_student_select_own" on public.doubts;
create policy "doubts_student_select_own"
  on public.doubts for select
  to authenticated
  using (student_id = (select auth.uid()));

drop policy if exists "doubts_student_insert_own" on public.doubts;
create policy "doubts_student_insert_own"
  on public.doubts for insert
  to authenticated
  with check (
    student_id = (select auth.uid())
    and (
      class_id is null
      or (select private.is_enrolled_student(class_id))
    )
  );

drop policy if exists "doubts_student_update_own_open" on public.doubts;
create policy "doubts_student_update_own_open"
  on public.doubts for update
  to authenticated
  using (student_id = (select auth.uid()) and status = 'open')
  with check (student_id = (select auth.uid()) and status = 'open');

-- 2c. public.submissions (student select/update own rows)
drop policy if exists "submissions_student_select_own" on public.submissions;
create policy "submissions_student_select_own"
  on public.submissions for select
  to authenticated
  using (student_id = (select auth.uid()));

drop policy if exists "submissions_student_update_own" on public.submissions;
create policy "submissions_student_update_own"
  on public.submissions for update
  to authenticated
  using (student_id = (select auth.uid()))
  with check (student_id = (select auth.uid()));

-- 2d. public.assignment_submissions (student select own rows, update own ungraded rows)
drop policy if exists "assignment_subs_student_select_own" on public.assignment_submissions;
create policy "assignment_subs_student_select_own"
  on public.assignment_submissions for select
  to authenticated
  using (student_id = (select auth.uid()));

drop policy if exists "assignment_subs_student_update_own_ungraded" on public.assignment_submissions;
create policy "assignment_subs_student_update_own_ungraded"
  on public.assignment_submissions for update
  to authenticated
  using (student_id = (select auth.uid()) and status = 'submitted')
  with check (student_id = (select auth.uid()) and status = 'submitted');

-- 2e. public.attendance_logs (student select/update own rows)
drop policy if exists "attendance_student_select_own" on public.attendance_logs;
create policy "attendance_student_select_own"
  on public.attendance_logs for select
  to authenticated
  using (student_id = (select auth.uid()));

drop policy if exists "attendance_student_update_own" on public.attendance_logs;
create policy "attendance_student_update_own"
  on public.attendance_logs for update
  to authenticated
  using (student_id = (select auth.uid()))
  with check (student_id = (select auth.uid()));

-- 3. Private storage bucket `doubt-audio` policies & least-privilege helper
create or replace function private.can_read_doubt_audio(p_object_name text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select
    coalesce(p_object_name, '') <> ''
    and (
      (storage.foldername(p_object_name))[1] = (select auth.uid())::text
      or exists (
        select 1
        from public.doubts d
        where (d.question_audio_url = p_object_name or d.reply_audio_url = p_object_name)
          and (
            d.student_id = (select auth.uid())
            or (
              d.class_id is not null
              and (select private.is_class_teacher(d.class_id))
            )
          )
      )
    );
$$;

revoke all on function private.can_read_doubt_audio(text) from public;
grant execute on function private.can_read_doubt_audio(text) to authenticated;

drop policy if exists "doubt_audio_insert_own_folder" on storage.objects;
create policy "doubt_audio_insert_own_folder"
  on storage.objects for insert
  to authenticated
  with check (
    bucket_id = 'doubt-audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "doubt_audio_update_own_folder" on storage.objects;
create policy "doubt_audio_update_own_folder"
  on storage.objects for update
  to authenticated
  using (
    bucket_id = 'doubt-audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'doubt-audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "doubt_audio_select_authorized" on storage.objects;
create policy "doubt_audio_select_authorized"
  on storage.objects for select
  to authenticated
  using (
    bucket_id = 'doubt-audio'
    and (select private.can_read_doubt_audio(name))
  );

-- 4. SECURITY DEFINER RPC for cross-network join by 6-char class code
create or replace function public.join_class_by_code_cloud(
  p_code text,
  p_student_name text
)
returns table (
  id text,
  code text,
  name text,
  subject text,
  teacher_name text,
  active_room_code text,
  live_server_url text
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := (select auth.uid());
  v_email text := lower(trim(coalesce((select auth.jwt())->>'email', '')));
  v_code text := upper(trim(coalesce(p_code, '')));
  v_name text := trim(coalesce(p_student_name, ''));
  v_class public.classes%rowtype;
  v_existing public.enrollments%rowtype;
  v_derived_name text := '';
  v_local_part text := '';
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if v_code = '' then
    raise exception 'Class code is required';
  end if;

  select *
  into v_class
  from public.classes c
  where upper(c.code) = v_code
  limit 1;

  if not found then
    raise exception 'Class not found for that join code';
  end if;

  if v_email <> '' then
    v_local_part := split_part(v_email, '@', 1);
    v_derived_name := lower(trim(regexp_replace(v_local_part, '[._-]+', ' ', 'g')));
  end if;

  -- Check existing row by student_id first, then by email invite (respects uq_enrollments_class_email).
  select *
  into v_existing
  from public.enrollments e
  where e.class_id = v_class.id
    and e.student_id = v_uid
  limit 1;

  if not found and v_email <> '' then
    select *
    into v_existing
    from public.enrollments e
    where e.class_id = v_class.id
      and e.email <> ''
      and lower(e.email) = v_email
    limit 1;
  end if;

  if found then
    update public.enrollments e
    set
      student_id = v_uid,
      email = case when v_email <> '' then v_email else e.email end,
      status = 'joined',
      student_name = case
        when v_name <> '' and (
          trim(coalesce(e.student_name, '')) = ''
          or lower(trim(e.student_name)) = v_email
          or (v_local_part <> '' and lower(trim(e.student_name)) = v_local_part)
          or (v_derived_name <> '' and lower(trim(e.student_name)) = v_derived_name)
          or lower(trim(e.student_name)) = 'student'
        ) then v_name
        when trim(coalesce(e.student_name, '')) = '' then coalesce(nullif(v_name, ''), nullif(v_local_part, ''), 'Student')
        else e.student_name
      end,
      joined_at = case when e.status = 'invited' then pg_catalog.now() else e.joined_at end
    where e.id = v_existing.id;
  else
    insert into public.enrollments (
      id,
      class_id,
      student_id,
      student_name,
      email,
      status,
      joined_at
    )
    values (
      replace(pg_catalog.gen_random_uuid()::text, '-', ''),
      v_class.id,
      v_uid,
      coalesce(nullif(v_name, ''), nullif(initcap(v_derived_name), ''), 'Student'),
      v_email,
      'joined',
      pg_catalog.now()
    );
  end if;

  return query
  select
    v_class.id,
    v_class.code,
    v_class.name,
    v_class.subject,
    v_class.teacher_name,
    v_class.active_room_code,
    v_class.live_server_url;
end;
$$;

revoke all on function public.join_class_by_code_cloud(text, text) from public;
revoke execute on function public.join_class_by_code_cloud(text, text) from anon;
grant execute on function public.join_class_by_code_cloud(text, text) to authenticated;

-- 5. Enable Supabase Realtime (replica identity full on updated tables + safe per-table publication add)
alter table public.classes replica identity full;
alter table public.enrollments replica identity full;
alter table public.doubts replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.classes;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.enrollments;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.custom_quizzes;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.assignments;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.submissions;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.assignment_submissions;
exception
  when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table public.doubts;
exception
  when duplicate_object then null;
end $$;
