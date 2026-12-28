"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { BrandMark } from "./Icons";

type LoginFormProps = {
  configured: boolean;
  initialError?: string;
};

export function LoginForm({ configured, initialError }: LoginFormProps) {
  const router = useRouter();
  const [step, setStep] = useState<"email" | "code">("email");
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(
    initialError === "link_expired"
      ? "That sign-in link expired or was already used. Request a new code below."
      : null,
  );

  async function handleSendEmail(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const cleanEmail = email.trim().toLowerCase();
    if (!cleanEmail) return;

    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const supabase = createClient();
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email: cleanEmail,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });

      if (otpError) {
        setError(otpError.message);
        return;
      }

      setEmail(cleanEmail);
      setStep("code");
      setMessage(
        "Check your email for a magic link or enter the 6-digit code below.",
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not send sign-in email.",
      );
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyCode(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const token = code.replace(/\D/g, "").slice(0, 6);
    if (token.length !== 6) {
      setError("Enter the 6-digit code from your email.");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const supabase = createClient();
      const { error: verifyError } = await supabase.auth.verifyOtp({
        email,
        token,
        type: "email",
      });

      if (verifyError) {
        setError(verifyError.message);
        return;
      }

      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Invalid code.");
    } finally {
      setLoading(false);
    }
  }

  async function handleResend() {
    setLoading(true);
    setError(null);
    setMessage(null);

    try {
      const supabase = createClient();
      const { error: otpError } = await supabase.auth.signInWithOtp({
        email,
        options: {
          emailRedirectTo: `${window.location.origin}/auth/callback`,
        },
      });
      if (otpError) {
        setError(otpError.message);
      } else {
        setMessage("Sent a fresh link and 6-digit code.");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resend email.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="entry">
      <section className="vista">
        <div className="flex items-center gap-3 text-xl font-semibold tracking-tight"><BrandMark className="size-9"/>LectureNotes</div>
        <h1>Stay present.<br/><em>Keep every word.</em></h1>
      </section>
      <div className="access">
        <div className="w-full max-w-sm">
          <h2 className="text-3xl font-semibold tracking-tight">{step === "email" ? "Welcome back" : "Check your inbox"}</h2>
          <p className="mt-3 mb-8 text-[var(--fg-muted)]">{step === "email" ? "Sign in to your lecture library." : "Open your sign-in link or enter the code below."}</p>
          {!configured && (
            <div className="mb-4 rounded-xl border border-[var(--border)] bg-[var(--surface-subtle)] p-3 text-xs leading-relaxed text-[var(--fg-muted)]">
              Supabase env vars aren&apos;t set yet. Copy{" "}
              <code className="font-mono text-[var(--fg)]">.env.example</code>{" "}
              to <code className="font-mono text-[var(--fg)]">.env.local</code>{" "}
              and follow{" "}
              <code className="font-mono text-[var(--fg)]">SETUP.md</code>.
            </div>
          )}

          {step === "email" ? (
            <form onSubmit={handleSendEmail} className="space-y-4">
              <div>
                <label
                  htmlFor="email"
                  className="mb-1.5 block text-sm font-medium"
                >
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  required
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect="off"
                  inputMode="email"
                  placeholder="you@university.edu"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="min-h-12 w-full rounded-xl border bg-[var(--surface)] px-3.5 text-base outline-none transition-colors focus:border-[var(--accent)]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !configured}
                className="min-h-12 w-full rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {loading ? "Sending..." : "Continue with email  →"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyCode} className="space-y-4">
              <div className="text-sm text-[var(--fg-muted)]">
                Sent to{" "}
                <span className="font-medium text-[var(--fg)]">{email}</span>
              </div>

              <div>
                <label
                  htmlFor="otp"
                  className="mb-1.5 block text-sm font-medium"
                >
                  6-digit code
                </label>
                <input
                  id="otp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  placeholder="123456"
                  value={code}
                  onChange={(e) =>
                    setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                  className="min-h-12 w-full rounded-xl border bg-[var(--surface)] px-3.5 text-center font-mono text-xl tracking-[0.35em] outline-none transition-colors focus:border-[var(--accent)]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || code.length !== 6}
                className="min-h-12 w-full rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {loading ? "Verifying..." : "Verify code"}
              </button>

              <div className="flex items-center justify-between pt-1 text-sm">
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => {
                    setStep("email");
                    setCode("");
                    setError(null);
                    setMessage(null);
                  }}
                  className="min-h-10 text-[var(--fg-muted)] hover:text-[var(--fg)]"
                >
                  Change email
                </button>
                <button
                  type="button"
                  disabled={loading}
                  onClick={handleResend}
                  className="min-h-10 font-medium text-[var(--accent)] hover:underline"
                >
                  Resend
                </button>
              </div>
            </form>
          )}

          {message && (
            <p
              role="status"
              className="mt-4 rounded-xl bg-[var(--accent-soft)] px-3.5 py-2.5 text-sm text-[var(--fg)]"
            >
              {message}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="mt-4 rounded-xl bg-[var(--danger-soft)] px-3.5 py-2.5 text-sm text-[var(--danger)]"
            >
              {error}
            </p>
          )}
          {step === "email" && <>
            <p className="mt-4 text-sm text-center text-[var(--fg-muted)]">We’ll email you a sign-in link and a 6-digit code.</p>
            <div className="my-8 flex items-center gap-4 text-xs text-[var(--fg-muted)]"><hr className="flex-1"/>or<hr className="flex-1"/></div>
            <a href="/sample" className="secondary w-full"><svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7"><path d="M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5Q17 3 12 6v14"/></svg>Explore a sample lecture</a>
          </>}
        </div>
      </div>
    </main>
  );
}
