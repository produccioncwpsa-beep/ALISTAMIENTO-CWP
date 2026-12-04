-- =====================================================================
-- PASO 10 · Rol DESPACHO (Esteban), paquetes por ítem y OC de Jamar
-- - DESPACHO genera, imprime y corrige remisiones y registra la OC.
-- - El ALISTADOR despacha físicamente: marca inicio y finalización.
-- - DESPACHO también recibe la alerta cuando una referencia llega al 100 %.
-- Requiere los PASOS 7, 8 y 9. Péguelo completo en Supabase → SQL Editor → Run.
-- =====================================================================

alter table perfiles drop constraint if exists perfiles_rol_check;
alter table perfiles add constraint perfiles_rol_check
  check (rol in ('ADMIN','PLANEACION','ALISTADOR','DESPACHO','PRODUCCION','CONSULTA'));

alter table remision add column if not exists oc text;                -- orden de compra de Jamar (llega después)
alter table remision add column if not exists oc_registrada timestamptz;
alter table remision add column if not exists oc_por uuid references perfiles;
alter table remision_linea add column if not exists paquetes int check (paquetes is null or paquetes >= 0);

-- Alertas de 100 %: también para despacho
drop policy if exists leer on aviso;
create policy leer on aviso for select to authenticated using (public.rol_en(array['PLANEACION','DESPACHO']));

drop function if exists public.crear_remision(date, text, int[], text, text, text, text, text, text, boolean);
create or replace function public.crear_remision(
  p_fecha date, p_cliente text, p_lineas int[],
  p_transportadora text, p_placa text, p_conductor text, p_cedula text, p_observaciones text,
  p_entrega_a text default null, p_entrega_directa boolean default false, p_paquetes int[] default null)
returns table (remision_id int, codigo text)
language plpgsql security definer set search_path = public as $$
declare v_num int; v_pref text; v_id int; v_cod text; v_malas text;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then
    raise exception 'Solo despacho o planeación puede generar remisiones';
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
  insert into remision_linea (remision_id, linea_id, completado, paquetes)
  select v_id, x.l, public.hora_completa(x.l), p_paquetes[x.i]
  from unnest(p_lineas) with ordinality x(l, i);
  return query select v_id, v_cod;
end $$;

create or replace function public.editar_remision(p_id int, p_transportadora text, p_placa text, p_conductor text, p_cedula text, p_observaciones text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación puede editar remisiones'; end if;
  update remision set transportadora = nullif(trim(p_transportadora), ''), placa = upper(nullif(trim(p_placa), '')),
         conductor = nullif(trim(p_conductor), ''), cedula = nullif(trim(p_cedula), ''), observaciones = nullif(trim(p_observaciones), '')
   where remision_id = p_id and not anulada;
end $$;

-- Paquetes de una línea (se pueden corregir mientras no haya finalizado el despacho)
create or replace function public.paquetes_remision(p_id int, p_linea int, p_paquetes int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación puede cambiar paquetes'; end if;
  update remision_linea set paquetes = p_paquetes where remision_id = p_id and linea_id = p_linea;
end $$;

-- Inicio y fin: los marca quien despacha físicamente (alistador), o despacho/planeación como respaldo
create or replace function public.marcar_despacho(p_id int, p_evento text, p_obs text default null) returns timestamptz
language plpgsql security definer set search_path = public as $$
declare r remision; v_ahora timestamptz := now();
begin
  if not public.rol_en(array['PLANEACION','ALISTADOR','DESPACHO']) then raise exception 'Su rol no puede marcar el despacho'; end if;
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

-- OC de Jamar (llega después de la remisión)
create or replace function public.registrar_oc(p_id int, p_oc text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación puede registrar la OC'; end if;
  update remision set oc = nullif(trim(p_oc), ''),
         oc_registrada = case when nullif(trim(p_oc), '') is null then null else now() end,
         oc_por = case when nullif(trim(p_oc), '') is null then null else auth.uid() end
   where remision_id = p_id and not anulada;
end $$;

create or replace view v_tiempos_despacho with (security_invoker = true) as
select r.remision_id, r.codigo, r.fecha, r.cliente, r.entrega_a, r.entrega_directa, r.placa, r.conductor,
       count(rl.linea_id) items, max(rl.completado) completo_100, r.creado remision_creada,
       r.inicio_despacho, r.fin_despacho,
       round(extract(epoch from r.inicio_despacho - max(rl.completado)) / 60) espera_min,
       round(extract(epoch from r.fin_despacho - r.inicio_despacho) / 60) cargue_min,
       round(extract(epoch from r.fin_despacho - max(rl.completado)) / 60) total_min,
       r.oc, r.oc_registrada, sum(rl.paquetes) paquetes
from remision r left join remision_linea rl using (remision_id)
where not r.anulada
group by r.remision_id;

grant select on v_tiempos_despacho to authenticated;
grant execute on function public.crear_remision, public.editar_remision, public.paquetes_remision,
  public.marcar_despacho, public.registrar_oc to authenticated;
