"use client";

import Link from "./AppLink";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import {
  formatDate,
  formatDuration,
  statusLabel,
  type Course,
  type Lecture,
} from "@/lib/types";
import { ChevronRightIcon, MicIcon, PlusIcon, TrashIcon } from "./Icons";

type LibraryViewProps = {
  initialCourses: Course[];
  initialLectures: Lecture[];
};

export function LibraryView({
  initialCourses,
  initialLectures,
}: LibraryViewProps) {
  const router = useRouter();
  const [courses, setCourses] = useState<Course[]>(initialCourses);
  const [lectures, setLectures] = useState<Lecture[]>(initialLectures);
  const [showAddCourse, setShowAddCourse] = useState(
    initialCourses.length === 0,
  );
  const [search,setSearch]=useState("");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [glossaryInput, setGlossaryInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [deletingCourseId, setDeletingCourseId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function handleAddCourse(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) return;

    const glossary = glossaryInput
      .split(",")
      .map((term) => term.trim())
      .filter(Boolean);

    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();
      const { data, error: insertError } = await supabase
        .from("courses")
        .insert({
          name: trimmedName,
          code: code.trim() || null,
          glossary,
        })
        .select("*")
        .single();

      if (insertError) {
        setError(insertError.message);
        return;
      }

      setCourses((prev) =>
        [...prev, data as Course].sort((a, b) => a.name.localeCompare(b.name)),
      );
      setSearch("");
      setName("");
      setCode("");
      setGlossaryInput("");
      setShowAddCourse(false);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not add course.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteCourse(course: Course) {
    const ok = window.confirm(
      `Delete "${course.name}"? Any lectures in it will move to Unassigned.`,
    );
    if (!ok) return;

    setDeletingCourseId(course.id);
    setError(null);

    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from("courses")
        .delete()
        .eq("id", course.id);

      if (deleteError) {
        setError(deleteError.message);
        return;
      }

      setCourses((prev) => prev.filter((c) => c.id !== course.id));
      setLectures((prev) =>
        prev.map((l) =>
          l.course_id === course.id ? { ...l, course_id: null } : l,
        ),
      );
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not delete course.");
    } finally {
      setDeletingCourseId(null);
    }
  }

  const query=search.toLowerCase().trim();
  const groups=[...courses,null].map(course=>{
    const matches=[course?.name??"Unassigned",course?.code].join(" ").toLowerCase().includes(query);
    const rows=lectures.filter(l=>l.course_id===(course?.id??null) && (matches||l.title.toLowerCase().includes(query)));
    return {course,rows,matches};
  }).filter(g=>g.rows.length || (g.course && g.matches));

  return (
    <div className="space-y-6">
      <header className="shelf">
        <h1 className="display">Lecture library</h1>
        <p className="my-3 text-sm">{courses.length} {courses.length===1?"course":"courses"} · {lectures.length} {lectures.length===1?"lecture":"lectures"}</p>
        <Link className="primary mt-2" href="/record" prefetch={true}><MicIcon/>Record lecture</Link>
      </header>
      <div className="flex items-center gap-3">
        <label className="flex min-w-0 flex-1 items-center gap-2 bg-[var(--surface)] border px-3 rounded-xl text-[var(--fg-muted)]">
          <svg width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.8" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input className="min-w-0 w-full min-h-11 text-[var(--fg)]" type="search" aria-label="Search library" placeholder="Search lectures and courses" value={search} onChange={e=>setSearch(e.target.value)}/>
        </label>
        <button className="secondary" onClick={()=>setShowAddCourse(!showAddCourse)}><PlusIcon className={showAddCourse?"size-4 rotate-45":"size-4"}/>{showAddCourse?"Close":"Add course"}</button>
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
        >
          {error}
        </p>
      )}

      {showAddCourse && (
        <form
          onSubmit={handleAddCourse}
          className="space-y-4 rounded-2xl border bg-[var(--surface)] p-5"
        >
          <h2 className="text-base font-semibold">New course</h2>

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label
                htmlFor="course-name"
                className="mb-1.5 block text-sm font-medium"
              >
                Course name
              </label>
              <input
                id="course-name"
                type="text"
                required
                placeholder="Organic Chemistry"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>

            <div>
              <label
                htmlFor="course-code"
                className="mb-1.5 block text-sm font-medium"
              >
                Code <span className="font-normal text-[var(--fg-muted)]">(optional)</span>
              </label>
              <input
                id="course-code"
                type="text"
                placeholder="CHEM 201"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
              />
            </div>
          </div>

          <div>
            <label
              htmlFor="course-glossary"
              className="mb-1.5 block text-sm font-medium"
            >
              Glossary terms{" "}
              <span className="font-normal text-[var(--fg-muted)]">
                (optional, comma-separated for note generation)
              </span>
            </label>
            <input
              id="course-glossary"
              type="text"
              placeholder="enantiomer, stereocenter, SN2"
              value={glossaryInput}
              onChange={(e) => setGlossaryInput(e.target.value)}
              className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div className="flex items-center justify-end gap-2">
            {courses.length > 0 && (
              <button
                type="button"
                onClick={() => setShowAddCourse(false)}
                className="min-h-11 rounded-xl px-4 text-sm font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
              >
                Cancel
              </button>
            )}
            <button
              type="submit"
              disabled={saving || !name.trim()}
              className="min-h-11 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save course"}
            </button>
          </div>
        </form>
      )}

      {groups.map(({course,rows})=><section key={course?.id??"other"} className="overflow-hidden rounded-2xl border bg-[var(--surface)]">
        <header className="flex items-center gap-2 px-4 py-3 sm:px-6 border-b">
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold tracking-tight break-words text-lg">{course?.name??"Unassigned"} {course?.code && <span className="text-xs text-[var(--fg-muted)]">{course.code}</span>}</h2>
            {!!course?.glossary.length && <p className="text-xs text-[var(--fg-muted)] truncate">{course.glossary.join(", ")}</p>}
          </div>
          {course && <>
            <Link href={"/record?course="+course.id} className="flex items-center gap-1 text-[var(--accent)] text-sm font-medium min-h-11"><PlusIcon className="size-4"/>New lecture</Link>
            <button className="size-11 grid place-items-center text-[var(--fg-muted)] hover:text-[var(--danger)]" disabled={deletingCourseId===course.id} onClick={()=>handleDeleteCourse(course)} aria-label={"Delete "+course.name}><TrashIcon className="size-4"/></button>
          </>}
        </header>
        {!rows.length && <p className="p-5 text-sm text-[var(--fg-muted)]">No lectures in this course yet.</p>}
        <ul className="divide-y">{rows.map(l=><li key={l.id}>
          <Link className="flex gap-3 sm:gap-4 items-center p-4 sm:px-6 hover:bg-[var(--surface-subtle)]" href={"/lectures/"+l.id}>
            <div className="grid place-items-center size-10 shrink-0 rounded-xl bg-[var(--accent-soft)] text-[var(--accent)]">
              <svg viewBox="0 0 24 24" className="size-6" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">{[4,10,17,8,13,5].map((h,i)=><path key={i} d={"M"+(2+i*4)+" "+(12-h/2)+"v"+h}/>)}</svg>
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="font-medium truncate text-sm sm:text-base">{l.title}</h3>
              <p className="text-xs mt-1 text-[var(--fg-muted)]">{formatDate(l.recorded_at)}{l.duration_seconds>0 && "  ·  "+formatDuration(l.duration_seconds)}</p>
            </div>
            <span className="rounded-full px-2.5 py-1 text-xs font-medium bg-[var(--surface-subtle)] text-[var(--fg-muted)]">{l.status==="recording"?"Check audio":statusLabel(l.status)}</span>
            <ChevronRightIcon className="hidden sm:block size-4 text-[var(--fg-muted)]"/>
          </Link>
        </li>)}</ul>
      </section>)}
      {!groups.length && <p className="text-center py-5 text-[var(--fg-muted)]">{query?"No matches. Try a different title or course.":"Your first recording will appear here."}</p>}
      <Link href="/sample" className="inline-flex text-sm min-h-11 items-center text-[var(--accent)]">Explore a sample lecture →</Link>
    </div>
  );
}
