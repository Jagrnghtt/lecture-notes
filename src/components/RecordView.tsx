"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Course } from "@/lib/types";
import { MicIcon } from "./Icons";

const PREFERRED_MIME_TYPES = [
  "audio/mp4",
  "audio/webm;codecs=opus",
  "audio/webm",
  "audio/ogg;codecs=opus",
  "audio/ogg",
];

type RecordViewProps = {
  courses: Course[];
  defaultCourseId?: string;
};

export function RecordView({ courses, defaultCourseId }: RecordViewProps) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(
    defaultCourseId && courses.some((c) => c.id === defaultCourseId)
      ? defaultCourseId
      : (courses[0]?.id ?? ""),
  );
  const [title, setTitle] = useState("");
  const [supportedMime, setSupportedMime] = useState<string | null>(null);
  const [checkingMime, setCheckingMime] = useState(true);
  const [creating, setCreating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (
      typeof window !== "undefined" &&
      typeof window.MediaRecorder !== "undefined" &&
      typeof window.MediaRecorder.isTypeSupported === "function"
    ) {
      const match =
        PREFERRED_MIME_TYPES.find((mime) =>
          window.MediaRecorder.isTypeSupported(mime),
        ) ?? null;
      setSupportedMime(match);
    } else {
      setSupportedMime(null);
    }
    setCheckingMime(false);
  }, []);

  async function handleCreateDraft(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const lectureTitle =
      title.trim() ||
      `Lecture ${new Intl.DateTimeFormat(undefined, {
        month: "short",
        day: "numeric",
      }).format(new Date())}`;

    setCreating(true);
    setError(null);

    try {
      const supabase = createClient();
      const { data, error: insertError } = await supabase
        .from("lectures")
        .insert({
          course_id: courseId || null,
          title: lectureTitle,
          status: "draft",
        })
        .select("id")
        .single();

      if (insertError) {
        setError(insertError.message);
        return;
      }

      router.push(`/lectures/${data.id}`);
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create lecture.",
      );
    } finally {
      setCreating(false);
    }
  }

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Record</h1>
        <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
          5-minute standalone segments saved locally before direct upload to
          private storage.
        </p>
      </header>

      <form
        onSubmit={handleCreateDraft}
        className="space-y-5 rounded-2xl border bg-[var(--surface)] p-5 sm:p-6"
      >
        <div className="space-y-4">
          <div>
            <label
              htmlFor="record-course"
              className="mb-1.5 block text-sm font-medium"
            >
              Course
            </label>
            {courses.length === 0 ? (
              <div className="rounded-xl border border-dashed bg-[var(--bg)] px-4 py-3 text-sm text-[var(--fg-muted)]">
                No courses yet.{" "}
                <Link
                  href="/"
                  className="font-medium text-[var(--accent)] hover:underline"
                >
                  Add one in Library
                </Link>{" "}
                or continue as unassigned.
              </div>
            ) : (
              <select
                id="record-course"
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
              >
                <option value="">Unassigned</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code ? `${course.code} — ${course.name}` : course.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div>
            <label
              htmlFor="record-title"
              className="mb-1.5 block text-sm font-medium"
            >
              Lecture title{" "}
              <span className="font-normal text-[var(--fg-muted)]">
                (optional)
              </span>
            </label>
            <input
              id="record-title"
              type="text"
              placeholder="Week 3 — Reaction Mechanisms"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>
        </div>

        <div className="flex flex-col items-center gap-4 rounded-2xl bg-[var(--surface-subtle)] px-4 py-8 text-center">
          <div className="flex h-20 w-20 items-center justify-center rounded-full bg-[var(--accent)]/12 text-[var(--accent)]">
            <MicIcon className="h-9 w-9" />
          </div>
          <div className="max-w-sm space-y-1">
            <p className="text-sm font-medium">
              Recorder capture &amp; IndexedDB queue coming next
            </p>
            <p className="text-xs leading-relaxed text-[var(--fg-muted)]">
              Audio format detected:{" "}
              <code className="rounded bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[var(--fg)]">
                {checkingMime
                  ? "checking..."
                  : (supportedMime ?? "unsupported browser")}
              </code>
            </p>
          </div>
        </div>

        {error && (
          <p
            role="alert"
            className="rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
          >
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={creating}
          className="min-h-12 w-full rounded-xl bg-[var(--accent)] px-4 text-base font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
        >
          {creating ? "Creating..." : "Create draft lecture"}
        </button>
      </form>
    </div>
  );
}
