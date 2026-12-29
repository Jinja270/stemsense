-- Tighten student update RLS policy on public.submissions so students can
-- never overwrite teacher-controlled grading columns (score, max_score,
-- teacher_feedback, graded_at).
-- Safe & idempotent: safe to re-run against an already-migrated project.

drop policy if exists "submissions_student_update_own" on public.submissions;
create policy "submissions_student_update_own"
  on public.submissions for update
  to authenticated
  using (
    student_id = (select auth.uid())
    and graded_at is null
    and score is null
    and max_score is null
    and coalesce(teacher_feedback, '') = ''
  )
  with check (
    student_id = (select auth.uid())
    and graded_at is null
    and score is null
    and max_score is null
    and coalesce(teacher_feedback, '') = ''
  );
