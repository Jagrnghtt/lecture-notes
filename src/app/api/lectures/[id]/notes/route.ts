import {createClient} from "@/lib/supabase/server";

export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const db=await createClient();
  if(!(await db.auth.getUser()).data.user) return Response.json({error:"Sign in first."},{status:401});
  const body=await req.json().catch(()=>({}));
  let templateId=body?.templateId;
  if(templateId===undefined){
    const {data}=await db.from("templates").select("id").eq("is_default",true).maybeSingle();
    templateId=data?.id??null;
  }
  const {data:active}=await db.from("jobs").select("id").eq("lecture_id",id).eq("kind","notes").in("status",["queued","running"]).limit(1);
  if(active?.length) return Response.json({queued:true});
  const {error}=await db.from("jobs").insert({lecture_id:id,kind:"notes",payload:{templateId}});
  if(error) return Response.json({error:error.message},{status:400});
  return Response.json({queued:true});
}
