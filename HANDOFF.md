# LectureNotes Handoff Guide

Copy-ready context for continuing this project in Claude or another Antigravity session. Contains **no secrets**.

## Live Infrastructure

- **Repo (private):** `https://github.com/Jagrnghtt/lecture-notes` (branch `main`)
- **Live app (Vercel):** `https://lecture-notes-nu.vercel.app`
- **Vercel project:** `lecture-notes` (`prj_r7ehRwuibkD2ZatqDq8KWz7JjzrK`, team `Jagrnghtt's team` / `team_5AD1slnaqiE3u1FZZxkxjNUM`)
  - Auto-deploys on push to `main`.
- **Supabase project:** `vzjlogemdrzidxsjqhnt` (`us-west-2`, Postgres 17)
  - Site URL & redirect callback configured for `https://lecture-notes-nu.vercel.app/auth/callback` (and `http://localhost:3000/auth/callback`).
  - Magic Link email template includes both `{{ .ConfirmationURL }}` and `{{ .Token }}` (6-digit OTP).
- **Environment variable names** (already set in local `.env.local` and Vercel; never print values):
  - `NEXT_PUBLIC_SUPABASE_URL`
  - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
  - `GEMINI_API_KEY` *(server-side only)*
  - `GEMINI_MODEL` *(default `gemini-3.5-flash-lite`, server-side only)*
- **Local Node path:** `~/.nvm/versions/node/v24.14.1/bin` (not on default zsh PATH in some shells).

## What Is Done & Verified (~45% of full app)

- **Auth & security:** Email magic-link + 6-digit OTP login (`/login`, `/auth/callback`, `src/middleware.ts`).
- **Database (`supabase/migrations/`):**
  - `0001_init.sql` — Tables `courses`, `templates`, `lectures`, `segments`, `transcripts`, `notes` with RLS, `updated_at` trigger, and private `audio` bucket (100 MB limit, MIME allowlist, `{user_id}/...` folder RLS).
  - `0002_grant_authenticated.sql` — Grants `usage` on `public` and `select/insert/update/delete` on all 6 tables to `authenticated`.
  - All 6 tables, grants, and storage policies are applied and live in Supabase.
- **PWA & design:** `src/app/manifest.ts`, PNG icons in `public/icons/`, iOS Safari metadata, calm minimal light/dark mode, single blue accent (`#2563eb` / `#60a5fa`).
- **Screens:**
  - Library (`/`): add/delete courses (with optional `code` and `glossary`), lectures grouped by course.
  - Record (`/record`): `MediaRecorder.isTypeSupported` (prefers `audio/mp4` on Safari, strips `;codecs=...` for bucket allowlist), 5-minute stop/restart standalone segments (no timeslice), wake lock, IndexedDB backup (`src/lib/recording/db.ts`) deleted only after both Storage upload and `segments` upsert succeed, auto-retry on `online`, manual retry banner.
  - Lecture (`/lectures/[id]`): edit/delete lecture (removes Storage objects), tabbed Notes / Transcript / Audio view with signed-URL playback and queued local-segment retry.
  - Templates (`/templates`): full CRUD + single default template handling.
  - Settings (`/settings`): signed-in email, appearance note, iPhone install hint, sign out.
- **Latest verified commit:** `8ef77af` (recording, IndexedDB, direct upload, and playback tested working live by the user).

## Non-Negotiable Rules (from `AGENTS.md`)

- **Stack (do not change):** Next.js App Router, TypeScript, Tailwind v4, Supabase, Vercel.
- **Transcription:** Gemini API, model `gemini-transcribe-1`, using `GEMINI_API_KEY`, with word-level timestamps. **Never use Groq or Whisper.** Do **not** send custom vocabulary with timestamps; use `courses.glossary` when generating notes.
- **Notes & chat:** Gemini API, model `process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"`.
- **Hard rules:**
  - Mobile-first (iPhone Safari), installable PWA, also good on desktop.
  - API keys are server-side only. RLS on every table and storage bucket.
  - Audio goes browser → Supabase Storage directly (never through a Vercel function body).
  - Never lose a recording (IndexedDB until upload succeeds).
  - Record 5-minute segments by stopping/restarting `MediaRecorder` (no timeslice).
  - On HTTP `429` from Gemini, queue the job and retry after the stated wait (`Retry-After` / error retryDelay).
  - Small focused changes, no extra libraries unless asked.
  - After edits: run `npm run typecheck && npm run build`, fix errors, reply in under 10 lines.

## What Is Left (in recommended order)

### 1. Background Job Queue + Transcription (`gemini-transcribe-1`)
- Add migration `supabase/migrations/0003_jobs.sql`:
  - `public.jobs` (`id`, `user_id`, `lecture_id`, `segment_id` nullable, `kind` in `('transcribe', 'notes')`, `status` in `('queued', 'running', 'done', 'failed')`, `run_after timestamptz`, `attempts int`, `max_attempts int`, `last_error text`, `payload jsonb`, timestamps) with RLS **and** `grant select, insert, update, delete on public.jobs to authenticated`.
  - Also harden `public.set_updated_at` with `set search_path = ''` (fixes Supabase advisor lint `0011_function_search_path_mutable`).
- Build `src/lib/gemini/` helper (native `fetch` — no extra SDK needed, or check current Gemini REST docs for `gemini-transcribe-1` word-level timestamp response format before writing):
  - Transcribe endpoint (`POST /api/lectures/[id]/transcribe` + worker/retry endpoint `POST /api/jobs/run` protected by authenticated user ownership or cron secret).
  - Read audio from Supabase Storage server-side using a short-lived signed URL (or user-scoped Supabase server client downloading the private object — remember Vercel Hobby has short function timeouts, so process **one segment per call**!).
  - Save full text + `words` (`[{ word, start, end }]`) into `transcripts`, mark segment `status = 'transcribed'`.
  - Do **not** pass custom vocabulary/glossary during timestamped transcription.
  - On `429`, parse retry delay (`Retry-After` header or JSON error delay) and update job `status = 'queued'`, `run_after = now() + delay`, returning cleanly instead of failing.
- Wire a **Transcribe** button and live status / retry indicator on `/lectures/[id]`.

### 2. Notes Generation (`GEMINI_MODEL`)
- `POST /api/lectures/[id]/notes` (accepts optional `templateId`, defaults to user's default template).
- Combines full lecture transcript (ordered by `segment_index`), selected template `instructions`, and parent course `glossary` terms to fix terminology/spelling cleanly.
- Calls `process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"`.
- Handles `429` via the same `jobs` queue (`kind = 'notes'`).
- Stores Markdown in `public.notes`, updates `lectures.status = 'ready'`.
- Add template selector + **Generate notes** button + clean Markdown rendering (simple safe renderer or minimal formatting without adding heavy libraries) on `/lectures/[id]`.

### 3. Lecture Chat (`GEMINI_MODEL`)
- `POST /api/lectures/[id]/chat` grounded in the lecture's transcript + notes + course glossary.
- Simple ephemeral chat UI (or optional `chat_messages` table if persistence is requested — ask user before adding extra tables).
- Add a **Chat** tab on `/lectures/[id]` with large mobile tap targets and `429` friendly retry message.

### 4. Final Polish
- Clickable word/segment timestamps in Transcript tab that jump the matching `<audio>` element to that second.
- Copy / export notes button (`.md` or clipboard).
- Optional single-student hardening: turn off **Allow new users to sign up** in Supabase Auth after verifying sign-in.

## Paste-Ready Starter Prompt (for Claude or a new Antigravity account)

```text
Read AGENTS.md and HANDOFF.md first. Everything through recording, IndexedDB queue, direct Supabase Storage upload, audio playback, GitHub, and Vercel deployment is already done and live.

Follow AGENTS.md strictly (no Groq/Whisper, no extra libraries, server-side Gemini only, RLS + authenticated grants on any new table, handle 429 by queueing and retrying after stated wait).

Start with Step 1 from HANDOFF.md:
1. Verify the exact REST API request/response format for Gemini `gemini-transcribe-1` with word-level timestamps before writing code.
2. Add `supabase/migrations/0003_jobs.sql` (including `authenticated` grants and `set search_path = ''` on `set_updated_at`).
3. Build server-side per-segment transcription + 429 retry queue and wire it into `/lectures/[id]`.
4. Run `npm run typecheck && npm run build`, fix errors, commit/push (Vercel auto-deploys), and reply in under 10 lines.
```
