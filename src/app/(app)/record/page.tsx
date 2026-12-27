import { RecordView } from "@/components/RecordView";
import { createClient } from "@/lib/supabase/server";
import type { Course } from "@/lib/types";

export default async function RecordPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string }>;
}) {
  const params = await searchParams;
  const supabase = await createClient();

  const { data: courses } = await supabase
    .from("courses")
    .select("*")
    .order("name", { ascending: true });

  return (
    <RecordView
      courses={(courses ?? []) as Course[]}
      defaultCourseId={params.course}
    />
  );
}
