"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import type { Template } from "@/lib/types";
import { PlusIcon, TrashIcon } from "./Icons";

type TemplatesViewProps = {
  initialTemplates: Template[];
};

const EMPTY_FORM = {
  name: "",
  description: "",
  instructions: "",
  is_default: false,
};

export function TemplatesView({ initialTemplates }: TemplatesViewProps) {
  const router = useRouter();
  const [templates, setTemplates] = useState<Template[]>(initialTemplates);
  const [editingId, setEditingId] = useState<string | "new" | null>(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  function startNew() {
    setError(null);
    setForm({
      ...EMPTY_FORM,
      is_default: templates.length === 0,
    });
    setEditingId("new");
  }

  function startEdit(template: Template) {
    setError(null);
    setForm({
      name: template.name,
      description: template.description ?? "",
      instructions: template.instructions,
      is_default: template.is_default,
    });
    setEditingId(template.id);
  }

  async function handleSave(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const trimmedName = form.name.trim();
    if (!trimmedName) return;

    setSaving(true);
    setError(null);

    try {
      const supabase = createClient();

      // Clear any existing default before setting a new one (partial unique index).
      if (form.is_default) {
        let clearQuery = supabase
          .from("templates")
          .update({ is_default: false })
          .eq("is_default", true);
        if (editingId && editingId !== "new") {
          clearQuery = clearQuery.neq("id", editingId);
        }
        const { error: clearError } = await clearQuery;
        if (clearError) {
          setError(clearError.message);
          return;
        }
      }

      if (editingId === "new") {
        const { data, error: insertError } = await supabase
          .from("templates")
          .insert({
            name: trimmedName,
            description: form.description.trim() || null,
            instructions: form.instructions.trim(),
            is_default: form.is_default,
          })
          .select("*")
          .single();

        if (insertError) {
          setError(insertError.message);
          return;
        }

        const created = data as Template;
        setTemplates((prev) =>
          [
            ...prev.map((t) =>
              created.is_default ? { ...t, is_default: false } : t,
            ),
            created,
          ].sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name)),
        );
      } else if (editingId) {
        const { data, error: updateError } = await supabase
          .from("templates")
          .update({
            name: trimmedName,
            description: form.description.trim() || null,
            instructions: form.instructions.trim(),
            is_default: form.is_default,
          })
          .eq("id", editingId)
          .select("*")
          .single();

        if (updateError) {
          setError(updateError.message);
          return;
        }

        const updated = data as Template;
        setTemplates((prev) =>
          prev
            .map((t) => {
              if (t.id === updated.id) return updated;
              return updated.is_default ? { ...t, is_default: false } : t;
            })
            .sort((a, b) => Number(b.is_default) - Number(a.is_default) || a.name.localeCompare(b.name)),
        );
      }

      setEditingId(null);
      setForm(EMPTY_FORM);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not save template.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete(template: Template) {
    const ok = window.confirm(`Delete template "${template.name}"?`);
    if (!ok) return;

    setDeletingId(template.id);
    setError(null);

    try {
      const supabase = createClient();
      const { error: deleteError } = await supabase
        .from("templates")
        .delete()
        .eq("id", template.id);

      if (deleteError) {
        setError(deleteError.message);
        return;
      }

      setTemplates((prev) => prev.filter((t) => t.id !== template.id));
      if (editingId === template.id) {
        setEditingId(null);
        setForm(EMPTY_FORM);
      }
      router.refresh();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not delete template.",
      );
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Templates</h1>
          <p className="mt-0.5 text-sm text-[var(--fg-muted)]">
            Reusable note structures used when generating notes with Gemini.
          </p>
        </div>

        <button
          type="button"
          onClick={startNew}
          className="inline-flex min-h-11 items-center gap-1.5 rounded-xl bg-[var(--accent)] px-3.5 text-sm font-medium text-[var(--accent-fg)] transition-colors hover:bg-[var(--accent-hover)]"
        >
          <PlusIcon className="h-4 w-4" />
          <span>New template</span>
        </button>
      </header>

      {error && (
        <p
          role="alert"
          className="rounded-xl bg-[var(--danger-soft)] px-4 py-3 text-sm text-[var(--danger)]"
        >
          {error}
        </p>
      )}

      {editingId && (
        <form
          onSubmit={handleSave}
          className="space-y-4 rounded-2xl border bg-[var(--surface)] p-5"
        >
          <h2 className="text-base font-semibold">
            {editingId === "new" ? "New template" : "Edit template"}
          </h2>

          <div>
            <label
              htmlFor="template-name"
              className="mb-1.5 block text-sm font-medium"
            >
              Name
            </label>
            <input
              id="template-name"
              type="text"
              required
              placeholder="Structured lecture notes"
              value={form.name}
              onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
              className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label
              htmlFor="template-description"
              className="mb-1.5 block text-sm font-medium"
            >
              Short description{" "}
              <span className="font-normal text-[var(--fg-muted)]">
                (optional)
              </span>
            </label>
            <input
              id="template-description"
              type="text"
              placeholder="Key concepts, definitions, and review questions"
              value={form.description}
              onChange={(e) =>
                setForm((f) => ({ ...f, description: e.target.value }))
              }
              className="min-h-11 w-full rounded-xl border bg-[var(--bg)] px-3.5 text-base outline-none focus:border-[var(--accent)]"
            />
          </div>

          <div>
            <label
              htmlFor="template-instructions"
              className="mb-1.5 block text-sm font-medium"
            >
              Instructions
            </label>
            <textarea
              id="template-instructions"
              rows={5}
              placeholder="Summarize in concise sections: Overview, Key Concepts, Examples, and 3 Exam Checkpoints."
              value={form.instructions}
              onChange={(e) =>
                setForm((f) => ({ ...f, instructions: e.target.value }))
              }
              className="w-full rounded-xl border bg-[var(--bg)] px-3.5 py-2.5 text-base leading-relaxed outline-none focus:border-[var(--accent)]"
            />
          </div>

          <label className="flex min-h-11 cursor-pointer items-center gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={form.is_default}
              onChange={(e) =>
                setForm((f) => ({ ...f, is_default: e.target.checked }))
              }
              className="h-4 w-4 accent-[var(--accent)]"
            />
            <span>Use as default template</span>
          </label>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => {
                setEditingId(null);
                setForm(EMPTY_FORM);
              }}
              className="min-h-11 rounded-xl px-4 text-sm font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving || !form.name.trim()}
              className="min-h-11 rounded-xl bg-[var(--accent)] px-4 text-sm font-medium text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] disabled:opacity-50"
            >
              {saving ? "Saving..." : "Save template"}
            </button>
          </div>
        </form>
      )}

      {templates.length === 0 && !editingId ? (
        <div className="rounded-2xl border bg-[var(--surface)] px-5 py-10 text-center">
          <p className="text-sm text-[var(--fg-muted)]">
            No templates yet. Create one to control how lecture notes are
            formatted.
          </p>
        </div>
      ) : (
        <ul className="space-y-3">
          {templates.map((template) => (
            <li
              key={template.id}
              className="rounded-2xl border bg-[var(--surface)] p-5"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold">{template.name}</h2>
                    {template.is_default && (
                      <span className="rounded-md bg-[var(--accent-soft)] px-2 py-0.5 text-xs font-medium text-[var(--accent)]">
                        Default
                      </span>
                    )}
                  </div>
                  {template.description && (
                    <p className="mt-1 text-sm text-[var(--fg-muted)]">
                      {template.description}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <button
                    type="button"
                    onClick={() => startEdit(template)}
                    className="min-h-10 rounded-lg px-3 text-sm font-medium text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
                  >
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${template.name}`}
                    disabled={deletingId === template.id}
                    onClick={() => handleDelete(template)}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-lg text-[var(--fg-muted)] hover:bg-[var(--danger-soft)] hover:text-[var(--danger)] disabled:opacity-50"
                  >
                    <TrashIcon className="h-4 w-4" />
                  </button>
                </div>
              </div>

              {template.instructions && (
                <p className="mt-3 whitespace-pre-wrap rounded-xl bg-[var(--surface-subtle)] px-3.5 py-2.5 text-xs leading-relaxed text-[var(--fg-muted)]">
                  {template.instructions}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
