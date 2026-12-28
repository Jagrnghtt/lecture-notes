"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  downloadLocalSegment,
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
  type Job,
  type Lecture,
  type LectureStatus,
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
  jobs: Job[];
};

type JobRunResponse = {
  status: "done" | "waiting" | "idle" | "busy" | "rate_limited" | "requeued" | "error";
  runAfter?: string;
  retryAfterSeconds?: number;
  error?: string;
  lectureStatus?: LectureStatus;
  jobs?: Job[];
  segments?: Segment[];
  transcripts?: Transcript[];
};

export function LectureView({
  lecture: initialLecture,
  courses,
  segments: initialSegments,
  transcripts: initialTranscripts,
  notes,
  jobs: initialJobs,
}: LectureViewProps) {
  const router = useRouter();
  const [lecture, setLecture] = useState(initialLecture);
  const [segments, setSegments] = useState(initialSegments);
  const [transcripts, setTranscripts] = useState(initialTranscripts);
  const [jobs, setJobs] = useState(initialJobs);
  const [localSegments, setLocalSegments] = useState<LocalSegment[]>([]);
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [loadingAudioId, setLoadingAudioId] = useState<string | null>(null);
  const [retryingUploads, setRetryingUploads] = useState(false);
  const [checkingLocal, setCheckingLocal] = useState(false);
  const [localCheckNotice, setLocalCheckNotice] = useState<string | null>(null);
  const [enqueueingTranscribe, setEnqueueingTranscribe] = useState(false);
  const [runningJob, setRunningJob] = useState(false);
  const [retryAtMs, setRetryAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const mountedRef = useRef(true);
  const runningJobRef = useRef(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [tab, setTab] = useState<Tab>(
    notes.length === 0 && initialTranscripts.length > 0
      ? "transcript"
      : notes.length === 0 &&
          (initialSegments.length > 0 || initialLecture.status === "recording")
        ? "segments"
        : "notes",
  );
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(initialLecture.title);
  const [courseId, setCourseId] = useState(initialLecture.course_id ?? "");
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const activeCourse = courses.find((c) => c.id === lecture.course_id) ?? null;

  const refreshLocal = useCallback(
    async (showNotice = false) => {
      if (showNotice) {
        setCheckingLocal(true);
        setLocalCheckNotice(null);
      }
      try {
        const items = await listLocalSegmentsForLecture(lecture.id);
        setLocalSegments(items);
        if (showNotice) {
          setLocalCheckNotice(
            items.length > 0
              ? `Found ${items.length} saved ${items.length === 1 ? "segment" : "segments"} on this device.`
              : "No saved audio found for this lecture in this browser's local storage.",
          );
        }
      } catch (err) {
        if (showNotice) {
          setLocalCheckNotice(
            err instanceof Error
              ? `Could not check local storage: ${err.message}`
              : "Could not check local storage.",
          );
        }
      } finally {
        if (showNotice) {
          setCheckingLocal(false);
        }
      }
    },
    [lecture.id],
  );

  useEffect(() => {
    void refreshLocal();
  }, [refreshLocal]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
    };
  }, []);

  const scheduleNextJob = useCallback(
    (delayMs: number, runFn: () => void) => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
      }
      timerRef.current = setTimeout(() => {
        if (mountedRef.current) {
          runFn();
        }
      }, Math.max(100, delayMs));
    },
    [],
  );

  const runNextJob = useCallback(async () => {
    if (runningJobRef.current || !mountedRef.current) return;
    runningJobRef.current = true;
    setRunningJob(true);

    try {
      const response = await fetch("/api/jobs/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ lectureId: lecture.id }),
      });

      const data = (await response.json()) as JobRunResponse;
      if (!mountedRef.current) return;

      if (!response.ok) {
        setError(data.error ?? "Could not process transcription job.");
        setRetryAtMs(null);
        return;
      }

      if (data.jobs) setJobs(data.jobs);
      if (data.segments) setSegments(data.segments);
      if (data.transcripts) setTranscripts(data.transcripts);
      if (data.lectureStatus) {
        setLecture((prev) => ({ ...prev, status: data.lectureStatus! }));
      }

      const activeRemaining = (data.jobs ?? []).filter(
        (j) =>
          j.kind === "transcribe" &&
          (j.status === "queued" || j.status === "running"),
      );

      if (data.status === "done") {
        setRetryAtMs(null);
        setError(null);
        router.refresh();
        if (activeRemaining.length > 0) {
          scheduleNextJob(150, () => {
            void runNextJob();
          });
        }
      } else if (
        data.status === "rate_limited" ||
        data.status === "requeued" ||
        data.status === "waiting"
      ) {
        const targetMs = data.runAfter ? Date.parse(data.runAfter) : Date.now() + 60_000;
        const safeTarget = Number.isFinite(targetMs) ? targetMs : Date.now() + 60_000;
        setRetryAtMs(safeTarget);
        setNowMs(Date.now());
        if (data.status === "requeued" && data.error) {
          setError(data.error);
        } else {
          setError(null);
        }
        scheduleNextJob(Math.max(1000, safeTarget - Date.now()), () => {
          void runNextJob();
        });
      } else if (data.status === "busy") {
        scheduleNextJob(2000, () => {
          void runNextJob();
        });
      } else if (data.status === "error") {
        setRetryAtMs(null);
        setError(data.error ?? "Transcription failed.");
        router.refresh();
        if (activeRemaining.length > 0) {
          scheduleNextJob(300, () => {
            void runNextJob();
          });
        }
      } else {
        setRetryAtMs(null);
        router.refresh();
      }
    } catch (err) {
      if (mountedRef.current) {
        setError(
          err instanceof Error
            ? err.message
            : "Network error while transcribing.",
        );
      }
    } finally {
      runningJobRef.current = false;
      if (mountedRef.current) {
        setRunningJob(false);
      }
    }
  }, [lecture.id, router, scheduleNextJob]);

  // Resume any pending transcription jobs (including after a 429 retry wait).
  useEffect(() => {
    const active = jobs.filter(
      (j) =>
        j.kind === "transcribe" &&
        (j.status === "queued" || j.status === "running"),
    );
    if (active.length === 0 || runningJobRef.current) return;

    const earliest = active
      .map((j) => Date.parse(j.run_after))
      .filter((t) => Number.isFinite(t))
      .sort((a, b) => a - b)[0];

    const waitMs = earliest ? Math.max(0, earliest - Date.now()) : 0;
    if (waitMs > 1500) {
      setRetryAtMs(earliest);
      setNowMs(Date.now());
      scheduleNextJob(waitMs, () => {
        void runNextJob();
      });
    } else if (!retryAtMs) {
      scheduleNextJob(200, () => {
        void runNextJob();
      });
    }
    // Only auto-kick on mount for pre-existing queued/running jobs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update countdown timer every second when waiting on a 429 retry.
  useEffect(() => {
    if (!retryAtMs) return;
    const interval = setInterval(() => {
      const now = Date.now();
      setNowMs(now);
      if (now >= retryAtMs) {
        clearInterval(interval);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [retryAtMs]);

  async function handleTranscribe() {
    if (enqueueingTranscribe || runningJob) return;
    setEnqueueingTranscribe(true);
    setError(null);

    try {
      const response = await fetch(`/api/lectures/${lecture.id}/transcribe`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const data = (await response.json()) as {
        queued?: number;
        jobs?: Job[];
        error?: string;
      };

      if (!response.ok) {
        setError(data.error ?? "Could not start transcription.");
        return;
      }

      if (data.jobs) setJobs(data.jobs);
      if ((data.queued ?? 0) > 0 || (data.jobs ?? []).some((j) => j.status === "queued" || j.status === "running")) {
        setLecture((prev) => ({ ...prev, status: "transcribing" }));
        setTab("transcript");
        void runNextJob();
      }
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not start transcription.",
      );
    } finally {
      setEnqueueingTranscribe(false);
    }
  }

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

      if (remaining.length === 0 && (lecture.status === "uploading" || lecture.status === "recording")) {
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

  const activeTranscribeJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          j.kind === "transcribe" &&
          (j.status === "queued" || j.status === "running"),
      ),
    [jobs],
  );

  const failedSegmentIds = useMemo(
    () =>
      new Set(
        segments.filter((s) => s.status === "failed").map((s) => s.id),
      ),
    [segments],
  );

  const untranscribedSegments = useMemo(
    () =>
      segments.filter(
        (s) => s.status === "uploaded" || s.status === "failed",
      ),
    [segments],
  );

  const segmentById = useMemo(
    () => new Map(segments.map((s) => [s.id, s])),
    [segments],
  );

  const orderedTranscripts = useMemo(() => {
    return [...transcripts].sort((a, b) => {
      const segA = a.segment_id ? segmentById.get(a.segment_id) : undefined;
      const segB = b.segment_id ? segmentById.get(b.segment_id) : undefined;
      return (segA?.segment_index ?? 999999) - (segB?.segment_index ?? 999999);
    });
  }, [transcripts, segmentById]);

  const activeRetryJob = useMemo(
    () =>
      activeTranscribeJobs.find(
        (j) => j.status === "queued" && j.last_error?.includes("429"),
      ) ?? null,
    [activeTranscribeJobs],
  );

  const retrySecondsLeft = retryAtMs
    ? Math.max(0, Math.ceil((retryAtMs - nowMs) / 1000))
    : 0;

  const canTranscribe =
    untranscribedSegments.length > 0 &&
    activeTranscribeJobs.length === 0 &&
    !runningJob;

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

        {!editing && (canTranscribe || activeTranscribeJobs.length > 0 || runningJob) && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-[var(--accent-soft)] p-3.5">
            <div className="min-w-0">
              {retrySecondsLeft > 0 ? (
                <>
                  <p className="text-sm font-medium">
                    {activeRetryJob
                      ? `Rate limited — retrying in ${retrySecondsLeft}s`
                      : `Retrying in ${retrySecondsLeft}s`}
                  </p>
                  <p className="text-xs text-[var(--fg-muted)]">
                    {activeTranscribeJobs.length}{" "}
                    {activeTranscribeJobs.length === 1 ? "segment" : "segments"}{" "}
                    queued with gemini-transcribe-1.
                  </p>
                </>
              ) : activeTranscribeJobs.length > 0 || runningJob ? (
                <>
                  <p className="text-sm font-medium">
                    Transcribing ({activeTranscribeJobs.length || 1}{" "}
                    {(activeTranscribeJobs.length || 1) === 1
                      ? "segment"
                      : "segments"}{" "}
                    left)
                  </p>
                  <p className="text-xs text-[var(--fg-muted)]">
                    Processing one 5-minute segment at a time.
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium">
                    {untranscribedSegments.length}{" "}
                    {untranscribedSegments.length === 1 ? "segment" : "segments"}{" "}
                    ready to transcribe
                  </p>
                  <p className="text-xs text-[var(--fg-muted)]">
                    Uses gemini-transcribe-1 with word-level timestamps.
                  </p>
                </>
              )}
            </div>

            {canTranscribe ? (
              <button
                type="button"
                disabled={enqueueingTranscribe}
                onClick={handleTranscribe}
                className="min-h-10 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
              >
                {enqueueingTranscribe
                  ? "Starting..."
                  : failedSegmentIds.size > 0
                    ? "Retry transcription"
                    : "Transcribe"}
              </button>
            ) : retrySecondsLeft > 0 ? (
              <button
                type="button"
                onClick={() => void runNextJob()}
                className="min-h-10 shrink-0 rounded-xl border bg-[var(--surface)] px-3.5 text-sm font-medium hover:bg-[var(--surface-subtle)]"
              >
                Check now
              </button>
            ) : null}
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
            {orderedTranscripts.length === 0 ? (
              <div className="space-y-3 py-6 text-center">
                <p className="text-sm text-[var(--fg-muted)]">
                  No transcript yet. Transcriptions use{" "}
                  <code className="font-mono text-[var(--fg)]">
                    gemini-transcribe-1
                  </code>{" "}
                  with word-level timestamps.
                </p>
                {canTranscribe && (
                  <button
                    type="button"
                    disabled={enqueueingTranscribe}
                    onClick={handleTranscribe}
                    className="min-h-10 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                  >
                    {enqueueingTranscribe
                      ? "Starting..."
                      : failedSegmentIds.size > 0
                        ? "Retry transcription"
                        : "Transcribe now"}
                  </button>
                )}
              </div>
            ) : (
              <div className="divide-y">
                {orderedTranscripts.map((item) => {
                  const seg = item.segment_id
                    ? segmentById.get(item.segment_id)
                    : undefined;
                  const wordCount = item.words?.length ?? 0;
                  return (
                    <article key={item.id} className="space-y-2 py-4 first:pt-0 last:pb-0">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h2 className="text-xs font-medium uppercase tracking-wide text-[var(--fg-muted)]">
                          {seg
                            ? `Segment ${seg.segment_index + 1}`
                            : "Transcript"}
                          {seg && seg.duration_ms > 0
                            ? ` · ${formatDuration(Math.round(seg.duration_ms / 1000))}`
                            : ""}
                        </h2>
                        <span className="text-xs text-[var(--fg-muted)]">
                          {wordCount > 0 ? `${wordCount} timed words · ` : ""}
                          {item.model}
                        </span>
                      </div>
                      <p className="whitespace-pre-wrap text-sm leading-relaxed">
                        {item.text || "(No speech detected in this segment.)"}
                      </p>
                    </article>
                  );
                })}
              </div>
            )}
          </>
        )}

        {tab === "segments" && (
          <div className="space-y-4">
            {localSegments.length > 0 && (
              <div className="space-y-3 rounded-xl border bg-[var(--accent-soft)] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-sm font-medium">
                      {localSegments.length}{" "}
                      {localSegments.length === 1 ? "segment" : "segments"}{" "}
                      saved on this device
                    </p>
                    <p className="text-xs text-[var(--fg-muted)]">
                      Stored safely in IndexedDB until upload succeeds.
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={retryingUploads}
                      onClick={handleRetryLocal}
                      className="min-h-10 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      {retryingUploads ? "Uploading..." : "Recover & upload"}
                    </button>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {localSegments.map((seg) => (
                    <button
                      key={seg.id}
                      type="button"
                      onClick={() => downloadLocalSegment(seg)}
                      className="min-h-9 rounded-lg border bg-[var(--surface)] px-3 text-xs font-medium hover:bg-[var(--surface-subtle)]"
                    >
                      Download segment {seg.segmentIndex + 1}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {segments.length === 0 && localSegments.length === 0 ? (
              <div className="space-y-3 py-6 text-center">
                <p className="text-sm text-[var(--fg-muted)]">
                  No audio segments uploaded yet. Each 5-minute segment will be
                  stored privately in Supabase Storage.
                </p>
                <button
                  type="button"
                  disabled={checkingLocal}
                  onClick={() => void refreshLocal(true)}
                  className="min-h-10 rounded-xl border bg-[var(--bg)] px-4 text-sm font-medium hover:bg-[var(--surface-subtle)] disabled:opacity-50"
                >
                  {checkingLocal ? "Checking..." : "Check device storage"}
                </button>
                {localCheckNotice && (
                  <p className="text-xs text-[var(--fg-muted)]">
                    {localCheckNotice}
                  </p>
                )}
              </div>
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
