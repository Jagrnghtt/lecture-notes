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
    <div className="safe-pt safe-pb flex min-h-dvh flex-col items-center justify-center px-5 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-8 flex flex-col items-center text-center">
          <BrandMark className="mb-4 h-12 w-12" />
          <h1 className="text-2xl font-semibold tracking-tight">LectureNotes</h1>
          <p className="mt-1.5 text-sm text-[var(--fg-muted)]">
            Sign in with a magic link or 6-digit email code.
          </p>
        </div>

        <div className="rounded-2xl border bg-[var(--surface)] p-6">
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
                  className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none transition-colors focus:border-[var(--accent)]"
                />
              </div>

              <button
                type="submit"
                disabled={loading || !configured}
                className="min-h-12 w-full rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {loading ? "Sending..." : "Send sign-in link & code"}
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
                  className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-center font-mono text-xl tracking-[0.35em] outline-none transition-colors focus:border-[var(--accent)]"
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
        </div>
      </div>
    </div>
  );
}
