"use client";
import {useState} from "react";
import {Notebook} from "@/components/Study";
import {BrandMark} from "@/components/Icons";
import Link from "next/link";
const title="How memory works";
const notes=[{id:"sample",title,content_md:`## Three stages of memory
Remembering a name at a party involves **encoding**, **storage** and **retrieval**. A failure at any stage can make you draw a blank.
## From sound to meaning
- **Encoding** turns what you hear into a memory. Connecting a name to an image helps give it meaning.
- **Storage** keeps information available over time.
- **Retrieval** brings the name back when you see that person again.
## Study strategy
Close your notes and reconstruct the main ideas from memory. Check for gaps, then repeat a day later.
## Review question
How would you tell the difference between never learning a name and struggling to recall it?`}];
const transcript=[["0:00","Imagine you’re at a party. You meet someone called Rose. A minute later, you’ve forgotten her name. What went wrong?"],["0:10","It could be encoding. Maybe you were listening to the music instead of her introduction. Encoding is how what you hear becomes a memory. Picture a rose to give the name meaning."],["0:24","Then there’s storage, keeping that information available over time. Retrieval is bringing the name back when you see her again. If the first letter helps you remember, the name was probably there all along."],["0:40","How can we practise retrieval? Close your notes. Reconstruct the main ideas, check for gaps and try it again tomorrow."]];
const questions=[["What’s an example of encoding?","Picturing a rose when you meet someone named Rose connects the sound of the name to a meaningful image. (0:10)"],["Why does a hint help?","A hint can act as a retrieval cue. Remembering Rose’s name after hearing the first letter suggests the memory was stored. (0:24)"]];
export default function Sample(){
  const [tab,setTab]=useState("Notes");
  const [choice,setChoice]=useState(-1);
  return <main className="max-w-3xl mx-auto px-4 pb-12">
    <header className="flex justify-between items-center py-5"><Link className="flex gap-2 items-center font-semibold" href="/"><BrandMark/>LectureNotes</Link><Link className="secondary" href="/">My library</Link></header>
    <div className="land"><p>Sample lecture &nbsp; / &nbsp; PSY 101</p><h1 className="display">{title}</h1></div>
    <nav className="flex gap-6 my-4">{["Notes","Transcript","Chat"].map(t=><button className="min-h-11 text-sm font-medium aria-pressed:text-[var(--accent)] aria-pressed:border-b-2 aria-pressed:border-[var(--accent)]" aria-pressed={t===tab} key={t} onClick={()=>setTab(t)}>{t}</button>)}</nav>
    <section className="rounded-2xl border bg-[var(--surface)] p-5 sm:p-8">
      {tab==="Notes"?<Notebook notes={notes}/>:tab==="Transcript"?transcript.map(([time,text])=><p key={time} className="flex gap-5 mb-5 leading-7"><strong className="text-[var(--accent)]">{time}</strong>{text}</p>):<div className="space-y-4"><h2 className="text-lg font-semibold">Try a sample question</h2>{questions.map(([q],i)=><button key={q} aria-pressed={choice===i} className="secondary mr-2 aria-pressed:text-[var(--accent)]" onClick={()=>setChoice(i)}>{q}</button>)}{choice>=0&&<p className="p-5 rounded-xl bg-[var(--accent-soft)]">{questions[choice][1]}</p>}<p className="text-sm text-[var(--fg-muted)]">These are example answers. Sign in to ask your own questions about a recording.</p></div>}
    </section>
  </main>
}
