import { SignOutButton } from "@/components/SignOutButton";
import { createClient } from "@/lib/supabase/server";

export default async function SettingsPage() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
          Account and app preferences.
        </p>
      </header>

      <section className="space-y-4 rounded-2xl border bg-[var(--surface)] p-5">
        <div>
          <h2 className="text-sm font-medium text-[var(--fg-muted)]">
            Signed in as
          </h2>
          <p className="mt-1 break-all text-base font-medium">
            {user?.email ?? "Unknown"}
          </p>
        </div>

        <div className="border-t pt-4">
          <SignOutButton />
        </div>
      </section>

      <section className="space-y-3 rounded-2xl border bg-[var(--surface)] p-5 text-sm">
        <h2 className="text-base font-semibold">Appearance</h2>
        <p className="text-[var(--fg-muted)]">
          Light and dark mode follow your device setting automatically.
        </p>
      </section>

      <section className="space-y-2 rounded-2xl border bg-[var(--surface)] p-5 text-sm">
        <h2 className="text-base font-semibold">Install on iPhone</h2>
        <p className="leading-relaxed text-[var(--fg-muted)]">
          Open LectureNotes in Safari, tap the Share button, then choose{" "}
          <span className="font-medium text-[var(--fg)]">
            Add to Home Screen
          </span>{" "}
          for full-screen launch.
        </p>
      </section>
    </div>
  );
}
