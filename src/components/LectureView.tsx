"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  listLocalSegmentsForLecture,
  type LocalSegment,
} from "@/lib/recording/db";
import { formatBytes } from "@/lib/recording/mime";
import {
  AUDIO_BUCKET,
  syncLectureDuration,
  uploadLocalSegment,
} from "@/lib/recording/uploader";
import {
  formatDate,
  formatDuration,
  statusLabel,
  type Course,
  type Lecture,
  type Note,
  type Segment,
  type Transcript,
} from "@/lib/types";
import { ChevronLeftIcon, TrashIcon } from "./Icons";

type Tab = "notes" | "transcript" | "segments";

type LectureViewProps = {
  lecture: Lecture;
  courses: Course[];
  segments: Segment[];
  transcripts: Transcript[];
  notes: Note[];
};

export function LectureView({
  lecture: initialLecture,
  courses,
  segments: initialSegments,
  transcripts,
  notes,
}: LectureViewProps) {
  const router = useRouter();
  const [lecture, setLecture] = useState(initialLecture);
  const [segments, setSegments] = useState(initialSegments);
  const [localSegments, setLocalSegments] = useState<LocalSegment[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const [retryingUploads, setRetryingUploads] = useState(false);

  const [tab, setTab] = useState<Tab>(
    notes.length === 0 && initialSegments.length > 0 ? "segments" : "notes",
  );
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(initialLecture.title);
  const [courseId, setCourseId] = useState(initialLecture.course_id ?? "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeCourse = courses.find((c) => c.id === lecture.course_id) ?? null;

  const refreshLocal = useCallback(async () => {
    try {
      const items = await listLocalSegmentsForLecture(lecture.id);
      setLocalSegments(items);
    } catch {
      // Ignore if IndexedDB is unavailable
    }
  }, [lecture.id]);

  useEffect(() => {
    void refreshLocal();
  }, [refreshLocal]);

  async function handlePlaySegment(seg: Segment) {
    if (signedUrls[seg.id]) return;
    setLoadingAudioId(seg.id);
    setError(null);

    try {
      const supabase = createClient();
      const { data, error: signError } = await supabase.storage
        .from(AUDIO_BUCKET)
        .createSignedUrl(seg.storage_path, 3600);

      if (signError || !data?.signedUrl) {
        setError(signError?.message ?? "Could not load audio URL.");
        return;
      }

      setSignedUrls((prev) => ({ ...prev, [seg.id]: data.signedUrl }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load audio.");
    } finally {
      setLoadingAudioId(null);
    }
  }

  async function handleRetryLocal() {
    if (retryingUploads || localSegments.length === 0) return;
    setRetryingUploads(true);
    setError(null);

    try {
      const supabase = createClient();
      const uploaded: Segment[] = [];
      let firstError: string | null = null;

      for (const local of localSegments) {
        const result = await uploadLocalSegment(supabase, local);
        if (result.ok) {
          uploaded.push(result.segment);
        } else if (!firstError) {
          firstError = result.error;
        }
      }

      if (uploaded.length > 0) {
        await syncLectureDuration(supabase, lecture.id);
        setSegments((prev) => {
          const map = new Map(prev.map((s) => [s.segment_index, s]));
          for (const seg of uploaded) {
            map.set(seg.segment_index, seg);
          }
          return Array.from(map.values()).sort(
            (a, b) => a.segment_index - b.segment_index,
          );
        });
      }

      const remaining = await listLocalSegmentsForLecture(lecture.id).catch(
        () => [],
      );
      setLocalSegments(remaining);

      if (remaining.length === 0 && lecture.status === "uploading") {
        const { data } = await supabase
          .from("lectures")
          .update({ status: "draft" })
          .eq("id", lecture.id)
          .select("*")
          .single();
        if (data) setLecture(data as Lecture);
      }

      if (firstError) {
        setError(`Could not finish upload: ${firstError}`);
      }
      router.refresh();
    } finally {
      setRetryingUploads(false);
    }
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmed = title.trim();
    if (!trimmed) return;

    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();
      const { data, error: updateError } = await supabase
        .from("lectures")
        .update({
          title: trimmed,
          course_id: courseId || null,
        })
        .eq("id", lecture.id)
        .select("*")
        .single();

      if (updateError) {
        setError(updateError.message);
        return;
      }

      setLecture(data as Lecture);
      setEditing(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update lecture.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    const ok = window.confirm(`Delete "${lecture.title}" permanently?`);
    if (!ok) return;

    setDeleting(true);
    setError(null);

    try {
      const supabase = createClient();
      if (segments.length > 0) {
        await supabase.storage
          .from(AUDIO_BUCKET)
          .remove(segments.map((s) => s.storage_path));
      }

      const { error: deleteError } = await supabase
        .from("lectures")
        .delete()
        .eq("id", lecture.id);

      if (deleteError) {
        setError(deleteError.message);
        setDeleting(false);
        return;
      }

      router.replace("/");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete lecture.");
      setDeleting(false);
    }
  }

  const audioCount = segments.length + localSegments.length;

  return (
    <div className="space-y-6">
      <Link
        href="/"
        className="inline-flex min-h-10 items-center gap-1 text-sm text-[var(--fg-muted)] transition-colors hover:text-[var(--fg)]"
      >
        <ChevronLeftIcon className="h-4 w-4" />
        <span>Library</span>
      </Link>

      <header className="space-y-4 rounded-2xl border bg-[var(--surface)] p-5">
        {editing ? (
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label
                htmlFor="lecture-title"
                className="mb-1.5 block text-sm font-medium"
              >
                Title
              </label>
              <input
                id="lecture-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label
                htmlFor="lecture-course"
                className="mb-1.5 block text-sm font-medium"
              >
                Course
              </label>
              <select
                id="lecture-course"
                value={courseId}
                onChange={(e) => setCourseId(e.target.value)}
                className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
              >
                <option value="">Unassigned</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code ? `${course.code} — ${course.name}` : course.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setEditing(false);
                  setTitle(lecture.title);
                  setCourseId(lecture.course_id ?? "");
                }}
                className="min-h-10 rounded-xl px-4 text-sm font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)]"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="min-h-10 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {saving ? "Saving..." : "Save"}
              </button>
            </div>
          </form>
        ) : (
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-medium uppercase tracking-wide text-[var(--accent)]">
                {activeCourse
                  ? activeCourse.code
                    ? `${activeCourse.code} · ${activeCourse.name}`
                    : activeCourse.name
                  : "Unassigned"}
              </p>
              <h1 className="mt-1 break-words text-2xl font-semibold tracking-tight">
                {lecture.title}
              </h1>
              <p className="mt-1 text-sm text-[var(--fg-muted)]">
                {formatDate(lecture.recorded_at)}
                {lecture.duration_seconds > 0
                  ? ` · ${formatDuration(lecture.duration_seconds)}`
                  : ""}
                {` · ${statusLabel(lecture.status)}`}
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => setEditing(true)}
                className="min-h-10 rounded-lg px-3 text-sm font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
              >
                Edit
              </button>
              <button
                type="button"
                aria-label="Delete lecture"
                disabled={deleting}
                onClick={handleDelete}
                className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--fg-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
              >
                <TrashIcon className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </header>

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
        >
          {error}
        </p>
      )}

      {/* Tabs */}
      <div
        role="tablist"
        aria-label="Lecture content"
        className="grid grid-cols-3 rounded-xl border bg-[var(--surface-subtle)] p-1"
      >
        {(
          [
            { id: "notes", label: `Notes (${notes.length})` },
            { id: "transcript", label: `Transcript (${transcripts.length})` },
            { id: "segments", label: `Audio (${audioCount})` },
          ] as const
        ).map((item) => {
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setTab(item.id)}
              className={`min-h-10 rounded-lg px-2 text-sm font-medium transition-colors ${
                active
                  ? "bg-[var(--surface)] text-[var(--fg)] shadow-sm"
                  : "text-[var(--fg-muted)] hover:text-[var(--fg)]"
              }`}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      {/* Tab content */}
      <section className="rounded-2xl border bg-[var(--surface)] p-5">
        {tab === "notes" && (
          <>
            {notes.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--fg-muted)]">
                No notes generated yet. Once recorded and transcribed, notes
                generated with your course glossary will appear here.
              </p>
            ) : (
              <div className="space-y-6">
                {notes.map((note) => (
                  <article key={note.id} className="space-y-2">
                    <h2 className="text-base font-semibold">{note.title}</h2>
                    <div className="whitespace-pre-wrap text-sm leading-relaxed text-[var(--fg)]">
                      {note.content_md}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}

        {tab === "transcript" && (
          <>
            {transcripts.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--fg-muted)]">
                No transcript yet. Transcriptions use{" "}
                <code className="font-mono text-[var(--fg)]">
                  gemini-transcribe-1
                </code>{" "}
                with word-level timestamps.
              </p>
            ) : (
              <div className="space-y-4">
                {transcripts.map((item) => (
                  <p
                    key={item.id}
                    className="whitespace-pre-wrap text-sm leading-relaxed"
                  >
                    {item.text}
                  </p>
                ))}
              </div>
            )}
          </>
        )}

        {tab === "segments" && (
          <div className="space-y-4">
            {localSegments.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[var(--accent-soft)] p-3.5">
                <div>
                  <p className="text-sm font-medium">
                    {localSegments.length}{" "}
                    {localSegments.length === 1 ? "segment" : "segments"} queued
                    on this device
                  </p>
                  <p className="text-xs text-[var(--fg-muted)]">
                    Saved safely in IndexedDB until upload succeeds.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={retryingUploads}
                  onClick={handleRetryLocal}
                  className="min-h-10 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {retryingUploads ? "Uploading..." : "Retry upload"}
                </button>
              </div>
            )}

            {segments.length === 0 && localSegments.length === 0 ? (
              <p className="py-6 text-center text-sm text-[var(--fg-muted)]">
                No audio segments uploaded yet. Each 5-minute segment will be
                stored privately in Supabase Storage.
              </p>
            ) : segments.length > 0 ? (
              <ul className="divide-y">
                {segments.map((seg) => {
                  const audioUrl = signedUrls[seg.id];
                  const loading = loadingAudioId === seg.id;
                  return (
                    <li key={seg.id} className="space-y-2.5 py-3.5">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="text-sm font-medium">
                            Segment {seg.segment_index + 1}
                          </p>
                          <p className="truncate text-xs text-[var(--fg-muted)]">
                            {formatDuration(Math.round(seg.duration_ms / 1000))}{" "}
                            · {formatBytes(seg.size_bytes)} · {seg.mime_type} ·{" "}
                            {seg.status}
                          </p>
                        </div>

                        {!audioUrl && (
                          <button
                            type="button"
                            disabled={loading}
                            onClick={() => handlePlaySegment(seg)}
                            className="min-h-10 shrink-0 rounded-xl border bg-[var(--bg)] px-3.5 text-sm font-medium transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                          >
                            {loading ? "Loading..." : "Play"}
                          </button>
                        )}
                      </div>

                      {audioUrl && (
                        <audio
                          controls
                          preload="metadata"
                          src={audioUrl}
                          className="w-full"
                        />
                      )}
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>
        )}
      </section>
    </div>
  );
}
