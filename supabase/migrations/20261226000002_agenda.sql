-- Tareas, clasificaciones, rutinas y avisos. Ejecutar una vez, después de 20261226000001_folders.sql.
-- Solo añade tablas nuevas: no toca las notas ni las carpetas.
begin;

create table public.categories (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  name text not null,
  color smallint not null check (color between 0 and 6),
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Las fechas y horas son las del reloj de la persona, sin zona horaria.
create table public.tasks (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  title text not null,
  due_date date,
  start_time text check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  -- Sin claves foráneas: una tarea puede llegar antes que su clasificación o su nota.
  category_id uuid,
  note_id uuid,
  done_at timestamptz,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.routines (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  title text not null,
  category_id uuid,
  start_time text check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  repeat text not null check (repeat in ('daily', 'weekly', 'monthly')),
  -- Un bit por día: lunes 1, martes 2, miércoles 4... domingo 64.
  weekdays smallint not null default 0 check (weekdays between 0 and 127),
  starts_on date not null,
  ends_on date,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.routine_days (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  routine_id uuid not null,
  day date not null,
  done_at timestamptz,
  skipped boolean not null default false,
  moved_to date,
  start_time text check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.settings (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  notices boolean not null default true,
  today boolean not null default true,
  today_at text not null default '08:00' check (today_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  tomorrow boolean not null default true,
  tomorrow_at text not null default '19:00' check (tomorrow_at ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  windows boolean not null default true,
  android boolean not null default true,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Cada persona solo puede leer, crear y editar lo suyo. Nadie borra filas: se marcan.
do $$
declare t text;
begin
  foreach t in array array['categories', 'tasks', 'routines', 'routine_days', 'settings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('create policy "Leer lo mio" on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t);
    execute format('create policy "Crear lo mio" on public.%I for insert to authenticated with check ((select auth.uid()) = user_id)', t);
    execute format('create policy "Editar lo mio" on public.%I for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id)', t);
    execute format('alter publication supabase_realtime add table public.%I', t);
  end loop;
end $$;

commit;
