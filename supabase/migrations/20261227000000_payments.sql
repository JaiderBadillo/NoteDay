-- Pagos que se repiten: el arriendo, los servicios, el sueldo. Ejecutar una vez, después de 20261226000003_money.sql.
-- Solo añade dos tablas nuevas: no toca las notas, las tareas ni los movimientos.
begin;

create table public.payments (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  title text not null,
  kind text not null check (kind in ('gasto', 'ingreso')),
  -- Pesos enteros. Si varía, el último valor.
  amount bigint not null check (amount > 0 and amount < 1000000000000000),
  varies boolean not null default false,
  -- Sin claves foráneas: un pago puede llegar antes que su cuenta o su categoría.
  account_id uuid not null,
  category_id uuid,
  repeat text not null check (repeat in ('semanal', 'quincenal', 'mensual', 'anual')),
  -- La primera fecha. Las demás se cuentan desde esta, y así un día 31 vuelve al 31.
  starts_on date not null,
  notice boolean not null default true,
  deleted_at timestamptz,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Las fechas que se saltaron. Las que se registraron son movimientos, con este mismo id.
create table public.payment_days (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  id uuid not null,
  payment_id uuid not null,
  day date not null,
  skipped boolean not null default false,
  rev bigint not null default 1,
  created_at timestamptz not null default now(),
  primary key (user_id, id)
);

-- Cada persona solo puede leer, crear y editar lo suyo. Nadie borra filas: se marcan.
do $$
declare t text;
begin
  foreach t in array array['payments', 'payment_days'] loop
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
