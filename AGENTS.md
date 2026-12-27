# LectureNotes: AI notetaker for one student
## Stack (do not change)
Next.js App Router, TypeScript, Tailwind, Supabase (auth, Postgres, storage), Vercel.
Transcription: Gemini API, model gemini-transcribe-1, using GEMINI_API_KEY, with word-level timestamps. Do not use Groq anywhere. Where a later prompt says Groq or Whisper, use this instead. Do not send custom vocabulary with timestamps; use the course glossary when generating notes.
Notes and chat: Gemini API, model set by GEMINI_MODEL (default gemini-3.5-flash-lite).

## Hard rules
- Mobile first (iPhone Safari), installable PWA, also good on desktop.
- API keys are server-side only. Row Level Security on every table and storage bucket.
- Audio goes from the browser straight to Supabase Storage, never through a Vercel function body.
- Never lose a recording: save each segment to IndexedDB until its upload succeeds.
- Safari records audio/mp4. Pick the type with MediaRecorder.isTypeSupported.
- Record 5-minute segments by stopping and restarting MediaRecorder, so every file plays on its own. Do not rely on timeslice chunks.
- On a 429 from an AI service, queue the job and retry after the stated wait.

## Design
Calm and minimal, large tap targets, light and dark mode, one accent colour.

## Working style
Small focused changes. No extra libraries or features unless asked.
When done, run the build, fix errors, then reply in under 10 lines: what changed and what I must do.