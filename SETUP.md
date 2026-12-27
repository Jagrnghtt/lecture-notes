# LectureNotes Setup Steps

## Supabase

1. Go to [supabase.com/dashboard](https://supabase.com/dashboard) and click **New project**. Choose a region near you, set a database password, and wait for provisioning to finish.
2. Open **Project Settings → API** and copy:
   - **Project URL** → `NEXT_PUBLIC_SUPABASE_URL`
   - **anon public** key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`
3. Open **SQL Editor → New query**, paste the full contents of [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql), and click **Run**. This creates:
   - Tables with Row Level Security: `courses`, `templates`, `lectures`, `segments`, `transcripts`, `notes`
   - Private storage bucket `audio` with per-user folder RLS policies
4. Open **Authentication → URL Configuration**:
   - Set **Site URL** to `http://localhost:3000` (switch to your Vercel URL after deploying).
   - Under **Redirect URLs**, add:
     - `http://localhost:3000/auth/callback`
     - `https://<your-app>.vercel.app/auth/callback` (once deployed)
5. Open **Authentication → Providers → Email**:
   - Ensure **Email** is enabled and **Confirm email** is enabled.
   - Set **Email OTP length** to `6` (if adjustable in your project settings).
   - *(Optional for single-student security)* After you sign in once, disable **Allow new users to sign up** under **Authentication → Sign In / Providers** so only your account can log in.
6. Open **Authentication → Email Templates → Magic Link** and replace the body so the same email gives you **both** a magic link and a 6-digit code:
   ```html
   <h2>Sign in to LectureNotes</h2>
   <p><a href="{{ .ConfirmationURL }}">Tap here to sign in</a></p>
   <p>Or enter this 6-digit code in the app:</p>
   <p style="font-size: 24px; font-weight: bold; letter-spacing: 4px;">{{ .Token }}</p>
   ```
   *(If you use PKCE with magic links opened in a different browser/tab on iPhone Safari, entering the 6-digit code always works reliably.)*
7. Copy `.env.example` to `.env.local` and fill in your values:
   ```bash
   cp .env.example .env.local
   ```
   Run locally with `npm run dev`, open `http://localhost:3000`, sign in via email link or 6-digit code, and add a course.

## Vercel

1. Push this repository to GitHub (private repo recommended). Never commit `.env.local`.
2. Go to [vercel.com/new](https://vercel.com/new), import the repository, and keep the default **Next.js** framework settings.
3. Under **Environment Variables**, add:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
   - `GEMINI_API_KEY` *(server-side only — no `NEXT_PUBLIC_` prefix)*
   - `GEMINI_MODEL` = `gemini-3.5-flash-lite`
4. Click **Deploy**.
5. After Vercel gives you the production URL (for example `https://lecture-notes.vercel.app`), return to Supabase **Authentication → URL Configuration** and:
   - Update **Site URL** to your production URL.
   - Keep both `http://localhost:3000/auth/callback` and `https://<your-app>.vercel.app/auth/callback` in **Redirect URLs**.
6. On iPhone Safari, open the Vercel URL, sign in, tap **Share → Add to Home Screen** to install LectureNotes.
