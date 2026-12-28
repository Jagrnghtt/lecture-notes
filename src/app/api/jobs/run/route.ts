import { NextResponse } from "next/server";
import { GeminiApiError, transcribeAudioSegment } from "@/lib/gemini/transcribe";
import { AUDIO_BUCKET } from "@/lib/recording/uploader";
import { createClient } from "@/lib/supabase/server";
import type { Job, LectureStatus, Segment, Transcript } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

const STALE_RUNNING_MS = 3 * 60 * 1000;

async function syncLectureStatus(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lectureId: string,
): Promise<LectureStatus> {
  const [{ data: activeJobs }, { data: failedJobs }, { count: noteCount }] =
    await Promise.all([
      supabase
        .from("jobs")
        .select("id")
        .eq("lecture_id", lectureId)
        .eq("kind", "transcribe")
        .in("status", ["queued", "running"]),
      supabase
        .from("jobs")
        .select("id")
        .eq("lecture_id", lectureId)
        .eq("kind", "transcribe")
        .eq("status", "failed"),
      supabase
        .from("notes")
        .select("id", { count: "exact", head: true })
        .eq("lecture_id", lectureId),
    ]);

  const hasActive = (activeJobs?.length ?? 0) > 0;
  const hasFailed = (failedJobs?.length ?? 0) > 0;

  let nextStatus: LectureStatus;
  if (hasActive) {
    nextStatus = "transcribing";
  } else if (hasFailed) {
    nextStatus = "failed";
  } else if ((noteCount ?? 0) > 0) {
    nextStatus = "ready";
  } else {
    nextStatus = "draft";
  }

  await supabase
    .from("lectures")
    .update({ status: nextStatus })
    .eq("id", lectureId);

  return nextStatus;
}

async function getQueueSnapshot(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lectureId: string,
) {
  const [{ data: jobs }, { data: segments }, { data: transcripts }] =
    await Promise.all([
      supabase
        .from("jobs")
        .select("*")
        .eq("lecture_id", lectureId)
        .order("created_at", { ascending: false })
        .limit(50),
      supabase
        .from("segments")
        .select("*")
        .eq("lecture_id", lectureId)
        .order("segment_index", { ascending: true }),
      supabase
        .from("transcripts")
        .select("*")
        .eq("lecture_id", lectureId)
        .order("created_at", { ascending: true }),
    ]);

  return {
    jobs: (jobs ?? []) as Job[],
    segments: (segments ?? []) as Segment[],
    transcripts: (transcripts ?? []) as Transcript[],
  };
}

export async function POST(request: Request) {
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { lectureId?: string } = {};
  try {
    const raw = await request.text();
    if (raw) {
      body = JSON.parse(raw) as { lectureId?: string };
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const nowIso = new Date().toISOString();
  const staleIso = new Date(Date.now() - STALE_RUNNING_MS).toISOString();

  // Recover any stale running job whose serverless invocation timed out.
  let recoverQuery = supabase
    .from("jobs")
    .update({
      status: "queued",
      run_after: nowIso,
      last_error: "Previous attempt timed out. Retrying.",
    })
    .eq("status", "running")
    .lt("updated_at", staleIso);

  if (body.lectureId) {
    recoverQuery = recoverQuery.eq("lecture_id", body.lectureId);
  }
  await recoverQuery;

  // Pick one due queued transcription job.
  let dueQuery = supabase
    .from("jobs")
    .select("*")
    .eq("kind", "transcribe")
    .eq("status", "queued")
    .lte("run_after", nowIso)
    .order("run_after", { ascending: true })
    .order("created_at", { ascending: true })
    .limit(1);

  if (body.lectureId) {
    dueQuery = dueQuery.eq("lecture_id", body.lectureId);
  }

  const { data: dueRows, error: dueError } = await dueQuery;
  if (dueError) {
    return NextResponse.json({ error: dueError.message }, { status: 500 });
  }

  const candidate = (dueRows?.[0] ?? null) as Job | null;
  if (!candidate) {
    // Report the earliest upcoming queued job if waiting on a 429 retry window.
    let nextQuery = supabase
      .from("jobs")
      .select("id, run_after, lecture_id")
      .eq("kind", "transcribe")
      .eq("status", "queued")
      .order("run_after", { ascending: true })
      .limit(1);

    if (body.lectureId) {
      nextQuery = nextQuery.eq("lecture_id", body.lectureId);
    }

    const { data: nextRows } = await nextQuery;
    const nextJob = nextRows?.[0] as
      | { id: string; run_after: string; lecture_id: string }
      | undefined;

    if (nextJob) {
      const snapshot = body.lectureId
        ? await getQueueSnapshot(supabase, body.lectureId)
        : undefined;
      return NextResponse.json({
        status: "waiting",
        runAfter: nextJob.run_after,
        lectureId: nextJob.lecture_id,
        ...snapshot,
      });
    }

    const lectureStatus = body.lectureId
      ? await syncLectureStatus(supabase, body.lectureId)
      : undefined;
    const snapshot = body.lectureId
      ? await getQueueSnapshot(supabase, body.lectureId)
      : undefined;

    return NextResponse.json({
      status: "idle",
      lectureStatus,
      ...snapshot,
    });
  }

  // Atomically claim the job so parallel taps don't double-process it.
  const { data: claimed } = await supabase
    .from("jobs")
    .update({ status: "running" })
    .eq("id", candidate.id)
    .eq("status", "queued")
    .select("*")
    .maybeSingle();

  if (!claimed) {
    return NextResponse.json({ status: "busy", lectureId: candidate.lecture_id });
  }

  const job = claimed as Job;
  const nextAttempt = job.attempts + 1;

  if (!job.segment_id) {
    await supabase
      .from("jobs")
      .update({
        status: "failed",
        attempts: nextAttempt,
        last_error: "Missing segment reference.",
      })
      .eq("id", job.id);
    const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
    const snapshot = await getQueueSnapshot(supabase, job.lecture_id);
    return NextResponse.json({
      status: "error",
      error: "Missing segment reference.",
      lectureStatus,
      ...snapshot,
    });
  }

  const { data: segmentData } = await supabase
    .from("segments")
    .select("*")
    .eq("id", job.segment_id)
    .maybeSingle();

  if (!segmentData) {
    await supabase
      .from("jobs")
      .update({
        status: "failed",
        attempts: nextAttempt,
        last_error: "Audio segment no longer exists.",
      })
      .eq("id", job.id);
    const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
    const snapshot = await getQueueSnapshot(supabase, job.lecture_id);
    return NextResponse.json({
      status: "error",
      error: "Audio segment no longer exists.",
      lectureStatus,
      ...snapshot,
    });
  }

  const segment = segmentData as Segment;

  try {
    const { data: blob, error: downloadError } = await supabase.storage
      .from(AUDIO_BUCKET)
      .download(segment.storage_path);

    if (downloadError || !blob) {
      throw new Error(downloadError?.message ?? "Could not download audio segment.");
    }

    const bytes = Buffer.from(await blob.arrayBuffer());
    const result = await transcribeAudioSegment({
      bytes,
      mimeType: segment.mime_type,
    });

    // Save transcript idempotently per segment.
    const { data: existingTranscript } = await supabase
      .from("transcripts")
      .select("id")
      .eq("segment_id", segment.id)
      .maybeSingle();

    if (existingTranscript?.id) {
      const { error: updateTxError } = await supabase
        .from("transcripts")
        .update({
          text: result.text,
          words: result.words,
          model: result.model,
        })
        .eq("id", existingTranscript.id);
      if (updateTxError) throw new Error(updateTxError.message);
    } else {
      const { error: insertTxError } = await supabase
        .from("transcripts")
        .insert({
          user_id: user.id,
          lecture_id: job.lecture_id,
          segment_id: segment.id,
          text: result.text,
          words: result.words,
          model: result.model,
        });
      if (insertTxError) throw new Error(insertTxError.message);
    }

    await Promise.all([
      supabase
        .from("segments")
        .update({ status: "transcribed" })
        .eq("id", segment.id),
      supabase
        .from("jobs")
        .update({
          status: "done",
          attempts: nextAttempt,
          last_error: null,
        })
        .eq("id", job.id),
    ]);

    const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
    const snapshot = await getQueueSnapshot(supabase, job.lecture_id);

    return NextResponse.json({
      status: "done",
      jobId: job.id,
      segmentId: segment.id,
      lectureStatus,
      ...snapshot,
    });
  } catch (err) {
    const isGemini = err instanceof GeminiApiError;
    const message =
      err instanceof Error ? err.message : "Transcription failed.";

    if (isGemini && err.isRateLimit && nextAttempt < job.max_attempts) {
      const waitSeconds = err.retryAfterSeconds ?? 60;
      const runAfter = new Date(Date.now() + waitSeconds * 1000).toISOString();
      await supabase
        .from("jobs")
        .update({
          status: "queued",
          attempts: nextAttempt,
          run_after: runAfter,
          last_error: `Rate limited (429). Retrying in ${waitSeconds}s.`,
        })
        .eq("id", job.id);

      const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
      const snapshot = await getQueueSnapshot(supabase, job.lecture_id);

      return NextResponse.json({
        status: "rate_limited",
        retryAfterSeconds: waitSeconds,
        runAfter,
        lectureStatus,
        ...snapshot,
      });
    }

    if (isGemini && err.isTransient && nextAttempt < job.max_attempts) {
      const backoffSeconds = Math.min(120, 10 * 2 ** (nextAttempt - 1));
      const runAfter = new Date(
        Date.now() + backoffSeconds * 1000,
      ).toISOString();
      await supabase
        .from("jobs")
        .update({
          status: "queued",
          attempts: nextAttempt,
          run_after: runAfter,
          last_error: `${message} Retrying in ${backoffSeconds}s.`,
        })
        .eq("id", job.id);

      const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
      const snapshot = await getQueueSnapshot(supabase, job.lecture_id);

      return NextResponse.json({
        status: "requeued",
        retryAfterSeconds: backoffSeconds,
        runAfter,
        error: message,
        lectureStatus,
        ...snapshot,
      });
    }

    await Promise.all([
      supabase
        .from("jobs")
        .update({
          status: "failed",
          attempts: nextAttempt,
          last_error: message,
        })
        .eq("id", job.id),
      supabase
        .from("segments")
        .update({ status: "failed" })
        .eq("id", segment.id),
    ]);

    const lectureStatus = await syncLectureStatus(supabase, job.lecture_id);
    const snapshot = await getQueueSnapshot(supabase, job.lecture_id);

    return NextResponse.json({
      status: "error",
      error: message,
      lectureStatus,
      ...snapshot,
    });
  }
}
