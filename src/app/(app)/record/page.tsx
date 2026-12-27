import { redirect } from "next/navigation";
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

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const { data: courses } = await supabase
    .from("courses")
    .select("*")
    .order("name", { ascending: true });

  return (
    <RecordView
      userId={user.id}
      courses={(courses ?? []) as Course[]}
      defaultCourseId={params.course}
    />
  );
}
