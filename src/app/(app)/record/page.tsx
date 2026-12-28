import { redirect } from "next/navigation";
import { RecordView } from "@/components/RecordView";
import { createClient, currentUser } from "@/lib/supabase/server";

export default async function RecordPage({
  searchParams,
}: {
  searchParams: Promise<{ course?: string }>;
}) {
  const supabase = await createClient();
  const [params, user, { data: courses }] = await Promise.all([
    searchParams,
    currentUser(),
    supabase.from("courses").select("id, name, code").order("name"),
  ]);
  if (!user) redirect("/login");

  return (
    <RecordView
      userId={user.id}
      courses={courses ?? []}
      defaultCourseId={params.course}
    />
  );
}
