-- STEMSense Cloud LMS Sync Schema (Offline-First Hybrid with Strict RLS)
-- Applied to Supabase project: stemsense (iexxhcdliomfupfzygtk, ap-south-1)

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null unique,
  full_name text not null default '',
  role text not null default 'student' check (role in ('teacher', 'student')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.profiles enable row level security;

create policy "profiles_select_own" on public.profiles for select to authenticated using ((select auth.uid()) = id);
create policy "profiles_insert_own" on public.profiles for insert to authenticated with check ((select auth.uid()) = id);
create policy "profiles_update_own_locked_role" on public.profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id and role = (select p.role from public.profiles p where p.id = (select auth.uid())));

create table if not exists public.classes (
  id text primary key,
  code text not null unique,
  teacher_id uuid not null references auth.users(id) on delete cascade,
  name text not null,
  subject text,
  teacher_name text,
  active_room_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_classes_teacher_id on public.classes(teacher_id);
create index if not exists idx_classes_code on public.classes(code);
alter table public.classes enable row level security;

create table if not exists public.enrollments (
  id text primary key,
  class_id text not null references public.classes(id) on delete cascade,
  student_id uuid references auth.users(id) on delete set null,
  student_local_id text,
  student_name text not null,
  email text not null default '',
  status text not null default 'invited' check (status in ('invited', 'joined')),
  joined_at timestamptz not null default now()
);
create index if not exists idx_enrollments_class_id on public.enrollments(class_id);
create index if not exists idx_enrollments_student_id on public.enrollments(student_id);
create index if not exists idx_enrollments_email_lower on public.enrollments(lower(email)) where email <> '';
create unique index if not exists uq_enrollments_class_email on public.enrollments(class_id, lower(email)) where email <> '';
alter table public.enrollments enable row level security;

create policy "classes_teacher_all" on public.classes for all to authenticated
  using (teacher_id = (select auth.uid())) with check (teacher_id = (select auth.uid()));
create policy "classes_student_select_enrolled" on public.classes for select to authenticated
  using (exists (select 1 from public.enrollments e where e.class_id = classes.id and (e.student_id = (select auth.uid()) or (e.email <> '' and lower(e.email) = lower(coalesce((select auth.jwt())->>'email', ''))))));

create policy "enrollments_teacher_all" on public.enrollments for all to authenticated
  using (exists (select 1 from public.classes c where c.id = enrollments.class_id and c.teacher_id = (select auth.uid())))
  with check (exists (select 1 from public.classes c where c.id = enrollments.class_id and c.teacher_id = (select auth.uid())));
create policy "enrollments_student_select_own" on public.enrollments for select to authenticated
  using (student_id = (select auth.uid()) or (email <> '' and lower(email) = lower(coalesce((select auth.jwt())->>'email', ''))));
create policy "enrollments_student_claim_invite" on public.enrollments for update to authenticated
  using (status = 'invited' and email <> '' and lower(email) = lower(coalesce((select auth.jwt())->>'email', '')))
  with check (student_id = (select auth.uid()) and status = 'joined' and lower(email) = lower(coalesce((select auth.jwt())->>'email', '')));

create table if not exists public.attendance_logs (
  id text primary key,
  class_id text not null references public.classes(id) on delete cascade,
  session_id text,
  room_code text,
  student_id uuid references auth.users(id) on delete set null,
  student_name text not null,
  joined_at timestamptz,
  left_at timestamptz,
  duration_sec integer not null default 0,
  status text
);
create index if not exists idx_attendance_class_student on public.attendance_logs(class_id, student_id);
create index if not exists idx_attendance_student_id on public.attendance_logs(student_id);
alter table public.attendance_logs enable row level security;

create table if not exists public.custom_quizzes (
  id text primary key,
  class_id text not null references public.classes(id) on delete cascade,
  title text not null,
  time_limit_sec integer,
  questions_json jsonb not null default '[]'::jsonb,
  is_published boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists idx_custom_quizzes_class_id on public.custom_quizzes(class_id);
alter table public.custom_quizzes enable row level security;

create table if not exists public.assignments (
  id text primary key,
  class_id text not null references public.classes(id) on delete cascade,
  title text not null,
  description text not null default '',
  doc_id text,
  quiz_id text,
  due_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists idx_assignments_class_id on public.assignments(class_id);
alter table public.assignments enable row level security;

create table if not exists public.submissions (
  id text primary key,
  class_id text not null references public.classes(id) on delete cascade,
  quiz_id text,
  assignment_id text,
  student_id uuid not null references auth.users(id) on delete cascade,
  student_name text not null,
  answers_json jsonb,
  score numeric,
  max_score numeric,
  teacher_feedback text,
  graded_at timestamptz,
  submitted_at timestamptz not null default now()
);
create index if not exists idx_submissions_class_student on public.submissions(class_id, student_id);
create index if not exists idx_submissions_student_id on public.submissions(student_id);
alter table public.submissions enable row level security;

create table if not exists public.assignment_submissions (
  id text primary key,
  assignment_id text not null references public.assignments(id) on delete cascade,
  class_id text not null references public.classes(id) on delete cascade,
  student_id uuid not null references auth.users(id) on delete cascade,
  student_name text not null,
  text_content text not null,
  status text not null default 'submitted' check (status in ('submitted', 'graded')),
  score numeric,
  feedback text not null default '',
  submitted_at timestamptz not null default now(),
  graded_at timestamptz,
  unique (assignment_id, student_id)
);
create index if not exists idx_assignment_subs_assignment_id on public.assignment_submissions(assignment_id);
create index if not exists idx_assignment_subs_class_id on public.assignment_submissions(class_id);
create index if not exists idx_assignment_subs_student_id on public.assignment_submissions(student_id);
alter table public.assignment_submissions enable row level security;

create table if not exists public.doubts (
  id text primary key,
  class_id text references public.classes(id) on delete cascade,
  student_id uuid references auth.users(id) on delete cascade,
  student_name text,
  mode text not null default 'async' check (mode in ('live', 'async')),
  doc_id text,
  page_number integer,
  block_id text,
  region_label text,
  ai_attempt text,
  question_text text,
  question_audio_url text,
  status text not null default 'open' check (status in ('open', 'answered')),
  reply_text text,
  reply_audio_url text,
  created_at timestamptz not null default now(),
  replied_at timestamptz
);
create index if not exists idx_doubts_class_status on public.doubts(class_id, status);
create index if not exists idx_doubts_student_id on public.doubts(student_id);
alter table public.doubts enable row level security;

create table if not exists public.study_notes (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  class_id text,
  session_id text,
  doc_id text,
  doc_title text,
  page_number integer,
  block_id text,
  section_title text,
  transcript_text text,
  summary_md text,
  key_points_json jsonb,
  created_at timestamptz not null default now()
);
create index if not exists idx_study_notes_owner_id on public.study_notes(owner_id);
create index if not exists idx_study_notes_class_doc on public.study_notes(class_id, doc_id);
alter table public.study_notes enable row level security;

-- Private storage bucket for doubt audio clips
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('doubt-audio', 'doubt-audio', false, 15728640, array['audio/webm', 'audio/wav', 'audio/mpeg', 'audio/ogg', 'audio/mp4', 'audio/x-m4a'])
on conflict (id) do nothing;
