"use client";

import Link from "./AppLink";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  downloadLocalSegment,
  listLocalSegments,
  makeLocalSegmentId,
  saveLocalSegment,
  withTimeout,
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
const ONSTOP_TIMEOUT_MS = 6_000;
const ROTATE_STOP_TIMEOUT_MS = 5_000;
const FINAL_SAVE_UPLOAD_WAIT_MS = 30_000;
const LECTURE_STATUS_TIMEOUT_MS = 12_000;

type WakeLockSentinelLike = {
  release: () => Promise<void>;
};

type RecordViewProps = {
  userId: string;
  courses: Pick<Course, "id" | "name" | "code">[];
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

  const [state, setState] = useState<
    "idle" | "starting" | "recording" | "stopping"
  >("idle");
  const [progress, setProgress] = useState("");
  const [activeLectureId, setActiveLectureId] = useState<string | null>(null);
  const [segmentNumber, setSegmentNumber] = useState(0);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [segmentSeconds, setSegmentSeconds] = useState(0);
  const [uploadedCount, setUploadedCount] = useState(0);
  const [pendingSegments, setPendingSegments] = useState<LocalSegment[]>([]);
  const [otherAccountCount, setOtherAccountCount] = useState(0);
  const [checkingRecovery, setCheckingRecovery] = useState(false);
  const [recoveryNotice, setRecoveryNotice] = useState<string | null>(null);
  const [uploadingPending, setUploadingPending] = useState(false);
  const [unsavedSegment, setUnsavedSegment] = useState<LocalSegment | null>(
    null,
  );
  const [finished, setFinished] = useState<FinishedSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const stateRef = useRef(state);
  const titleRef = useRef(title);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const formatRef = useRef<SupportedAudioFormat | null>(null);
  const lectureIdRef = useRef<string | null>(null);
  const segmentIndexRef = useRef(0);
  const segmentStartedAtRef = useRef(0);
  const recordingStartedAtRef = useRef(0);
  const isStoppingRef = useRef(false);
  const isRotatingRef = useRef(false);
  const finalizedStopRef = useRef(false);
  const rotateTimerRef = useRef<number | null>(null);
  const rotateWatchdogRef = useRef<number | null>(null);
  const stopTimeoutRef = useRef<number | null>(null);
  const tickTimerRef = useRef<number | null>(null);
  const wakeLockRef = useRef<WakeLockSentinelLike | null>(null);
  const uploadChainRef = useRef<Promise<void>>(Promise.resolve());
  const uploadedForSessionRef = useRef(0);
  const uploadedMsRef = useRef(0);

  useEffect(() => {
    stateRef.current = state;
  }, [state]);

  useEffect(() => {
    titleRef.current = title;
  }, [title]);

  const refreshPending = useCallback(
    async (showNotice = false) => {
      if (showNotice) {
        setCheckingRecovery(true);
        setRecoveryNotice(null);
      }
      try {
        const items = await listLocalSegments();
        const mine = items.filter((item) => item.userId === userId);
        const others = items.length - mine.length;
        setPendingSegments(mine);
        setOtherAccountCount(others);
        if (showNotice) {
          if (mine.length > 0) {
            setRecoveryNotice(
              `Found ${mine.length} saved ${mine.length === 1 ? "segment" : "segments"} on this device.`,
            );
          } else if (others > 0) {
            setRecoveryNotice(
              `Found ${others} saved ${others === 1 ? "segment" : "segments"} for another sign-in in this browser.`,
            );
          } else {
            setRecoveryNotice(
              "No saved audio segments found in this browser's local storage.",
            );
          }
        }
      } catch (err) {
        if (showNotice) {
          setRecoveryNotice(
            err instanceof Error
              ? `Could not read local storage: ${err.message}`
              : "Could not read local storage.",
          );
        }
      } finally {
        if (showNotice) {
          setCheckingRecovery(false);
        }
      }
    },
    [userId],
  );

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
        wakeLock?: {
          request: (type: "screen") => Promise<WakeLockSentinelLike>;
        };
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request("screen");
      }
    } catch {
      // Wake lock is optional; ignore if denied or unsupported
    }
  }, []);

  const clearRotateTimers = useCallback(() => {
    if (rotateTimerRef.current !== null) {
      window.clearTimeout(rotateTimerRef.current);
      rotateTimerRef.current = null;
    }
    if (rotateWatchdogRef.current !== null) {
      window.clearTimeout(rotateWatchdogRef.current);
      rotateWatchdogRef.current = null;
    }
  }, []);

  const clearTimers = useCallback(() => {
    clearRotateTimers();
    if (stopTimeoutRef.current !== null) {
      window.clearTimeout(stopTimeoutRef.current);
      stopTimeoutRef.current = null;
    }
    if (tickTimerRef.current !== null) {
      window.clearInterval(tickTimerRef.current);
      tickTimerRef.current = null;
    }
  }, [clearRotateTimers]);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
  }, []);

  const enqueueUpload = useCallback(
    (local: LocalSegment, final = false) => {
      const task = uploadChainRef.current.then(async () => {
        const supabase = createClient();
        const result = await uploadLocalSegment(supabase, local);
        if (result.ok) {
          // A timed-out upload can finish after the next recording has begun.
          if (lectureIdRef.current !== local.lectureId) {
            await syncLectureDuration(supabase, local.lectureId);
            await refreshPending();
            return;
          }
          uploadedForSessionRef.current += 1;
          setUploadedCount(uploadedForSessionRef.current);
          uploadedMsRef.current += local.durationMs;
          // The last upload writes duration together with status below.
          if (!final) await syncLectureDuration(supabase, local.lectureId);
        } else {
          setError(
            `Segment ${local.segmentIndex + 1} saved on this device (${result.error}). Use Retry below.`,
          );
        }
        await refreshPending();
      });
      uploadChainRef.current = task.catch(() => {});
      return task;
    },
    [refreshPending],
  );

  const retrySegmentList = useCallback(
    async (items: LocalSegment[]) => {
      if (uploadingPending || items.length === 0) return;
      setUploadingPending(true);
      setError(null);

      try {
        const supabase = createClient();
        const touchedLectures = new Set<string>();
        let firstError: string | null = null;
        let okCount = 0;

        for (const item of items) {
          // Ensure the segment is persisted locally before deleting anything.
          try {
            await saveLocalSegment(item);
          } catch {
            // If it came from IndexedDB already, proceed with upload anyway.
          }
          const result = await uploadLocalSegment(supabase, item);
          if (result.ok) {
            okCount += 1;
            touchedLectures.add(item.lectureId);
            setUnsavedSegment((prev) => (prev?.id === item.id ? null : prev));
          } else if (!firstError) {
            firstError = result.error;
          }
        }

        const remainingAll = await listLocalSegments().catch(() => []);
        for (const lid of touchedLectures) {
          await syncLectureDuration(supabase, lid);
          const remainingForLecture = remainingAll.filter(
            (s) => s.lectureId === lid,
          );
          if (remainingForLecture.length === 0) {
            try {
              await withTimeout(
                Promise.resolve(
                  supabase
                    .from("lectures")
                    .update({ status: "draft" })
                    .eq("id", lid)
                    .in("status", ["uploading", "recording"]),
                ),
                LECTURE_STATUS_TIMEOUT_MS,
                "Timed out updating lecture status.",
              );
            } catch {
              // Non-fatal metadata update
            }
          }
        }

        if (okCount > 0) {
          setRecoveryNotice(
            `Uploaded ${okCount} ${okCount === 1 ? "segment" : "segments"}.`,
          );
        }
        if (firstError) {
          setError(`Upload stopped: ${firstError}`);
        }
        await refreshPending();
        router.refresh();
      } catch (err) {
        setError(err instanceof Error ? err.message : "Upload failed.");
      } finally {
        setUploadingPending(false);
      }
    },
    [refreshPending, router, uploadingPending],
  );

  const retryPendingUploads = useCallback(async () => {
    try {
      const items = (await listLocalSegments()).filter(
        (item) => item.userId === userId,
      );
      if (items.length === 0 && !unsavedSegment) {
        setPendingSegments([]);
        return;
      }
      const combined = unsavedSegment
        ? [
            unsavedSegment,
            ...items.filter((item) => item.id !== unsavedSegment.id),
          ]
        : items;
      await retrySegmentList(combined);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Could not read saved segments from this device.",
      );
    }
  }, [retrySegmentList, unsavedSegment, userId]);

  const finishStop = useCallback(
    async (
      lectureId: string,
      finishedIndex: number,
      durationMs: number,
      chunks: Blob[],
      fmt: SupportedAudioFormat,
      timedOutWaitingForStop: boolean,
    ) => {
      if (finalizedStopRef.current) return;
      finalizedStopRef.current = true;
      const stoppedAt = Math.min(Date.now(), segmentStartedAtRef.current + durationMs);
      const totalSeconds = Math.max(1, Math.round((stoppedAt - recordingStartedAtRef.current) / 1000));
      clearTimers();
      // Only stop tracks after onstop has fired (or after our safety timeout).
      stopStream();
      void releaseWakeLock();

      const blob = new Blob(chunks, { type: fmt.baseMimeType });
      let local: LocalSegment | null = null;
      let localSaveError: string | null = null;

      if (blob.size > 0) {
        local = {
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

        try {
          await saveLocalSegment(local);
          setProgress("Saved on device · Uploading…");
        } catch (err) {
          localSaveError =
            err instanceof Error
              ? err.message
              : "Could not save final segment locally.";
          setUnsavedSegment(local);
        }

        if (!localSaveError) {
          void enqueueUpload(local, true);
        }
      }

      let uploadTimedOut = false;
      try {
        await withTimeout(
          uploadChainRef.current,
          FINAL_SAVE_UPLOAD_WAIT_MS,
          "Upload is taking too long. Your audio is saved on this device.",
        );
      } catch {
        uploadTimedOut = true;
        void uploadChainRef.current.then(() => syncLectureDuration(createClient(), lectureId));
      }

      const allPending = await listLocalSegments().catch(() => []);
      const pendingForLecture = allPending.filter(
        (item) => item.lectureId === lectureId,
      );
      const pendingCount =
        pendingForLecture.length + (localSaveError && local ? 1 : 0);

      if (!localSaveError && !uploadTimedOut) setProgress("Finishing save…");

      try {
        const supabase = createClient();
        await withTimeout(
          Promise.resolve(
            supabase
              .from("lectures")
              .update({
                status: pendingCount > 0 ? "uploading" : "draft",
                ...(!uploadTimedOut && uploadedMsRef.current > 0
                  ? { duration_seconds: Math.round(uploadedMsRef.current / 1000) }
                  : {}),
              })
              .eq("id", lectureId),
          ),
          LECTURE_STATUS_TIMEOUT_MS,
          "Timed out updating lecture status.",
        );
      } catch {
        // Keep local queue safe if offline or timed out
      }

      await refreshPending();

      if (blob.size === 0 && uploadedForSessionRef.current === 0) {
        setError(
          timedOutWaitingForStop
            ? "Recorder stopped responding before producing audio. Tap Check device storage to verify if anything was saved locally."
            : "No audio data was captured for the final segment.",
        );
      } else if (localSaveError) {
        setError(
          `Could not save segment locally (${localSaveError}). Keep this tab open and tap Retry or Download below.`,
        );
      } else if (uploadTimedOut || pendingForLecture.length > 0) {
        setError(
          "Saved safely on this device, but upload did not finish yet. Tap Retry uploads to finish.",
        );
      }

      setFinished({
        lectureId,
        title: titleRef.current.trim() || defaultLectureTitle(),
        uploadedCount: uploadedForSessionRef.current,
        pendingCount,
        totalSeconds,
      });
      setActiveLectureId(null);
      lectureIdRef.current = null;
      recorderRef.current = null;
      chunksRef.current = [];
      isRotatingRef.current = false;
      setState("idle");
      router.refresh();
    },
    [
      clearTimers,
      enqueueUpload,
      refreshPending,
      releaseWakeLock,
      router,
      stopStream,
      userId,
    ],
  );

  const startSegmentRecorderRef = useRef<
    ((stream: MediaStream, fmt: SupportedAudioFormat, lectureId: string) => void) | null
  >(null);

  const scheduleRotateCheck = useCallback(
    (delayMs: number, checkFn: () => void) => {
      if (rotateTimerRef.current !== null) {
        window.clearTimeout(rotateTimerRef.current);
      }
      rotateTimerRef.current = window.setTimeout(checkFn, Math.max(250, delayMs));
    },
    [],
  );

  const triggerRotation = useCallback(
    (stream: MediaStream, fmt: SupportedAudioFormat, lectureId: string) => {
      if (isStoppingRef.current || isRotatingRef.current) return;
      isRotatingRef.current = true;
      clearRotateTimers();

      const recorder = recorderRef.current;
      const finishedIndex = segmentIndexRef.current;
      const durationMs = Math.max(0, Date.now() - segmentStartedAtRef.current);

      const forceRotate = () => {
        if (isStoppingRef.current || !isRotatingRef.current) return;
        const staleChunks = chunksRef.current;
        chunksRef.current = [];
        isRotatingRef.current = false;

        if (staleChunks.length > 0) {
          const blob = new Blob(staleChunks, { type: fmt.baseMimeType });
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
            void (async () => {
              try {
                await saveLocalSegment(local);
                await refreshPending();
                await enqueueUpload(local);
              } catch (err) {
                setUnsavedSegment(local);
                setError(
                  err instanceof Error
                    ? `Could not save segment locally: ${err.message}`
                    : "Could not save segment locally.",
                );
              }
            })();
          }
        }

        if (!isStoppingRef.current && stream.active) {
          segmentIndexRef.current = finishedIndex + 1;
          startSegmentRecorderRef.current?.(stream, fmt, lectureId);
        }
      };

      if (!recorder || recorder.state === "inactive") {
        forceRotate();
        return;
      }

      rotateWatchdogRef.current = window.setTimeout(
        forceRotate,
        ROTATE_STOP_TIMEOUT_MS,
      );

      try {
        if (recorder.state === "paused") {
          try {
            recorder.resume();
          } catch {
            // Some Safari builds allow stop() straight from paused.
          }
        }
        recorder.stop();
      } catch {
        clearRotateTimers();
        forceRotate();
      }
    },
    [clearRotateTimers, enqueueUpload, refreshPending, userId],
  );

  const checkElapsedAndRotate = useCallback(() => {
    if (stateRef.current !== "recording") return;
    const now = Date.now();
    setElapsedSeconds(
      Math.max(0, Math.floor((now - recordingStartedAtRef.current) / 1000)),
    );
    const segMs = Math.max(0, now - segmentStartedAtRef.current);
    setSegmentSeconds(Math.floor(segMs / 1000));

    if (
      !isStoppingRef.current &&
      !isRotatingRef.current &&
      segMs >= SEGMENT_MS &&
      streamRef.current &&
      formatRef.current &&
      lectureIdRef.current
    ) {
      triggerRotation(
        streamRef.current,
        formatRef.current,
        lectureIdRef.current,
      );
    }
  }, [triggerRotation]);

  const startSegmentRecorder = useCallback(
    (stream: MediaStream, fmt: SupportedAudioFormat, lectureId: string) => {
      const currentIndex = segmentIndexRef.current;
      const localChunks: Blob[] = [];
      let handledStop = false;
      let recorder: MediaRecorder;

      try {
        recorder = new MediaRecorder(stream, {
          mimeType: fmt.recorderMimeType,
        });
      } catch {
        recorder = new MediaRecorder(stream);
      }

      recorderRef.current = recorder;
      chunksRef.current = localChunks;
      segmentStartedAtRef.current = Date.now();
      isRotatingRef.current = false;
      setSegmentNumber(currentIndex + 1);
      setSegmentSeconds(0);

      recorder.ondataavailable = (event: BlobEvent) => {
        if (event.data && event.data.size > 0) {
          localChunks.push(event.data);
        }
      };

      recorder.onerror = () => {
        setError("Recording error interrupted the current segment.");
      };

      recorder.onstop = () => {
        if (handledStop) return;
        handledStop = true;
        clearRotateTimers();

        const finishedIndex = currentIndex;
        const durationMs = Math.max(0, Date.now() - segmentStartedAtRef.current);
        const shouldContinue = !isStoppingRef.current;

        if (!shouldContinue) {
          void finishStop(
            lectureId,
            finishedIndex,
            durationMs,
            localChunks,
            fmt,
            false,
          );
          return;
        }

        // Ignore if watchdog already rotated past this recorder instance.
        if (recorderRef.current !== recorder) {
          return;
        }

        const blob = new Blob(localChunks, { type: fmt.baseMimeType });
        isRotatingRef.current = false;

        // Rotate immediately so every segment is a standalone playable file.
        if (stream.active) {
          segmentIndexRef.current = finishedIndex + 1;
          startSegmentRecorder(stream, fmt, lectureId);
        } else {
          setError("Microphone stream ended unexpectedly.");
          isStoppingRef.current = true;
          setProgress("Saving final segment…");
          setState("stopping");
          void finishStop(
            lectureId,
            finishedIndex,
            durationMs,
            localChunks,
            fmt,
            false,
          );
          return;
        }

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

          void (async () => {
            try {
              await saveLocalSegment(local);
              await refreshPending();
              await enqueueUpload(local);
            } catch (err) {
              setUnsavedSegment(local);
              setError(
                err instanceof Error
                  ? `Could not save segment locally: ${err.message}`
                  : "Could not save segment locally.",
              );
            }
          })();
        }
      };

      // Keep standalone stop/restart segments (no timeslice) until chunked backup is approved.
      recorder.start();

      // Backup timer based on remaining elapsed time; tick interval + visibilitychange also enforce rotation.
      scheduleRotateCheck(SEGMENT_MS, () => {
        checkElapsedAndRotate();
      });
    },
    [
      checkElapsedAndRotate,
      clearRotateTimers,
      enqueueUpload,
      finishStop,
      refreshPending,
      scheduleRotateCheck,
      userId,
    ],
  );

  useEffect(() => {
    startSegmentRecorderRef.current = startSegmentRecorder;
  }, [startSegmentRecorder]);

  useEffect(() => {
    const detected = pickSupportedAudioFormat();
    formatRef.current = detected;
    setFormat(detected);
    setCheckingFormat(false);
    void refreshPending();
  }, [refreshPending]);

  useEffect(() => {
    function handleOnline() {
      if (stateRef.current === "idle") {
        void retryPendingUploads();
      }
    }
    window.addEventListener("online", handleOnline);
    return () => window.removeEventListener("online", handleOnline);
  }, [retryPendingUploads]);

  useEffect(() => {
    function handleResumeCheck() {
      if (
        document.visibilityState === "visible" &&
        stateRef.current === "recording"
      ) {
        void requestWakeLock();
        checkElapsedAndRotate();
      }
    }
    document.addEventListener("visibilitychange", handleResumeCheck);
    window.addEventListener("pageshow", handleResumeCheck);
    window.addEventListener("focus", handleResumeCheck);
    return () => {
      document.removeEventListener("visibilitychange", handleResumeCheck);
      window.removeEventListener("pageshow", handleResumeCheck);
      window.removeEventListener("focus", handleResumeCheck);
    };
  }, [checkElapsedAndRotate, requestWakeLock]);

  useEffect(() => {
    if (state !== "recording" && state !== "stopping") return;
    function handleBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = "";
    }
    function guardLink(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest("a[href]") && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        setError("Stop and save this recording before leaving.");
      }
    }
    document.addEventListener("click",guardLink,true);
    window.addEventListener("beforeunload", handleBeforeUnload);
    return () => {
      document.removeEventListener("click",guardLink,true);
      window.removeEventListener("beforeunload", handleBeforeUnload);
    };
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

    setProgress("Requesting microphone…");
    setState("starting");
    setError(null);
    setRecoveryNotice(null);
    setFinished(null);
    setUnsavedSegment(null);
    setUploadedCount(0);
    uploadedForSessionRef.current = 0;
    uploadedMsRef.current = 0;
    uploadChainRef.current = Promise.resolve();
    isStoppingRef.current = false;
    isRotatingRef.current = false;
    finalizedStopRef.current = false;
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

    setProgress("Creating lecture…");
    const lectureTitle = title.trim() || defaultLectureTitle();
    let lectureId: string;

    try {
      const supabase = createClient();
      const { data, error: insertError } = await withTimeout(
        Promise.resolve(
          supabase
            .from("lectures")
            .insert({
              course_id: courseId || null,
              title: lectureTitle,
              status: "recording",
            })
            .select("id")
            .single(),
        ),
        LECTURE_STATUS_TIMEOUT_MS,
        "Timed out creating lecture. Check your connection and try again.",
      );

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
      checkElapsedAndRotate();
    }, 500);
  }

  function handleStop() {
    if (state !== "recording") return;
    setError(null);
    setProgress("Saving final segment…");
    isStoppingRef.current = true;
    finalizedStopRef.current = false;
    setState("stopping");
    clearTimers();

    const recorder = recorderRef.current;
    const lectureId = lectureIdRef.current;
    const fmt = formatRef.current;
    const finishedIndex = segmentIndexRef.current;
    const durationMs = Math.max(0, Date.now() - segmentStartedAtRef.current);

    if (!lectureId || !fmt) {
      stopStream();
      void releaseWakeLock();
      setState("idle");
      setError("Recording state was lost before saving.");
      return;
    }

    // Safety net: never hang on "Saving final segment" if iOS Safari swallows onstop.
    stopTimeoutRef.current = window.setTimeout(() => {
      void finishStop(
        lectureId,
        finishedIndex,
        durationMs,
        chunksRef.current,
        fmt,
        true,
      );
    }, ONSTOP_TIMEOUT_MS);

    if (!recorder || recorder.state === "inactive") {
      void finishStop(
        lectureId,
        finishedIndex,
        durationMs,
        chunksRef.current,
        fmt,
        false,
      );
      return;
    }

    try {
      if (recorder.state === "paused") {
        try {
          recorder.resume();
        } catch {
          // Some Safari versions allow stop() from paused directly.
        }
      }
      recorder.stop();
    } catch {
      void finishStop(
        lectureId,
        finishedIndex,
        durationMs,
        chunksRef.current,
        fmt,
        true,
      );
    }
  }

  const isBusy = state !== "idle";
  const recoverableCount = pendingSegments.length + (unsavedSegment ? 1 : 0);

  return (
    <div className="space-y-6">
      <header>
        <h1 className="display mb-3" style={{fontSize:"2.5rem"}}>Record lecture</h1>
        <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
          Each five-minute segment stays on this device until it uploads.
        </p>
      </header>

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

        <div className="studio flex flex-col items-center gap-5 rounded-2xl bg-[var(--surface-subtle)] px-4 py-8 text-center">
          {state === "recording" || state === "stopping" ? (
            <>
              <div className="space-y-1">
                <div className="flex items-center justify-center gap-2 text-xs font-medium uppercase tracking-wider text-[var(--accent)]">
                  <span className="h-2 w-2 animate-pulse rounded-full bg-[var(--accent)]" />
                  <span>
                    {state === "stopping" ? progress : "Recording"}
                  </span>
                </div>
                <p className="font-mono text-4xl font-semibold tabular-nums tracking-tight">
                  {formatDuration(elapsedSeconds)}
                </p>
                <p className="text-xs text-[var(--fg-muted)]">
                  Segment {segmentNumber} ({formatDuration(segmentSeconds)} /
                  5:00)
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
                {state === "stopping"
                  ? "Keep this screen open until saving finishes."
                  : "Keep this screen open while recording."}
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
                    ? progress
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
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
          >
            <p className="min-w-0 flex-1">{error}</p>
            {state === "idle" && recoverableCount > 0 && (
              <button
                type="button"
                disabled={uploadingPending}
                onClick={retryPendingUploads}
                className="min-h-9 shrink-0 rounded-lg border border-current px-3 text-xs font-medium hover:opacity-80 disabled:opacity-50"
              >
                {uploadingPending ? "Retrying..." : "Retry"}
              </button>
            )}
          </div>
        )}
      </div>
      {state === "idle" && (
        <section className="space-y-3 rounded-2xl border bg-[var(--surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-semibold">
                {recoverableCount > 0
                  ? `${recoverableCount} ${recoverableCount === 1 ? "segment" : "segments"} saved on this device`
                  : "Local recovery"}
              </p>
              <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                {recoverableCount > 0
                  ? `Ready to recover & upload (${formatBytes(
                      pendingSegments.reduce((sum, s) => sum + s.sizeBytes, 0) +
                        (unsavedSegment?.sizeBytes ?? 0),
                    )}).`
                  : otherAccountCount > 0
                    ? `${otherAccountCount} segment(s) exist for another sign-in in this browser.`
                    : "Check for audio saved in this browser."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {recoverableCount > 0 && (
                <button
                  type="button"
                  disabled={uploadingPending}
                  onClick={retryPendingUploads}
                  className="min-h-10 shrink-0 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
                >
                  {uploadingPending ? "Uploading..." : "Recover & upload"}
                </button>
              )}
              <button
                type="button"
                disabled={checkingRecovery}
                onClick={() => void refreshPending(true)}
                className="min-h-10 shrink-0 rounded-xl border bg-[var(--bg)] px-3.5 text-sm font-medium transition-colors hover:bg-[var(--surface-subtle)] disabled:opacity-50"
              >
                {checkingRecovery ? "Checking..." : "Check device storage"}
              </button>
            </div>
          </div>

          {recoveryNotice && (
            <p className="text-xs text-[var(--fg-muted)]">{recoveryNotice}</p>
          )}

          {unsavedSegment && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border bg-[var(--accent-soft)] px-3 py-2.5 text-xs">
              <span className="font-medium">
                Segment {unsavedSegment.segmentIndex + 1} (in memory ·{" "}
                {formatBytes(unsavedSegment.sizeBytes)})
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => downloadLocalSegment(unsavedSegment)}
                  className="min-h-9 rounded-lg border bg-[var(--surface)] px-3 font-medium hover:bg-[var(--surface-subtle)]"
                >
                  Download
                </button>
              </div>
            </div>
          )}

          {pendingSegments.length > 0 && (
            <ul className="divide-y rounded-xl border bg-[var(--bg)]">
              {pendingSegments.map((seg) => (
                <li
                  key={seg.id}
                  className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs"
                >
                  <div className="min-w-0">
                    <p className="font-medium">
                      Segment {seg.segmentIndex + 1} ·{" "}
                      {formatDuration(Math.round(seg.durationMs / 1000))} ·{" "}
                      {formatBytes(seg.sizeBytes)}
                    </p>
                    <p className="truncate text-[var(--fg-muted)]">
                      Lecture {seg.lectureId.slice(0, 8)}
                      {seg.lastError ? ` · ${seg.lastError}` : ""}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={uploadingPending}
                      onClick={() => void retrySegmentList([seg])}
                      className="min-h-9 rounded-lg bg-[var(--accent)] px-3 font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
                    >
                      Upload
                    </button>
                    <button
                      type="button"
                      onClick={() => downloadLocalSegment(seg)}
                      className="min-h-9 rounded-lg border bg-[var(--surface)] px-3 font-medium hover:bg-[var(--surface-subtle)]"
                    >
                      Download
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

    </div>
  );
}

function defaultLectureTitle(): string {
  return `Lecture ${new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
  }).format(new Date())}`;
}
