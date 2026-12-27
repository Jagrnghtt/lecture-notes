"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  listLocalSegments,
  makeLocalSegmentId,
  saveLocalSegment,
  type LocalSegment,
} from "@/lib/recording/db";
import {
  formatBytes,
  pickSupportedAudioFormat,
  type SupportedAudioFormat,
} from "@/lib/recording/mime";
import {
  syncLectureDuration,
  uploadLocalSegment,
} from "@/lib/recording/uploader";
import { formatDuration, type Course } from "@/lib/types";
import { MicIcon } from "./Icons";

const SEGMENT_MS = 5 * 60 * 1000;

type WakeLockSentinelLike = {
  release: () => Promise<void>;
};

type RecordViewProps = {
  userId: string;
  courses: Course[];
  defaultCourseId?: string;
};

type FinishedSummary = {
  lectureId: string;
  title: string;
  uploadedCount: number;
  pendingCount: number;
  totalSeconds: number;
};

export function RecordView({
  userId,
  courses,
  defaultCourseId,
}: RecordViewProps) {
  const router = useRouter();
  const [courseId, setCourseId] = useState(
    defaultCourseId && courses.some((c) => c.id === defaultCourseId)
      ? defaultCourseId
      : (courses[0]?.id ?? ""),
  );
  const [title, setTitle] = useState("");
  const [format, setFormat] = useState<SupportedAudioFormat | null>(null);
  const [checkingFormat, setCheckingFormat] = useState(true);

  const [state, setState] = useState<"idle" | "starting" | "recording" | "stopping">("idle");
  const [activeLectureId, setActiveLectureId] = useState<string | null>(null);
  const [segmentNumber, setSegmentNumber] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [segmentSeconds, setSegmentSeconds] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [pendingSegments, setPendingSegments] = useState<LocalSegment[]>([]);
  const [uploadingPending, setUploadingPending] = useState(false);
  const [finished, setFinished] = useState<FinishedSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const formatRef = useRef<SupportedAudioFormat | null>(null);
  const lectureIdRef = useRef<string | null>(null);
  const segmentIndexRef = useRef(0);
  const segmentStartedAtRef = useRef(0);
  const recordingStartedAtRef = useRef(0);
  const isStoppingRef = useRef(false);
  const rotateTimerRef = useRef<number | null>(null);
  const tickTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  const uploadedForSessionRef = useRef(0);

  const refreshPending = useCallback(async () => {
    try {
      const items = await listLocalSegments();
      setPendingSegments(items.filter((item) => item.userId === userId));
    } catch {
      // IndexedDB unavailable (e.g. restricted private mode)
    }
  }, [userId]);

  const releaseWakeLock = useCallback(async () => {
    const lock = wakeLockRef.current;
    wakeLockRef.current = null;
    if (lock) {
      try {
        await lock.release();
      } catch {
        // Ignore wake lock release errors
      }
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: "screen") => Promise<WakeLockSentinelLike> };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // Wake lock is optional; ignore if denied or unsupported
    }
  }, []);

  const clearTimers = useCallback(() => {
    if (rotateTimerRef.current !== null) {
      window.clearTimeout(rotateTimerRef.current);
      rotateTimerRef.current = null;
    }
    if (tickTimerRef.current !== null) {
      window.clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
  }, []);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const enqueueUpload = useCallback(
    (local: LocalSegment) => {
      const task = uploadChainRef.current.then(async () => {
        const supabase = createClient();
        const result = await uploadLocalSegment(supabase, local);
        if (result.ok) {
          uploadedForSessionRef.current += 1;
          setUploadedCount(uploadedForSessionRef.current);
          await syncLectureDuration(supabase, local.lectureId);
        } else {
          setError(
            `Segment ${local.segmentIndex + 1} saved on this device (${result.error}). You can retry below.`,
          );
        }
        await refreshPending();
      });
      uploadChainRef.current = task.catch(() => {});
      return task;
    },
    [refreshPending],
  );

  const retryPendingUploads = useCallback(async () => {
    if (uploadingPending) return;
    setUploadingPending(true);
    setError(null);

    try {
      const items = (await listLocalSegments()).filter(
        (item) => item.userId === userId,
      );
      if (items.length === 0) {
        setPendingSegments([]);
        return;
      }

      const supabase = createClient();
      const touchedLectures = new Set<string>();
      let firstError: string | null = null;

      for (const item of items) {
        const result = await uploadLocalSegment(supabase, item);
        if (result.ok) {
          touchedLectures.add(item.lectureId);
        } else if (!firstError) {
          firstError = result.error;
        }
      }

      for (const lid of touchedLectures) {
        await syncLectureDuration(supabase, lid);
        const remainingForLecture = (await listLocalSegments()).filter(
          (s) => s.lectureId === lid,
        );
        if (remainingForLecture.length === 0) {
          await supabase
            .from("lectures")
            .update({ status: "draft" })
            .eq("id", lid)
            .eq("status", "uploading");
        }
      }

      if (firstError) {
        setError(`Some uploads stayed on this device: ${firstError}`);
      }
      await refreshPending();
      router.refresh();
    } finally {
      setUploadingPending(false);
    }
  }, [refreshPending, router, uploadingPending, userId]);

  const startSegmentRecorder = useCallback(
    (stream: MediaStream, fmt: SupportedAudioFormat, lectureId: string) => {
      const currentIndex = segmentIndexRef.current;
      const chunks: Blob[] = [];
      let recorder: MediaRecorder;

      try {
        recorder = new MediaRecorder(stream, {
          mimeType: fmt.recorderMimeType,
        });
      } catch {
        recorder = new MediaRecorder(stream);
      }

      recorderRef.current = recorder;
      segmentStartedAtRef.current = Date.now();
      setSegmentNumber(currentIndex + 1);
      setSegmentSeconds(0);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        setError("Recording error interrupted the current segment.");
      };

      recorder.onstop = () => {
        const finishedIndex = currentIndex;
        const durationMs = Math.max(0, Date.now() - segmentStartedAtRef.current);
        const blob = new Blob(chunks, { type: fmt.baseMimeType });
        const shouldContinue = !isStoppingRef.current;

        // Rotate immediately so every segment is a standalone playable file.
        if (shouldContinue && stream.active) {
          segmentIndexRef.current = finishedIndex + 1;
          startSegmentRecorder(stream, fmt, lectureId);
        }

        let persistAndUpload: Promise<void> = Promise.resolve();
        if (blob.size > 0) {
          const local: LocalSegment = {
            id: makeLocalSegmentId(lectureId, finishedIndex),
            lectureId,
            userId,
            segmentIndex: finishedIndex,
            mimeType: fmt.baseMimeType,
            extension: fmt.extension,
            durationMs,
            sizeBytes: blob.size,
            blob,
            createdAt: Date.now(),
            attempts: 0,
            lastError: null,
          };

          persistAndUpload = (async () => {
            try {
              await saveLocalSegment(local);
              await refreshPending();
              await enqueueUpload(local);
            } catch (err) {
              setError(
                err instanceof Error
                  ? `Could not save segment locally: ${err.message}`
                  : "Could not save segment locally.",
              );
            }
          })();
        }

        if (!shouldContinue) {
          void (async () => {
            await persistAndUpload;
            await uploadChainRef.current;

            const allPending = await listLocalSegments().catch(() => []);
            const pendingForLecture = allPending.filter(
              (item) => item.lectureId === lectureId,
            );
            const totalSeconds = Math.max(
              1,
              Math.round((Date.now() - recordingStartedAtRef.current) / 1000),
            );

            try {
              const supabase = createClient();
              await supabase
                .from("lectures")
                .update({
                  status: pendingForLecture.length > 0 ? "uploading" : "draft",
                })
                .eq("id", lectureId);
            } catch {
              // Keep local queue safe if offline
            }

            await refreshPending();
            setFinished({
              lectureId,
              title: title.trim() || defaultLectureTitle(),
              uploadedCount: uploadedForSessionRef.current,
              pendingCount: pendingForLecture.length,
              totalSeconds,
            });
            setActiveLectureId(null);
            lectureIdRef.current = null;
            setState("idle");
            router.refresh();
          })();
        }
      };

      // No timeslice argument: stop & restart every 5 minutes for standalone files.
      recorder.start();

      if (rotateTimerRef.current !== null) {
        window.clearTimeout(rotateTimerRef.current);
      }
      rotateTimerRef.current = window.setTimeout(() => {
        if (!isStoppingRef.current && recorder.state === "recording") {
          recorder.stop();
        }
      }, SEGMENT_MS);
    },
    [enqueueUpload, refreshPending, router, title, userId],
  );

  useEffect(() => {
    const detected = pickSupportedAudioFormat();
    formatRef.current = detected;
    setFormat(detected);
    setCheckingFormat(false);
    void refreshPending();
  }, [refreshPending]);

  useEffect(() => {
    function handleOnline() {
      if (state === "idle") {
        void retryPendingUploads();
      }
    }
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [retryPendingUploads, state]);

  useEffect(() => {
    function handleVisibility() {
      if (document.visibilityState === "visible" && state === "recording") {
        void requestWakeLock();
      }
    }
    document.addEventListener("visibilitychange", handleVisibility);
    return () =>
      document.removeEventListener("visibilitychange", handleVisibility);
  }, [requestWakeLock, state]);

  useEffect(() => {
    if (state !== "recording" && state !== "stopping") return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => window.removeEventListener("beforeunload", handleBeforeUnload);
  }, [state]);

  useEffect(() => {
    return () => {
      clearTimers();
      isStoppingRef.current = true;
      if (recorderRef.current && recorderRef.current.state === "recording") {
        try {
          recorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      stopStream();
      void releaseWakeLock();
    };
  }, [clearTimers, releaseWakeLock, stopStream]);

  async function handleStart() {
    const fmt = formatRef.current;
    if (!fmt) {
      setError("Audio recording is not supported in this browser.");
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Microphone access is not available in this browser.");
      return;
    }

    setState("starting");
    setError(null);
    setFinished(null);
    setUploadedCount(0);
    uploadedForSessionRef.current = 0;
    uploadChainRef.current = Promise.resolve();
    isStoppingRef.current = false;
    segmentIndexRef.current = 0;

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setState("idle");
      setError(
        err instanceof Error
          ? `Microphone permission denied: ${err.message}`
          : "Could not access microphone.",
      );
      return;
    }

    const lectureTitle = title.trim() || defaultLectureTitle();
    let lectureId: string;

    try {
      const supabase = createClient();
      const { data, error: insertError } = await supabase
        .from("lectures")
        .insert({
          course_id: courseId || null,
          title: lectureTitle,
          status: "recording",
        })
        .select("id")
        .single();

      if (insertError || !data) {
        stream.getTracks().forEach((t) => t.stop());
        setState("idle");
        setError(insertError?.message ?? "Could not create lecture.");
        return;
      }

      lectureId = data.id;
    } catch (err) {
      stream.getTracks().forEach((t) => t.stop());
      setState("idle");
      setError(
        err instanceof Error ? err.message : "Could not create lecture.",
      );
      return;
    }

    streamRef.current = stream;
    lectureIdRef.current = lectureId;
    setActiveLectureId(lectureId);
    recordingStartedAtRef.current = Date.now();
    setElapsedSeconds(0);
    setSegmentSeconds(0);
    setState("recording");

    void requestWakeLock();
    startSegmentRecorder(stream, fmt, lectureId);

    tickTimerRef.current = window.setInterval(() => {
      const now = Date.now();
      setElapsedSeconds(Math.floor((now - recordingStartedAtRef.current) / 1000));
      setSegmentSeconds(Math.floor((now - segmentStartedAtRef.current) / 1000));
    }, 500);
  }

  function handleStop() {
    if (state !== "recording") return;
    isStoppingRef.current = true;
    setState("stopping");
    clearTimers();
    void releaseWakeLock();

    const recorder = recorderRef.current;
    if (recorder && recorder.state === "recording") {
      recorder.stop();
    }
    stopStream();
  }

  const isBusy = state !== "idle";

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-semibold tracking-tight">Record</h1>
        <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
          Saves each 5-minute segment on this device until direct upload to
          private storage succeeds.
        </p>
      </header>

      {pendingSegments.length > 0 && state === "idle" && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-[var(--accent-soft)] p-4">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {pendingSegments.length}{" "}
              {pendingSegments.length === 1 ? "segment" : "segments"} saved on
              this device
            </p>
            <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
              Waiting to finish uploading (
              {formatBytes(
                pendingSegments.reduce((sum, s) => sum + s.sizeBytes, 0),
              )}
              ).
            </p>
          </div>
          <button
            type="button"
            disabled={uploadingPending}
            onClick={retryPendingUploads}
            className="min-h-11 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
          >
            {uploadingPending ? "Uploading..." : "Retry uploads"}
          </button>
        </section>
      )}

      {finished && state === "idle" && (
        <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border bg-[var(--surface)] p-4">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">
              Saved &ldquo;{finished.title}&rdquo;
            </p>
            <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
              {formatDuration(finished.totalSeconds)} · {finished.uploadedCount}{" "}
              uploaded
              {finished.pendingCount > 0
                ? ` · ${finished.pendingCount} queued on device`
                : ""}
            </p>
          </div>
          <Link
            href={`/lectures/${finished.lectureId}`}
            className="inline-flex min-h-11 shrink-0 items-center rounded-xl border bg-[var(--bg)] px-4 text-sm font-medium transition-colors hover:bg-[var(--surface-subtle)]"
          >
            Open lecture
          </Link>
        </section>
      )}

      <div className="space-y-5 rounded-2xl border bg-[var(--surface)] p-5 sm:p-6">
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
                or record as unassigned.
              </div>
            ) : (
              <select
                id="record-course"
                value={courseId}
                disabled={isBusy}
                onChange={(e) => setCourseId(e.target.value)}
                className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)] disabled:opacity-60"
              >
                <option value="">Unassigned</option>
                {courses.map((course) => (
                  <option key={course.id} value={course.id}>
                    {course.code
                      ? `${course.code} — ${course.name}`
                      : course.name}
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
              disabled={isBusy}
              placeholder="Week 3 — Reaction Mechanisms"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="min-h-12 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)] disabled:opacity-60"
            />
          </div>
        </div>

        <div className="flex flex-col items-center gap-5 rounded-2xl bg-[var(--surface-subtle)] px-4 py-8 text-center">
          {state === "recording" || state === "stopping" ? (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
                  <span>
                    {state === "stopping" ? "Saving final segment" : "Recording"}
                  </span>
                </div>
                <p className="font-mono text-4xl font-semibold tabular-nums tracking-tight">
                  {formatDuration(elapsedSeconds)}
                </p>
                <p className="text-xs text-[var(--fg-muted)]">
                  Segment {segmentNumber} ({formatDuration(segmentSeconds)} / 5:00)
                  {uploadedCount > 0 ? ` · ${uploadedCount} uploaded` : ""}
                </p>
              </div>

              <button
                type="button"
                disabled={state === "stopping"}
                onClick={handleStop}
                aria-label="Stop and save recording"
                className="flex h-24 w-24 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition-transform hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-60"
              >
                <span className="h-7 w-7 rounded-md bg-current" />
              </button>

              <p className="text-xs text-[var(--fg-muted)]">
                Keep this screen open while recording.
              </p>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={checkingFormat || !format || state === "starting"}
                onClick={handleStart}
                aria-label="Start recording"
                className="flex h-24 w-24 items-center justify-center rounded-full bg-[var(--accent)] text-[var(--accent-fg)] shadow-sm transition-transform hover:bg-[var(--accent-hover)] active:scale-95 disabled:opacity-50"
              >
                <MicIcon className="h-9 w-9" />
              </button>

              <div className="space-y-1">
                <p className="text-sm font-medium">
                  {state === "starting"
                    ? "Requesting microphone..."
                    : "Tap to start recording"}
                </p>
                <p className="text-xs text-[var(--fg-muted)]">
                  Format:{" "}
                  <code className="rounded bg-[var(--surface)] px-1.5 py-0.5 font-mono text-[var(--fg)]">
                    {checkingFormat
                      ? "checking..."
                      : (format?.baseMimeType ?? "unsupported browser")}
                  </code>
                </p>
              </div>
            </>
          )}
        </div>

        {activeLectureId && state === "recording" && (
          <p className="text-center text-xs text-[var(--fg-muted)]">
            Every 5 minutes the recorder stops and restarts so each file plays
            on its own.
          </p>
        )}

        {error && (
          <p
            role="alert"
            className="rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
          >
            {error}
          </p>
        )}
      </div>
    </div>
  );
}

function defaultLectureTitle(): string {
  return `Lecture ${new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date())}`;
}
