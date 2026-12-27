import { TemplatesView } from "@/components/TemplatesView";
import { createClient } from "@/lib/supabase/server";
import type { Template } from "@/lib/types";

export default async function TemplatesPage() {
  const supabase = await createClient();

  const { data: templates } = await supabase
    .from("templates")
    .select("*")
    .order("is_default", { ascending: false })
    .order("name", { ascending: true });

  return <TemplatesView initialTemplates={(templates ?? []) as Template[]} />;
}
