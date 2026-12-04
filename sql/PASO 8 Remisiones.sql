-- =====================================================================
-- PASO 8 · Remisiones de despacho
-- Una remisión por cliente y día con las referencias que estén al 100 %.
-- Consecutivo propio de la app, datos de transporte y anulación.
-- Péguelo completo en Supabase → SQL Editor → Run.
-- =====================================================================

-- Parámetros del consecutivo (los edita Administración)
create table if not exists parametro (
  clave text primary key,
  valor text
);
insert into parametro (clave, valor) values
  ('remision_prefijo', ''),
  ('remision_siguiente', '2026623')   -- la última en papel fue REM 2026622; ajústelo en Configuración
on conflict (clave) do nothing;

create table if not exists remision (
  remision_id serial primary key,
  numero int not null unique,
  codigo text not null unique,               -- prefijo + número, ej. 2026623
  fecha date not null,                       -- fecha del plan de despacho
  cliente text not null,
  transportadora text,
  placa text,
  conductor text,
  cedula text,
  observaciones text,
  anulada boolean not null default false,
  motivo_anulacion text,
  creado_por uuid default auth.uid() references perfiles,
  creado timestamptz not null default now()
);

create table if not exists remision_linea (
  remision_id int not null references remision on delete cascade,
  linea_id int not null references plan_linea on delete cascade,
  primary key (remision_id, linea_id)
);
create index if not exists remlin_linea on remision_linea(linea_id);

alter table parametro enable row level security;
alter table remision enable row level security;
alter table remision_linea enable row level security;

drop policy if exists leer on parametro;
create policy leer on parametro for select to authenticated using (public.mi_rol() is not null);
drop policy if exists escribir on parametro;
create policy escribir on parametro for all to authenticated using (public.mi_rol() = 'ADMIN') with check (public.mi_rol() = 'ADMIN');

drop policy if exists leer on remision;
create policy leer on remision for select to authenticated using (public.mi_rol() is not null);
drop policy if exists leer on remision_linea;
create policy leer on remision_linea for select to authenticated using (public.mi_rol() is not null);
-- remision y remision_linea solo se escriben por las funciones de abajo

-- Crear la remisión: toma el consecutivo, valida que todo esté al 100 % y sin remisión previa
create or replace function public.crear_remision(
  p_fecha date, p_cliente text, p_lineas int[],
  p_transportadora text, p_placa text, p_conductor text, p_cedula text, p_observaciones text)
returns table (remision_id int, codigo text)
language plpgsql security definer set search_path = public as $$
declare v_num int; v_pref text; v_id int; v_cod text; v_malas text;
begin
  if not public.rol_en(array['PLANEACION','ALISTADOR']) then
    raise exception 'Su rol no puede generar remisiones';
  end if;
  if p_lineas is null or array_length(p_lineas, 1) is null then
    raise exception 'Escoja al menos una referencia';
  end if;
  select string_agg(v.referencia, ', ') into v_malas
    from v_avance_linea v where v.linea_id = any(p_lineas) and v.estado <> 'COMPLETA';
  if v_malas is not null then raise exception 'Estas referencias no están al 100%%: %', v_malas; end if;
  select string_agg(v.referencia || ' (' || r.codigo || ')', ', ') into v_malas
    from remision_linea rl join remision r using (remision_id) join v_avance_linea v on v.linea_id = rl.linea_id
   where rl.linea_id = any(p_lineas) and not r.anulada;
  if v_malas is not null then raise exception 'Ya tienen remisión: %', v_malas; end if;

  -- consecutivo con bloqueo para que dos personas no saquen el mismo número
  select valor::int into v_num from parametro where clave = 'remision_siguiente' for update;
  select coalesce(valor, '') into v_pref from parametro where clave = 'remision_prefijo';
  v_num := greatest(coalesce(v_num, 1), coalesce((select max(numero) + 1 from remision), 1));
  v_cod := v_pref || v_num;
  update parametro set valor = (v_num + 1)::text where clave = 'remision_siguiente';

  insert into remision (numero, codigo, fecha, cliente, transportadora, placa, conductor, cedula, observaciones)
  values (v_num, v_cod, p_fecha, p_cliente, nullif(trim(p_transportadora), ''), upper(nullif(trim(p_placa), '')),
          nullif(trim(p_conductor), ''), nullif(trim(p_cedula), ''), nullif(trim(p_observaciones), ''))
  returning remision.remision_id into v_id;
  insert into remision_linea (remision_id, linea_id) select v_id, unnest(p_lineas);
  return query select v_id, v_cod;
end $$;

-- Anular (el número queda usado y la remisión sigue en el historial, marcada ANULADA)
create or replace function public.anular_remision(p_id int, p_motivo text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION']) then raise exception 'Solo planeación o administración puede anular remisiones'; end if;
  if coalesce(trim(p_motivo), '') = '' then raise exception 'Escriba el motivo de la anulación'; end if;
  update remision set anulada = true, motivo_anulacion = p_motivo where remision_id = p_id;
end $$;

-- Corregir datos de transporte u observaciones de una remisión ya hecha
create or replace function public.editar_remision(p_id int, p_transportadora text, p_placa text, p_conductor text, p_cedula text, p_observaciones text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','ALISTADOR']) then raise exception 'Su rol no puede editar remisiones'; end if;
  update remision set transportadora = nullif(trim(p_transportadora), ''), placa = upper(nullif(trim(p_placa), '')),
         conductor = nullif(trim(p_conductor), ''), cedula = nullif(trim(p_cedula), ''), observaciones = nullif(trim(p_observaciones), '')
   where remision_id = p_id and not anulada;
end $$;

grant select on parametro, remision, remision_linea to authenticated;
grant insert, update on parametro to authenticated;
grant execute on function public.crear_remision, public.anular_remision, public.editar_remision to authenticated;
