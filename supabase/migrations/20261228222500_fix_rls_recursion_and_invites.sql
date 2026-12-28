-- Fix 42P17 infinite RLS recursion between classes, enrollments, and profiles
-- using least-privilege helpers inside a non-exposed `private` schema.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create or replace function private.is_class_teacher(p_class_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.classes c
    where c.id = p_class_id
      and c.teacher_id = (select auth.uid())
  );
$$;

create or replace function private.is_enrolled_or_invited(p_class_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.enrollments e
    where e.class_id = p_class_id
      and (
        e.student_id = (select auth.uid())
        or (
          e.email <> ''
          and lower(e.email) = lower(coalesce((select auth.jwt())->>'email', ''))
        )
      )
  );
$$;

create or replace function private.is_enrolled_student(p_class_id text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.enrollments e
    where e.class_id = p_class_id
      and e.student_id = (select auth.uid())
      and e.status = 'joined'
  );
$$;

create or replace function private.current_profile_role()
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select p.role
  from public.profiles p
  where p.id = (select auth.uid())
  limit 1;
$$;

revoke all on function private.is_class_teacher(text) from public;
revoke all on function private.is_enrolled_or_invited(text) from public;
revoke all on function private.is_enrolled_student(text) from public;
revoke all on function private.current_profile_role() from public;

grant execute on function private.is_class_teacher(text) to authenticated;
grant execute on function private.is_enrolled_or_invited(text) to authenticated;
grant execute on function private.is_enrolled_student(text) to authenticated;
grant execute on function private.current_profile_role() to authenticated;

drop policy if exists "profiles_update_own_locked_role" on public.profiles;
create policy "profiles_update_own_locked_role"
  on public.profiles for update
  to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id and role = (select private.current_profile_role()));

drop policy if exists "classes_student_select_enrolled" on public.classes;
create policy "classes_student_select_enrolled"
  on public.classes for select
  to authenticated
  using ((select private.is_enrolled_or_invited(id)));

drop policy if exists "enrollments_teacher_all" on public.enrollments;
create policy "enrollments_teacher_all"
  on public.enrollments for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "enrollments_student_decline_invite" on public.enrollments;
create policy "enrollments_student_decline_invite"
  on public.enrollments for delete
  to authenticated
  using (
    status = 'invited'
    and email <> ''
    and lower(email) = lower(coalesce((select auth.jwt())->>'email', ''))
  );

drop policy if exists "attendance_teacher_all" on public.attendance_logs;
create policy "attendance_teacher_all"
  on public.attendance_logs for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "attendance_student_insert_own" on public.attendance_logs;
create policy "attendance_student_insert_own"
  on public.attendance_logs for insert
  to authenticated
  with check (student_id = (select auth.uid()) and (select private.is_enrolled_student(class_id)));

drop policy if exists "quizzes_teacher_all" on public.custom_quizzes;
create policy "quizzes_teacher_all"
  on public.custom_quizzes for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "quizzes_student_select_published" on public.custom_quizzes;
create policy "quizzes_student_select_published"
  on public.custom_quizzes for select
  to authenticated
  using (is_published = true and (select private.is_enrolled_student(class_id)));

drop policy if exists "assignments_teacher_all" on public.assignments;
create policy "assignments_teacher_all"
  on public.assignments for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "assignments_student_select_enrolled" on public.assignments;
create policy "assignments_student_select_enrolled"
  on public.assignments for select
  to authenticated
  using ((select private.is_enrolled_student(class_id)));

drop policy if exists "submissions_teacher_all" on public.submissions;
create policy "submissions_teacher_all"
  on public.submissions for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "submissions_student_insert_own" on public.submissions;
create policy "submissions_student_insert_own"
  on public.submissions for insert
  to authenticated
  with check (student_id = (select auth.uid()) and (select private.is_enrolled_student(class_id)));

drop policy if exists "assignment_subs_teacher_all" on public.assignment_submissions;
create policy "assignment_subs_teacher_all"
  on public.assignment_submissions for all
  to authenticated
  using ((select private.is_class_teacher(class_id)))
  with check ((select private.is_class_teacher(class_id)));

drop policy if exists "assignment_subs_student_insert_own" on public.assignment_submissions;
create policy "assignment_subs_student_insert_own"
  on public.assignment_submissions for insert
  to authenticated
  with check (
    student_id = (select auth.uid())
    and status = 'submitted'
    and (select private.is_enrolled_student(class_id))
  );

drop policy if exists "doubts_teacher_select_update" on public.doubts;
create policy "doubts_teacher_select_update"
  on public.doubts for select
  to authenticated
  using (class_id is not null and (select private.is_class_teacher(class_id)));

drop policy if exists "doubts_teacher_update" on public.doubts;
create policy "doubts_teacher_update"
  on public.doubts for update
  to authenticated
  using (class_id is not null and (select private.is_class_teacher(class_id)))
  with check (class_id is not null and (select private.is_class_teacher(class_id)));
