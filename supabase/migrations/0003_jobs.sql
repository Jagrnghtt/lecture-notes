-- Background job queue for transcription (and future notes generation)
-- Also hardens public.set_updated_at() with an explicit empty search_path.

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.jobs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  segment_id uuid references public.segments(id) on delete cascade,
  kind text not null check (kind in ('transcribe', 'notes')),
  status text not null default 'queued' check (
    status in ('queued', 'running', 'done', 'failed')
  ),
  run_after timestamptz not null default now(),
  attempts integer not null default 0 check (attempts >= 0),
  max_attempts integer not null default 5 check (max_attempts >= 1),
  last_error text,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists jobs_user_status_run_after_idx
  on public.jobs (user_id, status, run_after);

create index if not exists jobs_lecture_created_idx
  on public.jobs (lecture_id, created_at desc);

create unique index if not exists jobs_active_segment_kind_idx
  on public.jobs (segment_id, kind)
  where segment_id is not null and status in ('queued', 'running');

create unique index if not exists transcripts_segment_unique_idx
  on public.transcripts (segment_id)
  where segment_id is not null;

drop trigger if exists jobs_set_updated_at on public.jobs;
create trigger jobs_set_updated_at
  before update on public.jobs
  for each row execute function public.set_updated_at();

alter table public.jobs enable row level security;

drop policy if exists "jobs_select_own" on public.jobs;
create policy "jobs_select_own" on public.jobs
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "jobs_insert_own" on public.jobs;
create policy "jobs_insert_own" on public.jobs
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
    and (
      segment_id is null
      or exists (
        select 1 from public.segments s
        where s.id = segment_id
          and s.lecture_id = lecture_id
          and s.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "jobs_update_own" on public.jobs;
create policy "jobs_update_own" on public.jobs
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
    and (
      segment_id is null
      or exists (
        select 1 from public.segments s
        where s.id = segment_id
          and s.lecture_id = lecture_id
          and s.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "jobs_delete_own" on public.jobs;
create policy "jobs_delete_own" on public.jobs
  for delete to authenticated
  using ((select auth.uid()) = user_id);

grant select, insert, update, delete on table public.jobs to authenticated;
