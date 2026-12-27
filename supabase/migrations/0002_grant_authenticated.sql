-- Grant authenticated users table permissions (RLS still enforces per-user row access).
grant usage on schema public to authenticated;

grant select, insert, update, delete on table public.courses to authenticated;
grant select, insert, update, delete on table public.templates to authenticated;
grant select, insert, update, delete on table public.lectures to authenticated;
grant select, insert, update, delete on table public.segments to authenticated;
grant select, insert, update, delete on table public.transcripts to authenticated;
grant select, insert, update, delete on table public.notes to authenticated;
