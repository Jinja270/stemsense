# Design: Remove Live Classroom, Attendance, Recorded Class Notes & Study Notes

## Intent & Why
Live classroom calling (WebRTC), real-time WebSocket room sync, live-room attendance, and recorded class notes / study guides add ~10,000+ lines of fragile state and compete poorly with Google Meet. Meanwhile, STEMSense's core value is the accessible blind-first STEM Reader (with 3-lane Supertonic 3 TTS, diagram tours, sonification, Math Tree, voice commands, EN/HI + 6 regional languages) paired with lightweight async LMS tools (Classes, Assignments, Custom Quizzes, Gradebook, Async Doubts, Cloud Auth).

## Goals
- Hard-delete all live classroom, WebRTC, WebSocket sync, attendance, recorded class notes, and study-notes/guides code across backend, frontend, alert clips, shortcuts, and tests.
- Keep **Classes, Join by 6-char Class Code, Roster, Assignments, Custom Quizzes, Gradebook (grades only), Async Doubts, Cloud Auth, and the entire STEM Reader** working with zero regressions.
- Keep the two separate Windows editions (`Teacher` LMS Console on `:3000/:8000` and `Student` Reader/LMS on `:3001/:8001`).
- Execute on branch `chore/remove-live-classroom` so `main` (`2598df3`) remains a clean rollback point.

## Non-Goals & Anti-Goals
- Do **not** touch `supabase/` migrations or drop existing SQLite/Postgres tables (keeps existing cloud and local data non-destructive).
- Do **not** alter `AssignmentDetailModal.tsx` Read Aloud / `Alt+M` dictation, `CustomQuizBuilder.tsx` Supabase `404` fallback, Teacher Edition global mute, startup `!editionInfo.isResolved` gate, or the 3-lane priority TTS queue.
- Do **not** recreate retired `packaging/stemsense.iss`.
- Do **not** touch `pitch_deck/`, `demo_video/`, `mindmap-out/`, or pre-existing untracked zips.

## Approaches Considered
1. **Clean hard delete (CHOSEN):** Remove all live-room, WebRTC, WebSocket sync, attendance, and class-notes-recording files, routes, UI, shortcuts, alert clips, and live-only tests. Smallest long-term surface, zero dead code.
2. **UI-hide / soft remove (rejected):** Keeps ~9k+ lines of dormant complexity.
3. **Keep text-only sync, delete WebRTC audio (rejected):** User explicitly chose to remove live class entirely.

## Exact Deletion & Cleanup Scope

### 1. Frontend Files to Delete
- `web/src/components/ClassroomModal.tsx` (770 lines)
- `web/src/components/ClassroomStudentBar.tsx` (1,121 lines)
- `web/src/components/classroom/ClassroomMeetBar.tsx` (397 lines)
- `web/src/components/classroom/StartClassModal.tsx` (681 lines)
- `web/src/components/classroom/AttendancePanel.tsx` (258 lines)
- `web/src/components/classroom/StudentNotesPanel.tsx`
- `web/src/lib/classroomSync.ts` (592 lines)
- `web/src/lib/supabaseRoomTransport.ts`
- `web/src/lib/useClassNotesRecorder.ts` (447 lines)
- `web/src/lib/useClassroomAudio.ts` (1,241 lines)
- `web/src/lib/useClassroomSync.ts` (1,860 lines)

### 2. Frontend Files to Edit (Keep Core, Strip Live Wiring)
- `web/src/components/WorkspaceShell.tsx`: remove `classroom`, `classroomAudio`, `notesRecorder`, `bgLiveRoom`, `bgLiveRoomBannerEl`, `classroomModalEl`, `classroomMeetBarEl`, `classroomMeetBarBottomEl`, `classroomStudentBarEl`, `classEndingState`/`handleRoomEnded`/`finalizeStudentClassEnd`, `teacherSnapshot`, `studentActionsRef`, live-only keyboard shortcuts (`Alt+J`, `Alt+H`, `Alt+M` live mic, `Alt+F`, `Alt+U`, `Alt+Q`, `Alt+R`, `Alt+D`, `Ctrl+Shift+M`), and live-only `onPushQuizLive` / `onLaunchLiveClass` callbacks.
- `web/src/components/classroom/StudentHome.tsx`: remove 4-digit Live Room Code join path, `localLiveRoom` polling, `announceClassLive`, `autoJoinLive` toggle, `classEndedNotice`, `J` live-join button/shortcut, and `My Saved Study Guides` (`StudentNotesPanel` / `N` shortcut) (keep 6-char Class Code join, My Classes, Assignments & Quizzes, My Doubts, Ask Teacher, Library, Refresh, Help).
- `web/src/components/classroom/TeacherDashboard.tsx`: remove `Launch Live Class`, `Return to Live Class`, `LIVE · Room XXXX` pill, `StartClassModal`, `Push Live`, and `Attendance` sub-tab (rename tab to `Gradebook`; keep My Classes, Create Class, View Roster, Delete Class, Assignments & Quizzes, Grades, Doubt Inbox).
- `web/src/components/classroom/CustomQuizBuilder.tsx`: remove `onPushQuizLive` / `Push Live` button.
- `web/src/lib/alertAudio.ts` + `scripts/generate_alert_clips.py` + `web/public/audio/alerts/{en,hi}/`: remove 13 obsolete clip IDs / 26 MP3s — 11 live-only (`class_live_home`, `class_live_bg`, `live_quiz_pushed`, `live_doubt_reply`, `class_ended`, `ws_disconnected`, `mic_granted`, `mic_revoked`, `audio_blocked`, `audio_failed`, `not_in_live_class`) plus 2 notes/recording (`note_save_failed`, `recording_failed`). Kept 18 EN + 18 HI = 36 MP3s.
- `web/src/lib/audioCues.ts`: left untouched (low risk).
- `web/src/lib/voiceCommands.ts`: remove 14 live-only voice commands + `open_study_guides` (keep Reader/Library/StudentHome/Quiz/Doubt/Lang/Help/Palette commands).
- `web/src/lib/lmsClient.ts` & `web/src/lib/cloudPull.ts` & `web/src/lib/cloudSync.ts`: remove live-room state sync (`update_class_live_state`), attendance client helpers (`Attendance*`, `pullCloudAttendance`), and study-notes client helpers (`StudyNoteRecord`, `GenerateStudyNotePayload`, `generateStudyNote`, `listStudyNotes`, `deleteStudyNote`, `getStudyNoteExportUrl`, `pullCloudStudyNotes`) — keep all class/roster/assignment/quiz/gradebook/doubt/profile helpers intact.
- `web/src/lib/ttsClient.ts`: remove live-room references only if any; keep 3-lane priority queue untouched.
- `web/src/components/StudyDialogs.tsx`: keep Ask Page (`4`), Quiz (`QuizDialog`), Jump Page — remove live-room escalation flags only if dead.

### 3. Backend Files to Delete / Edit
- Delete `api/app/rooms.py` (1,953 lines).
- `api/app/main.py` & `api/app/routes_lms.py`: remove `rooms` import/router, `/api/rooms*`, `/ws/rooms*`, attendance endpoints (`/api/v1/classes/{id}/attendance*`, `/api/v1/attendance*`), study-notes endpoints (`/api/v1/study-notes*`), and room-only WebRTC ICE/TURN routes. Keep `/api/v1/classes*`, `/api/v1/quizzes*`, `/api/v1/assignments*`, `/api/v1/submissions*`, `/api/v1/gradebook*`, `/api/v1/doubts*`, `/api/v1/students*`, `/api/v1/profile`, `/api/v1/tts*`, `/api/v1/stt*`, `/api/v1/tutor*`, `/api/v1/sessions*`, `/api/v1/library*`, `/api/v1/edition`, `/health`.
- `api/app/storage/classroom_db.py`: remove unused room/attendance/study-notes helper methods (keep existing tables/schema DDL untouched so existing DBs open cleanly with zero migration errors).

### 4. Tests to Delete / Update
- Delete live-only tests:
  - `tests/test_classroom_rooms.py`
  - `web/tests/classroom_sync.spec.ts`
  - `web/tests/live_class_realtime.spec.ts`
  - `web/tests/live_classroom_meet.spec.ts`
  - `web/tests/four_fixes_e2e.spec.ts`
  - `web/tests/full_system_gauntlet.spec.ts`
- Update mixed tests (remove live-room/attendance/study-notes assertions, keep all async LMS/Reader/a11y/WCAG checks):
  - `tests/test_lms_phase1.py`..`test_lms_phase4.py`, `tests/test_concurrency_and_realtime.py`, `tests/test_deep_audit_27.py`, `tests/test_final_bug_sweep.py`, `tests/test_hardening.py`, `tests/test_overhaul_fixes.py`.
  - `web/tests/student_blind_access.spec.ts`, `web/tests/final_bug_sweep.spec.ts`, `web/tests/custom_quiz_gradebook.spec.ts`, `web/tests/deep_audit_27.spec.ts`, `web/tests/notes_and_doubts.spec.ts` (trimmed to async doubts only).

## Verification Plan
- `git diff --stat` confirms zero edits to `supabase/`, `pitch_deck/`, `demo_video/`, `docs/` (beyond this spec), `mindmap-out/`, or `packaging/stemsense.iss`.
- `python -m py_compile` on touched backend files.
- `pytest -q -W default` passes 100%.
- `web/`: `npx tsc --noEmit`, `npm run lint -- --quiet`, `npm run build` all exit `0`.
- Surviving Playwright specs pass with `0` WCAG 2.2 AA violations.
- Sync & rebuild both installed apps (`Teacher` and `Student`), restart both via their real `.bat` launchers, verify `/api/v1/edition` returns `"teacher"` on `:3000` and `"student"` on `:3001`.
- Recompile both dedicated installers (`packaging/stemsense_teacher.iss`, `packaging/stemsense_student.iss`) and push `chore/remove-live-classroom` merged to `main` only after full pass.
