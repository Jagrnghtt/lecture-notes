import { LibraryView } from "@/components/LibraryView";
import { createClient } from "@/lib/supabase/server";
import type { Course, Lecture } from "@/lib/types";

export default async function LibraryPage() {
  const supabase = await createClient();

  const [{ data: courses }, { data: lectures }] = await Promise.all([
    supabase
      .from("courses")
      .select("*")
      .order("name", { ascending: true }),
    supabase
      .from("lectures")
      .select("*")
      .order("recorded_at", { ascending: false }),
  ]);

  return (
    <LibraryView
      initialCourses={(courses ?? []) as Course[]}
      initialLectures={(lectures ?? []) as Lecture[]}
    />
  );
}
