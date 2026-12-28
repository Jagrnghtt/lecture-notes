import {study} from "@/lib/gemini/study";
import {GeminiApiError} from "@/lib/gemini/transcribe";
import {createClient} from "@/lib/supabase/server";
export const maxDuration=60;
export async function POST(req:Request,{params}:{params:Promise<{id:string}>}){
  const db=await createClient();
  if(!(await db.auth.getUser()).data.user) return Response.json({error:"Sign in first."},{status:401});
  const question=(await req.json().catch(()=>null))?.question;
  if(typeof question!=="string" || !question.trim() || question.length>16000)
    return Response.json({error:"Please shorten the question."},{status:400});
  try{
    return Response.json({answer:(await study(db,(await params).id,null,question)).content_md});
  }catch(e){
    if(e instanceof GeminiApiError && e.isRateLimit)
      return Response.json({wait:e.retryAfterSeconds??60},{status:429});
    return Response.json({error:e instanceof Error?e.message:"Try again."},{status:502});
  }
}
