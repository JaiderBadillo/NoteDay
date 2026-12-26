-- NoteDay: notas, imágenes privadas y permisos. Ejecutar una vez en el SQL Editor de Supabase.
begin;

create table public.notes (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  body text not null default '',
  image_path text check (image_path like user_id::text || '/%'),
  conflict_of uuid,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  -- user_id en la clave: nadie puede ocupar el id de la nota de otra persona.
  primary key (user_id, id)
);

alter table public.notes enable row level security;
revoke all on public.notes from anon, authenticated;
grant select, insert, update on public.notes to authenticated;

create policy "Leer mis notas" on public.notes for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Crear mis notas" on public.notes for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Editar mis notas" on public.notes for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter publication supabase_realtime add table public.notes;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('note-images', 'note-images', false, 5242880, array['image/jpeg']);

create policy "Subir mis imagenes" on storage.objects for insert to authenticated
  with check (bucket_id = 'note-images' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "Leer mis imagenes" on storage.objects for select to authenticated
  using (bucket_id = 'note-images' and (storage.foldername(name))[1] = (select auth.uid())::text);

commit;
