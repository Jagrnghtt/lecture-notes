"use client";

import Link from "./AppLink";
import { usePathname } from "next/navigation";
import {
  BrandMark,
  LibraryIcon,
  MicIcon,
  SettingsIcon,
  TemplateIcon,
} from "./Icons";

const NAV_ITEMS = [
  { href: "/", label: "Library", icon: LibraryIcon, match: (p: string) => p === "/" || p.startsWith("/lectures") },
  { href: "/record", label: "Record", icon: MicIcon, match: (p: string) => p.startsWith("/record") },
  { href: "/templates", label: "Templates", icon: TemplateIcon, match: (p: string) => p.startsWith("/templates") },
  { href: "/settings", label: "Settings", icon: SettingsIcon, match: (p: string) => p.startsWith("/settings") },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  return (
    <div className="min-h-dvh bg-[var(--bg)] text-[var(--fg)] md:flex">
      {/* Desktop side rail */}
      <aside className="hidden md:sticky md:top-0 md:h-dvh md:flex md:w-60 md:shrink-0 md:flex-col md:border-r md:bg-[var(--surface)] md:px-4 md:py-6">
        <Link
          href="/"
          className="mb-8 flex items-center gap-3 px-2 text-base font-semibold tracking-tight"
        >
          <BrandMark className="h-7 w-7 shrink-0" />
          <span>LectureNotes</span>
        </Link>

        <nav aria-label="Main navigation" className="flex flex-1 flex-col gap-1">
          {NAV_ITEMS.map(({ href, label, icon: Icon, match }) => {
            const active = match(pathname);
            return (
              <Link
                key={href}
                href={href}
                prefetch={href === "/" ? null : true}
                aria-current={active ? "page" : undefined}
                className={`${href==="/settings"?"mt-auto":""} flex min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors ${
                  active
                    ? "bg-[var(--accent-soft)] text-[var(--accent)]"
                    : "text-[var(--fg-muted)] hover:bg-[var(--surface-subtle)] hover:text-[var(--fg)]"
                }`}
              >
                <Icon className="h-5 w-5 shrink-0" />
                <span>{label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      {/* Main content */}
      <main className="safe-pt min-w-0 flex-1 pb-24 md:pb-12">
        <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6 md:py-10">
          {children}
        </div>
      </main>

      {/* Mobile bottom tab bar */}
      <nav
        aria-label="Main navigation"
        className="safe-pb fixed inset-x-0 bottom-0 z-30 border-t bg-[var(--surface)]/95 backdrop-blur-md md:hidden"
      >
        <ul className="mx-auto grid max-w-md grid-cols-4 px-2 pt-1.5">
          {NAV_ITEMS.map(({ href, label, icon: Icon, match }) => {
            const active = match(pathname);
            return (
              <li key={href}>
                <Link
                  href={href}
                  prefetch={href === "/" ? null : true}
                  aria-current={active ? "page" : undefined}
                  className={`flex min-h-12 flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-medium transition-colors ${
                    active ? "text-[var(--accent)]" : "text-[var(--fg-muted)]"
                  }`}
                >
                  <Icon className="h-5 w-5" />
                  <span>{label}</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>
    </div>
  );
}
