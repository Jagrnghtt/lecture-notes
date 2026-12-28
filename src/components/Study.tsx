"use client";
import {useEffect,useMemo,useRef,useState} from "react";
import type {Note,Transcript,Segment} from "@/lib/types";
import {formatDuration} from "@/lib/types";
import {createClient} from "@/lib/supabase/client";
import {AUDIO_BUCKET} from "@/lib/recording/uploader";

export function Markdown({text}:{text:string}){
  return <div className="prose">{text.split("\n").map((line,i)=>{
    const inline=line.replace(/^#{1,6} /,"").split(/(\*\*[^*]+\*\*|`[^`]+`|\*[^*]+\*)/g).map((s,k)=>
      s.startsWith("**")?<strong key={k}>{s.slice(2,-2)}</strong>:
      s.startsWith("`")?<code key={k}>{s.slice(1,-1)}</code>:
      s.startsWith("*") && s.endsWith("*") && s.length>2?<em key={k}>{s.slice(1,-1)}</em>:s);
    if(/^#{1,6} /.test(line))return <h3 key={i}>{inline}</h3>;
    if(/^\s*[-*+] /.test(line))return <div className="flex gap-3" key={i}><span className="text-[var(--accent)]">•</span><Markdown text={line.replace(/^\s*[-*+] /,"")}/></div>;
    return line.trim()?<p key={i}>{inline}</p>:null;
  })}</div>
}

export function Notebook({notes}:{notes:Pick<Note,"id"|"title"|"content_md">[]}){
  const [index,setIndex]=useState(0);
  const [message,setMessage]=useState("");
  const note=notes[index]??notes[0];
  if(!note)return null;
  return <>
    <div className="flex items-center gap-3 flex-wrap mb-5 text-sm">
      {notes.length>1 && <select aria-label="Note version" value={index} onChange={e=>setIndex(+e.target.value)} className="secondary">
        {notes.map((n,i)=><option key={n.id} value={i}>Version {notes.length-i}{i===0?" (latest)":""}</option>)}
      </select>}
      <button className="ml-auto min-h-11 text-[var(--accent)]" onClick={async()=>{
        try{await navigator.clipboard.writeText(note.content_md);setMessage("Copied")}catch{setMessage("Copy unavailable")}
        setTimeout(()=>setMessage(""),2000)
      }}>{message||"Copy notes"}</button>
      <a className="secondary" download={note.title+".md"} href={"data:text/markdown;charset=utf-8,"+encodeURIComponent(note.content_md)}>Download .md</a>
    </div>
    <Markdown text={note.content_md}/>
  </>
}

export function Chat({id}:{id:string}){
  const [history,setHistory]=useState<string[]>([]);
  const [input,setInput]=useState("");
  const [status,setStatus]=useState("");
  const [error,setError]=useState("");
  const timer=useRef<ReturnType<typeof setTimeout>|null>(null);
  const abort=useRef<AbortController|null>(null);
  useEffect(()=>()=>{if(timer.current)clearTimeout(timer.current);abort.current?.abort()},[]);
  async function ask(q:string,attempt=0){
    setStatus("Reading the transcript…");setError("");
    if(!attempt){setHistory([...history,q]);setInput("")}
    try{
      abort.current=new AbortController();
      const res=await fetch("/api/lectures/"+id+"/chat",{method:"POST",signal:abort.current.signal,headers:{"Content-Type":"application/json"},body:JSON.stringify({question:JSON.stringify({previous:history.slice(-6).map(s=>s.slice(0,1500)),latest:q})})});
      const data=await res.json();
      if(res.status===429 && attempt<4){
        setStatus("Gemini is busy. Retrying in "+data.wait+" seconds.");
        timer.current=setTimeout(()=>ask(q,attempt+1),data.wait*1000);return;
      }
      if(!res.ok)throw new Error(data.error||"Please try again later.");
      setHistory([...history,q,data.answer]);
    }catch(e){setHistory(history);setInput(q);setError(e instanceof Error?e.message:"Try again.")}
    setStatus("");
  }
  return <div className="space-y-4">
    <h2 className="font-semibold text-xl">Ask this lecture</h2>
    <p className="text-sm text-[var(--fg-muted)]">Answers use this transcript and your latest notes. Chat clears when you leave the lecture.</p>
    {!history.length && <div className="flex flex-wrap gap-2">{["What should I review?","Quiz me on the key concepts"].map(q=><button className="secondary" key={q} onClick={()=>ask(q)}>{q}</button>)}</div>}
    <div className="space-y-4 max-h-[48vh] overflow-auto" aria-live="polite" ref={el=>{if(el)el.scrollTop=el.scrollHeight}}>
      {history.map((text,i)=>i%2?<Markdown text={text} key={i}/>:<p key={i} className="rounded-xl bg-[var(--accent-soft)] p-3 ml-auto w-fit max-w-[90%] break-words">{text}</p>)}
      <p>{status||error}</p>
    </div>
    <form className="flex gap-2" onSubmit={e=>{e.preventDefault();if(input.trim()&&!status)void ask(input.trim())}}>
      <input className="min-w-0 flex-1 border rounded-xl px-3" aria-label="Question" maxLength={2000} placeholder="Ask a question…" disabled={!!status} value={input} onChange={e=>setInput(e.target.value)}/>
      <button className="primary" disabled={!!status||!input.trim()}>Send</button>
    </form>
  </div>
}

export function TimedTranscript({items,segments}:{items:Transcript[],segments:Segment[]}){
  const player=useRef<HTMLAudioElement>(null);
  const [search,setSearch]=useState("");
  const [notice,setNotice]=useState("");
  const request=useRef(0);
  async function play(seg:Segment,at:number){
    const count=++request.current;
    const el=player.current;
    if(!el)return;
    setNotice("Loading audio…");
    try{
      if(el.dataset.id!==seg.id || el.error){
        const {data}=await createClient().storage.from(AUDIO_BUCKET).createSignedUrl(seg.storage_path,3600);
        if(count!==request.current)return;
        if(!data)throw Error();
        el.src=data.signedUrl;
        el.dataset.id=seg.id;
      }
      el.currentTime=at;
      setNotice("Segment "+(seg.segment_index+1)+" · "+formatDuration(at));
      await el.play().catch(()=>{if(count===request.current)setNotice("Press play to listen.")});
    }catch{setNotice("Could not load audio. Tap a timestamp to retry.")}
  }
  const passages=useMemo(()=>items.flatMap(t=>{
    const seg=segments.find(s=>s.id===t.segment_id);
    const offset=segments.filter(s=>s.segment_index<(seg?.segment_index??0)).reduce((sum,s)=>sum+s.duration_ms/1000,0);
    const chunks:{at:number,text:string}[]=[];
    let pos=0;
    for(const w of t.words??[]){
      const i=t.text.indexOf(w.word,pos);
      if(i<0||!w.word)continue;
      if(!chunks.length||w.start-chunks.at(-1)!.at>=22){
        if(chunks.length)chunks.at(-1)!.text+=t.text.slice(pos,i);
        chunks.push({at:w.start,text:chunks.length?"":t.text.slice(0,i)});
      }else chunks.at(-1)!.text+=t.text.slice(pos,i);
      chunks.at(-1)!.text+=w.word;pos=i+w.word.length;
    }
    if(!chunks.length)chunks.push({at:0,text:""});
    chunks.at(-1)!.text+=t.text.slice(pos)||(!t.text?"(No speech detected.)":"");
    return chunks.map(c=>({...c,seg,offset}));
  }),[items,segments]);
  const query=search.toLowerCase().trim();
  const rows=query?passages.filter(c=>c.text.toLowerCase().includes(query)):passages;
  return <>
    <div className="sticky top-0 py-3 bg-[var(--surface)] space-y-2">
      <input type="search" className="rounded-xl border min-h-11 w-full px-3" aria-label="Search transcript" value={search} placeholder="Search transcript" onChange={e=>setSearch(e.target.value)}/>
      <audio className={notice?"w-full":"hidden"} controls ref={player}/>
      <p className="text-xs text-[var(--fg-muted)]">{notice||"Tap a timestamp to listen."}</p>
    </div>
    {!rows.length && <p>No matching passages.</p>}
    {rows.map(({seg,at,text,offset},i)=><div key={i} className="flex items-start gap-3 py-2"><button className="min-h-11 min-w-14 text-sm font-medium text-[var(--accent)] tabular-nums" disabled={!seg} onClick={()=>seg&&play(seg,at)}>{formatDuration(offset+at)}</button><p className="pt-2 leading-7 break-words min-w-0">{text}</p></div>)}
  </>
}
