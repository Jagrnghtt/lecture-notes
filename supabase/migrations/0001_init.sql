-- LectureNotes initial schema, Row Level Security, and private audio bucket
-- Run in Supabase Dashboard -> SQL Editor (or via `supabase db push`).

create extension if not exists pgcrypto;

-- Shared trigger to keep updated_at current
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table if not exists public.courses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  code text,
  glossary text[] not null default '{}'::text[],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists courses_user_id_idx on public.courses (user_id);

drop trigger if exists courses_set_updated_at on public.courses;
create trigger courses_set_updated_at
  before update on public.courses
  for each row execute function public.set_updated_at();

create table if not exists public.templates (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  name text not null check (char_length(trim(name)) > 0),
  description text,
  instructions text not null default '',
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists templates_user_id_idx on public.templates (user_id);
create unique index if not exists templates_one_default_per_user_idx
  on public.templates (user_id)
  where is_default = true;

drop trigger if exists templates_set_updated_at on public.templates;
create trigger templates_set_updated_at
  before update on public.templates
  for each row execute function public.set_updated_at();

create table if not exists public.lectures (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  course_id uuid references public.courses(id) on delete set null,
  template_id uuid references public.templates(id) on delete set null,
  title text not null check (char_length(trim(title)) > 0),
  recorded_at timestamptz not null default now(),
  duration_seconds integer not null default 0 check (duration_seconds >= 0),
  status text not null default 'draft' check (
    status in ('draft', 'recording', 'uploading', 'transcribing', 'generating', 'ready', 'failed')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists lectures_user_recorded_idx
  on public.lectures (user_id, recorded_at desc);
create index if not exists lectures_course_id_idx on public.lectures (course_id);

drop trigger if exists lectures_set_updated_at on public.lectures;
create trigger lectures_set_updated_at
  before update on public.lectures
  for each row execute function public.set_updated_at();

create table if not exists public.segments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  segment_index integer not null check (segment_index >= 0),
  storage_path text not null,
  mime_type text not null,
  duration_ms integer not null default 0 check (duration_ms >= 0),
  size_bytes bigint not null default 0 check (size_bytes >= 0),
  status text not null default 'pending' check (
    status in ('pending', 'uploaded', 'transcribed', 'failed')
  ),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (lecture_id, segment_index)
);

create index if not exists segments_lecture_idx
  on public.segments (lecture_id, segment_index);
create index if not exists segments_user_id_idx on public.segments (user_id);

drop trigger if exists segments_set_updated_at on public.segments;
create trigger segments_set_updated_at
  before update on public.segments
  for each row execute function public.set_updated_at();

create table if not exists public.transcripts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  segment_id uuid references public.segments(id) on delete cascade,
  text text not null default '',
  words jsonb not null default '[]'::jsonb,
  model text not null default 'gemini-transcribe-1',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists transcripts_lecture_id_idx on public.transcripts (lecture_id);
create index if not exists transcripts_segment_id_idx on public.transcripts (segment_id);
create index if not exists transcripts_user_id_idx on public.transcripts (user_id);

drop trigger if exists transcripts_set_updated_at on public.transcripts;
create trigger transcripts_set_updated_at
  before update on public.transcripts
  for each row execute function public.set_updated_at();

create table if not exists public.notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  lecture_id uuid not null references public.lectures(id) on delete cascade,
  template_id uuid references public.templates(id) on delete set null,
  title text not null check (char_length(trim(title)) > 0),
  content_md text not null default '',
  model text not null default 'gemini-3.5-flash-lite',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists notes_lecture_id_idx on public.notes (lecture_id);
create index if not exists notes_user_id_idx on public.notes (user_id);

drop trigger if exists notes_set_updated_at on public.notes;
create trigger notes_set_updated_at
  before update on public.notes
  for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security (every table)
-- ---------------------------------------------------------------------------

alter table public.courses enable row level security;
alter table public.templates enable row level security;
alter table public.lectures enable row level security;
alter table public.segments enable row level security;
alter table public.transcripts enable row level security;
alter table public.notes enable row level security;

-- courses
drop policy if exists "courses_select_own" on public.courses;
create policy "courses_select_own" on public.courses
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "courses_insert_own" on public.courses;
create policy "courses_insert_own" on public.courses
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "courses_update_own" on public.courses;
create policy "courses_update_own" on public.courses
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "courses_delete_own" on public.courses;
create policy "courses_delete_own" on public.courses
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- templates
drop policy if exists "templates_select_own" on public.templates;
create policy "templates_select_own" on public.templates
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "templates_insert_own" on public.templates;
create policy "templates_insert_own" on public.templates
  for insert to authenticated
  with check ((select auth.uid()) = user_id);

drop policy if exists "templates_update_own" on public.templates;
create policy "templates_update_own" on public.templates
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

drop policy if exists "templates_delete_own" on public.templates;
create policy "templates_delete_own" on public.templates
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- lectures
drop policy if exists "lectures_select_own" on public.lectures;
create policy "lectures_select_own" on public.lectures
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "lectures_insert_own" on public.lectures;
create policy "lectures_insert_own" on public.lectures
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and (
      course_id is null
      or exists (
        select 1 from public.courses c
        where c.id = course_id and c.user_id = (select auth.uid())
      )
    )
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "lectures_update_own" on public.lectures;
create policy "lectures_update_own" on public.lectures
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and (
      course_id is null
      or exists (
        select 1 from public.courses c
        where c.id = course_id and c.user_id = (select auth.uid())
      )
    )
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "lectures_delete_own" on public.lectures;
create policy "lectures_delete_own" on public.lectures
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- segments
drop policy if exists "segments_select_own" on public.segments;
create policy "segments_select_own" on public.segments
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "segments_insert_own" on public.segments;
create policy "segments_insert_own" on public.segments
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
  );

drop policy if exists "segments_update_own" on public.segments;
create policy "segments_update_own" on public.segments
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
  );

drop policy if exists "segments_delete_own" on public.segments;
create policy "segments_delete_own" on public.segments
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- transcripts
drop policy if exists "transcripts_select_own" on public.transcripts;
create policy "transcripts_select_own" on public.transcripts
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "transcripts_insert_own" on public.transcripts;
create policy "transcripts_insert_own" on public.transcripts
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

drop policy if exists "transcripts_update_own" on public.transcripts;
create policy "transcripts_update_own" on public.transcripts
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

drop policy if exists "transcripts_delete_own" on public.transcripts;
create policy "transcripts_delete_own" on public.transcripts
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- notes
drop policy if exists "notes_select_own" on public.notes;
create policy "notes_select_own" on public.notes
  for select to authenticated
  using ((select auth.uid()) = user_id);

drop policy if exists "notes_insert_own" on public.notes;
create policy "notes_insert_own" on public.notes
  for insert to authenticated
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "notes_update_own" on public.notes;
create policy "notes_update_own" on public.notes
  for update to authenticated
  using ((select auth.uid()) = user_id)
  with check (
    (select auth.uid()) = user_id
    and exists (
      select 1 from public.lectures l
      where l.id = lecture_id and l.user_id = (select auth.uid())
    )
    and (
      template_id is null
      or exists (
        select 1 from public.templates t
        where t.id = template_id and t.user_id = (select auth.uid())
      )
    )
  );

drop policy if exists "notes_delete_own" on public.notes;
create policy "notes_delete_own" on public.notes
  for delete to authenticated
  using ((select auth.uid()) = user_id);

-- ---------------------------------------------------------------------------
-- Private audio storage bucket + RLS (objects stored under {user_id}/...)
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'audio',
  'audio',
  false,
  104857600,
  array['audio/mp4', 'audio/x-m4a', 'audio/webm', 'audio/ogg', 'audio/wav', 'audio/mpeg']
)
on conflict (id) do update
set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "audio_select_own" on storage.objects;
create policy "audio_select_own" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "audio_insert_own" on storage.objects;
create policy "audio_insert_own" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "audio_update_own" on storage.objects;
create policy "audio_update_own" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  )
  with check (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );

drop policy if exists "audio_delete_own" on storage.objects;
create policy "audio_delete_own" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'audio'
    and (storage.foldername(name))[1] = (select auth.uid())::text
  );
