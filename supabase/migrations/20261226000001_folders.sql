-- Carpetas, títulos y papelera. Ejecutar una vez, después de 20261226000000_init.sql.
-- Solo añade: no borra ni cambia ninguna nota.
begin;

alter table public.notes
  add column title text not null default '',
  add column folder_id uuid,
  add column trashed_at timestamptz;

create table public.folders (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  name text not null,
  -- Sin clave foránea: una subcarpeta puede llegar antes que su carpeta.
  parent_id uuid,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

alter table public.folders enable row level security;
revoke all on public.folders from anon, authenticated;
grant select, insert, update on public.folders to authenticated;

create policy "Leer mis carpetas" on public.folders for select to authenticated
  using ((select auth.uid()) = user_id);
create policy "Crear mis carpetas" on public.folders for insert to authenticated
  with check ((select auth.uid()) = user_id);
create policy "Editar mis carpetas" on public.folders for update to authenticated
  using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

alter publication supabase_realtime add table public.folders;

commit;
