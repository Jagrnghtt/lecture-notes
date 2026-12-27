"use client";

import Link from "next/link";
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

  const lecturesByCourse = new Map<string, Lecture[]>();
  const unassignedLectures: Lecture[] = [];

  for (const lecture of lectures) {
    if (
      lecture.course_id &&
      courses.some((course) => course.id === lecture.course_id)
    ) {
      const existing = lecturesByCourse.get(lecture.course_id) ?? [];
      existing.push(lecture);
      lecturesByCourse.set(lecture.course_id, existing);
    } else {
      unassignedLectures.push(lecture);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Library</h1>
          <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
            {courses.length === 0
              ? "Add a course to organize your lectures."
              : `${courses.length} ${courses.length === 1 ? "course" : "courses"} · ${lectures.length} ${lectures.length === 1 ? "lecture" : "lectures"}`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowAddCourse((prev) => !prev)}
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl border bg-[var(--surface)] px-3.5 text-sm font-medium transition-colors hover:bg-[var(--surface-subtle)]"
          >
            <PlusIcon className="h-4 w-4" />
            <span>{showAddCourse ? "Close" : "Add course"}</span>
          </button>

          <Link
            href="/record"
            className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
          >
            <MicIcon className="h-4 w-4" />
            <span>Record</span>
          </Link>
        </div>
      </header>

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

      {/* Courses with grouped lectures */}
      {courses.length > 0 && (
        <div className="space-y-5">
          {courses.map((course) => {
            const groupLectures = lecturesByCourse.get(course.id) ?? [];
            return (
              <section
                key={course.id}
                className="overflow-hidden rounded-2xl border bg-[var(--surface)]"
              >
                <div className="flex items-center justify-between gap-3 border-b px-4 py-3.5 sm:px-5">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="truncate text-base font-semibold">
                        {course.name}
                      </h2>
                      {course.code && (
                        <span className="rounded-md bg-[var(--surface-subtle)] px-2 py-0.5 text-xs font-medium text-[var(--fg-muted)]">
                          {course.code}
                        </span>
                      )}
                    </div>
                    {course.glossary.length > 0 && (
                      <p className="mt-0.5 truncate text-xs text-[var(--fg-muted)]">
                        Glossary: {course.glossary.join(", ")}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <Link
                      href={`/record?course=${course.id}`}
                      className="inline-flex min-h-10 items-center rounded-lg px-2.5 text-xs font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)]"
                    >
                      New lecture
                    </Link>
                    <button
                      type="button"
                      aria-label={`Delete ${course.name}`}
                      disabled={deletingCourseId === course.id}
                      onClick={() => handleDeleteCourse(course)}
                      className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--fg-muted)] transition-colors hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
                    >
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                {groupLectures.length === 0 ? (
                  <p className="px-4 py-5 text-sm text-[var(--fg-muted)] sm:px-5">
                    No lectures yet in this course.
                  </p>
                ) : (
                  <ul className="divide-y">
                    {groupLectures.map((lecture) => (
                      <li key={lecture.id}>
                        <Link
                          href={`/lectures/${lecture.id}`}
                          className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-subtle)] sm:px-5"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-sm font-medium">
                              {lecture.title}
                            </p>
                            <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                              {formatDate(lecture.recorded_at)}
                              {lecture.duration_seconds > 0
                                ? ` · ${formatDuration(lecture.duration_seconds)}`
                                : ""}
                              {` · ${statusLabel(lecture.status)}`}
                            </p>
                          </div>
                          <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                        </Link>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            );
          })}
        </div>
      )}

      {/* Unassigned lectures */}
      {unassignedLectures.length > 0 && (
        <section className="overflow-hidden rounded-2xl border bg-[var(--surface)]">
          <div className="border-b px-4 py-3.5 sm:px-5">
            <h2 className="text-base font-semibold">Unassigned</h2>
          </div>
          <ul className="divide-y">
            {unassignedLectures.map((lecture) => (
              <li key={lecture.id}>
                <Link
                  href={`/lectures/${lecture.id}`}
                  className="flex min-h-14 items-center justify-between gap-3 px-4 py-3 transition-colors hover:bg-[var(--surface-subtle)] sm:px-5"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">
                      {lecture.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[var(--fg-muted)]">
                      {formatDate(lecture.recorded_at)}
                      {lecture.duration_seconds > 0
                        ? ` · ${formatDuration(lecture.duration_seconds)}`
                        : ""}
                      {` · ${statusLabel(lecture.status)}`}
                    </p>
                  </div>
                  <ChevronRightIcon className="h-4 w-4 shrink-0 text-[var(--fg-muted)]" />
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
