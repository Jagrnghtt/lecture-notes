import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import type { Job, Segment } from "@/lib/types";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(
  request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id: lectureId } = await context.params;
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body: { segmentId?: string } = {};
  try {
    const raw = await request.text();
    if (raw) {
      body = JSON.parse(raw) as { segmentId?: string };
    }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body." }, { status: 400 });
  }

  const { data: lecture } = await supabase
    .from("lectures")
    .select("id, status")
    .eq("id", lectureId)
    .maybeSingle();

  if (!lecture) {
    return NextResponse.json({ error: "Lecture not found." }, { status: 404 });
  }

  const { data: segmentsData, error: segError } = await supabase
    .from("segments")
    .select("*")
    .eq("lecture_id", lectureId)
    .order("segment_index", { ascending: true });

  if (segError) {
    return NextResponse.json({ error: segError.message }, { status: 500 });
  }

  const allSegments = (segmentsData ?? []) as Segment[];
  const eligible = allSegments.filter((seg) => {
    if (body.segmentId) return seg.id === body.segmentId;
    return seg.status === "uploaded" || seg.status === "failed";
  });

  if (eligible.length === 0) {
    return NextResponse.json(
      {
        queued: 0,
        jobs: [],
        message: "No untranscribed uploaded segments found.",
      },
      { status: 200 },
    );
  }

  const { data: existingJobsData } = await supabase
    .from("jobs")
    .select("*")
    .eq("lecture_id", lectureId)
    .eq("kind", "transcribe")
    .in("status", ["queued", "running"]);

  const existingBySegment = new Set(
    ((existingJobsData ?? []) as Job[])
      .map((j) => j.segment_id)
      .filter((sid): sid is string => Boolean(sid)),
  );

  const toInsert = eligible
    .filter((seg) => !existingBySegment.has(seg.id))
    .map((seg) => ({
      user_id: user.id,
      lecture_id: lectureId,
      segment_id: seg.id,
      kind: "transcribe" as const,
      status: "queued" as const,
      run_after: new Date().toISOString(),
      payload: { segment_index: seg.segment_index },
    }));

  let inserted: Job[] = [];
  if (toInsert.length > 0) {
    const { data: insertedData, error: insertError } = await supabase
      .from("jobs")
      .insert(toInsert)
      .select("*");

    // Ignore unique violation if another tap queued the exact same segment concurrently.
    if (insertError && insertError.code !== "23505") {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }
    inserted = (insertedData ?? []) as Job[];
  }

  // Reset failed segments back to uploaded so retry state stays clear.
  const failedIds = eligible
    .filter((seg) => seg.status === "failed")
    .map((seg) => seg.id);
  if (failedIds.length > 0) {
    await supabase
      .from("segments")
      .update({ status: "uploaded" })
      .in("id", failedIds);
  }

  await supabase
    .from("lectures")
    .update({ status: "transcribing" })
    .eq("id", lectureId);

  const { data: activeJobs } = await supabase
    .from("jobs")
    .select("*")
    .eq("lecture_id", lectureId)
    .eq("kind", "transcribe")
    .order("created_at", { ascending: false })
    .limit(50);

  return NextResponse.json({
    queued: inserted.length,
    jobs: (activeJobs ?? []) as Job[],
  });
}
