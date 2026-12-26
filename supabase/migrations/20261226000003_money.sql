-- Dinero: cuentas, categorías con límite y movimientos. Ejecutar una vez, después de 20261226000002_agenda.sql.
-- Solo añade tablas nuevas: no toca las notas ni las tareas.
begin;

-- Todos los valores son pesos enteros.
create table public.accounts (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  name text not null,
  opening bigint not null default 0 check (abs(opening) < 1000000000000000),
  archived_at timestamptz,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

create table public.money_categories (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  name text not null,
  kind text not null check (kind in ('gasto', 'ingreso')),
  color smallint not null check (color between 0 and 6),
  monthly_limit bigint check (monthly_limit > 0 and monthly_limit < 1000000000000000),
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Un traslado es una sola fila con sus dos cuentas: nunca llega a medias.
create table public.movements (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  kind text not null check (kind in ('gasto', 'ingreso', 'traslado', 'ajuste')),
  day date not null,
  detail text not null default '',
  -- Siempre positivo, salvo en un ajuste, que puede restar.
  amount bigint not null check (abs(amount) < 1000000000000000 and (amount > 0 or (kind = 'ajuste' and amount < 0))),
  -- Sin claves foráneas: un movimiento puede llegar antes que su cuenta o su categoría.
  account_id uuid not null,
  to_account_id uuid check (to_account_id <> account_id),
  category_id uuid,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id),
  check ((kind = 'traslado') = (to_account_id is not null)),
  check (kind in ('gasto', 'ingreso') or category_id is null)
);

-- Cada persona solo puede leer, crear y editar lo suyo. Nadie borra filas: se marcan.
do $$
declare t text;
begin
  foreach t in array array['accounts', 'money_categories', 'movements'] loop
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
