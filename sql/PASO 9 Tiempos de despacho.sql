-- =====================================================================
-- PASO 9 · Logística medida en la remisión
-- Hora en que cada referencia llegó al 100 %, botones de inicio y
-- finalización de despacho, entrega directa (sin conductor) y vista de tiempos.
-- Requiere el PASO 8. Péguelo completo en Supabase → SQL Editor → Run.
-- =====================================================================

alter table remision add column if not exists entrega_a text;                 -- quién recibe físicamente (ej. METALMAD)
alter table remision add column if not exists entrega_directa boolean not null default false;  -- sin conductor (ej. Thamara)
alter table remision add column if not exists inicio_despacho timestamptz;
alter table remision add column if not exists inicio_por uuid references perfiles;
alter table remision add column if not exists inicio_obs text;
alter table remision add column if not exists fin_despacho timestamptz;
alter table remision add column if not exists fin_por uuid references perfiles;
alter table remision add column if not exists fin_obs text;
alter table remision_linea add column if not exists completado timestamptz;     -- hora en que la referencia quedó al 100 %

-- hora del 100 % de una línea = el último movimiento de sus piezas
create or replace function public.hora_completa(p_linea int) returns timestamptz
language sql stable security definer set search_path = public as $$
  select max(coalesce(a.actualizado, g.ult))
  from alistamiento a
  left join lateral (select max(momento) ult from alistamiento_log where alist_id = a.alist_id) g on true
  where a.linea_id = p_linea
$$;
update remision_linea set completado = public.hora_completa(linea_id) where completado is null;

drop function if exists public.crear_remision(date, text, int[], text, text, text, text, text);
create or replace function public.crear_remision(
  p_fecha date, p_cliente text, p_lineas int[],
  p_transportadora text, p_placa text, p_conductor text, p_cedula text, p_observaciones text,
  p_entrega_a text default null, p_entrega_directa boolean default false)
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

  select valor::int into v_num from parametro where clave = 'remision_siguiente' for update;
  select coalesce(valor, '') into v_pref from parametro where clave = 'remision_prefijo';
  v_num := greatest(coalesce(v_num, 1), coalesce((select max(numero) + 1 from remision), 1));
  v_cod := v_pref || v_num;
  update parametro set valor = (v_num + 1)::text where clave = 'remision_siguiente';

  insert into remision (numero, codigo, fecha, cliente, transportadora, placa, conductor, cedula, observaciones, entrega_a, entrega_directa)
  values (v_num, v_cod, p_fecha, p_cliente,
          case when p_entrega_directa then null else nullif(trim(p_transportadora), '') end,
          case when p_entrega_directa then null else upper(nullif(trim(p_placa), '')) end,
          case when p_entrega_directa then null else nullif(trim(p_conductor), '') end,
          case when p_entrega_directa then null else nullif(trim(p_cedula), '') end,
          nullif(trim(p_observaciones), ''), nullif(trim(p_entrega_a), ''), coalesce(p_entrega_directa, false))
  returning remision.remision_id into v_id;
  insert into remision_linea (remision_id, linea_id, completado)
  select v_id, x, public.hora_completa(x) from unnest(p_lineas) x;
  return query select v_id, v_cod;
end $$;

-- Botones INICIO y FIN de despacho
create or replace function public.marcar_despacho(p_id int, p_evento text, p_obs text default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare r remision; v_ahora timestamptz := now();
begin
  if not public.rol_en(array['PLANEACION','ALISTADOR']) then raise exception 'Su rol no puede marcar el despacho'; end if;
  select * into r from remision where remision_id = p_id for update;
  if r.remision_id is null then raise exception 'La remisión no existe'; end if;
  if r.anulada then raise exception 'La remisión está anulada'; end if;
  if upper(p_evento) = 'INICIO' then
    if r.inicio_despacho is not null then raise exception 'El despacho ya se inició a las %', to_char(r.inicio_despacho at time zone 'America/Bogota', 'HH12:MI AM'); end if;
    update remision set inicio_despacho = v_ahora, inicio_por = auth.uid(), inicio_obs = nullif(trim(p_obs), '') where remision_id = p_id;
  elsif upper(p_evento) = 'FIN' then
    if r.inicio_despacho is null then raise exception 'Primero marque el inicio de despacho'; end if;
    if r.fin_despacho is not null then raise exception 'El despacho ya se finalizó a las %', to_char(r.fin_despacho at time zone 'America/Bogota', 'HH12:MI AM'); end if;
    update remision set fin_despacho = v_ahora, fin_por = auth.uid(), fin_obs = nullif(trim(p_obs), '') where remision_id = p_id;
  else
    raise exception 'Evento no válido';
  end if;
  return v_ahora;
end $$;

-- Corregir una marca equivocada (solo planeación / administración)
create or replace function public.deshacer_despacho(p_id int, p_evento text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION']) then raise exception 'Solo planeación o administración puede corregir los tiempos'; end if;
  if upper(p_evento) = 'FIN' then
    update remision set fin_despacho = null, fin_por = null, fin_obs = null where remision_id = p_id;
  else
    update remision set inicio_despacho = null, inicio_por = null, inicio_obs = null, fin_despacho = null, fin_por = null, fin_obs = null where remision_id = p_id;
  end if;
end $$;

-- Tiempos por remisión (minutos): espera = del último 100 % al inicio; cargue = inicio a fin
create or replace view v_tiempos_despacho with (security_invoker = true) as
select r.remision_id, r.codigo, r.fecha, r.cliente, r.entrega_a, r.entrega_directa, r.placa, r.conductor,
       count(rl.linea_id) items, max(rl.completado) completo_100, r.creado remision_creada,
       r.inicio_despacho, r.fin_despacho,
       round(extract(epoch from r.inicio_despacho - max(rl.completado)) / 60) espera_min,
       round(extract(epoch from r.fin_despacho - r.inicio_despacho) / 60) cargue_min,
       round(extract(epoch from r.fin_despacho - max(rl.completado)) / 60) total_min
from remision r left join remision_linea rl using (remision_id)
where not r.anulada
group by r.remision_id;

grant select on v_tiempos_despacho to authenticated;
grant execute on function public.crear_remision, public.marcar_despacho, public.deshacer_despacho, public.hora_completa to authenticated;
