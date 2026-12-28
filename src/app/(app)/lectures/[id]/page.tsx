import { notFound } from "next/navigation";
import { LectureView } from "@/components/LectureView";
import { createClient } from "@/lib/supabase/server";
import type { Course, Job, Lecture, Note, Segment, Transcript } from "@/lib/types";

export default async function LecturePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const supabase = await createClient();

  const { data: lecture } = await supabase
    .from("lectures")
    .select("*")
    .eq("id", id)
    .maybeSingle();

  if (!lecture) {
    notFound();
  }

  const [
    { data: templates },
    { data: courses },
    { data: segments },
    { data: transcripts },
    { data: notes },
    { data: jobs },
  ] = await Promise.all([
    supabase.from("templates").select("*").order("name"),
    supabase.from("courses").select("*").order("name", { ascending: true }),
    supabase
      .from("segments")
      .select("*")
      .eq("lecture_id", id)
      .order("segment_index", { ascending: true }),
    supabase
      .from("transcripts")
      .select("*")
      .eq("lecture_id", id)
      .order("created_at", { ascending: true }),
    supabase
      .from("notes")
      .select("*")
      .eq("lecture_id", id)
      .order("created_at", { ascending: false }),
    supabase
      .from("jobs")
      .select("*")
      .eq("lecture_id", id)
      .order("created_at", { ascending: false })
      .limit(50),
  ]);

  return (
    <LectureView
      templates={templates ?? []}
      lecture={lecture as Lecture}
      courses={(courses ?? []) as Course[]}
      segments={(segments ?? []) as Segment[]}
      transcripts={(transcripts ?? []) as Transcript[]}
      notes={(notes ?? []) as Note[]}
      jobs={(jobs ?? []) as Job[]}
    />
  );
}
