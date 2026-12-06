-- =====================================================================
-- PASO 13 · Fecha y hora del reclamo y de la llegada de las piezas
-- - Cada devolución guarda la FECHA Y HORA en que el cliente informa
--   y la FECHA Y HORA en que el cliente envía / llegan las piezas a CWP.
-- - Las 24 HORAS HÁBILES para resolver (lunes a sábado; no cuentan los
--   domingos) se cuentan desde que llegan las piezas a CWP. Mientras no
--   lleguen, la devolución queda "ESPERANDO PIEZAS" y el reloj no corre.
-- - La resolución también guarda fecha y hora.
-- - Todo queda en el historial y en el reporte de calidad.
-- Requiere los PASOS 11 y 12. Se puede correr más de una vez. Supabase → SQL Editor → Run.
-- =====================================================================
begin;

alter table devolucion add column if not exists reclamo_momento timestamptz;      -- cuándo informó el cliente
alter table devolucion add column if not exists piezas_recibidas timestamptz;     -- cuándo llegaron las piezas a CWP
alter table devolucion add column if not exists piezas_recibidas_por uuid references perfiles;
alter table devolucion add column if not exists piezas_nota text;
alter table devolucion add column if not exists resolucion_momento timestamptz;   -- cuándo se resolvió (fecha y hora)
update devolucion set reclamo_momento = (fecha_reclamo + time '12:00') at time zone 'America/Bogota' where reclamo_momento is null;
update devolucion set resolucion_momento = (fecha_resolucion + time '12:00') at time zone 'America/Bogota' where resolucion_momento is null and fecha_resolucion is not null;

-- horas hábiles entre dos momentos: horas corridas menos las de los domingos (hora Colombia)
create or replace function public.horas_habiles(p_desde timestamptz, p_hasta timestamptz) returns numeric
language sql stable as $$
  select case when p_desde is null or p_hasta is null or p_hasta <= p_desde then case when p_desde is null or p_hasta is null then null else 0 end
  else round((extract(epoch from p_hasta - p_desde)
    - coalesce((select sum(extract(epoch from least(p_hasta, (d + 1) at time zone 'America/Bogota') - greatest(p_desde, d at time zone 'America/Bogota')))
                from generate_series((p_desde at time zone 'America/Bogota')::date, (p_hasta at time zone 'America/Bogota')::date, interval '1 day') g(d0)
                cross join lateral (select g.d0::date d) x
                where extract(isodow from x.d) = 7), 0)) / 3600, 1) end
$$;

-- resolver con fecha y hora
drop function if exists public.resolver_devolucion(int, int, date);
create or replace function public.resolver_devolucion(p_id int, p_entregadas int, p_momento timestamptz) returns void
language plpgsql security definer set search_path = public as $$
declare d devolucion;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION']) then raise exception 'Su rol no puede resolver devoluciones'; end if;
  select * into d from devolucion where devolucion_id = p_id;
  if d.decision <> 'ACEPTADA' then raise exception 'Solo se resuelven devoluciones aceptadas'; end if;
  if d.accion is null or d.zona_falla_id is null then raise exception 'Antes registre la operación que falló y si es reproceso o reemplazo'; end if;
  if p_momento is not null and p_momento > now() + interval '5 minutes' then raise exception 'La fecha y hora no puede ser futura'; end if;
  if p_momento is not null and p_momento < coalesce(d.piezas_recibidas, d.reclamo_momento) then raise exception 'La resolución no puede ser antes de la llegada de las piezas'; end if;
  update devolucion set cant_entregada = p_entregadas, resolucion_momento = p_momento,
         fecha_resolucion = (p_momento at time zone 'America/Bogota')::date,
         resuelto_por = case when p_momento is null then null else auth.uid() end
   where devolucion_id = p_id;
end $$;

drop function if exists public.crear_devolucion(int, int, int, text, int, date, int, text);
create or replace function public.crear_devolucion(p_remision int, p_linea int, p_pieza int, p_pieza_texto text, p_cantidad int,
  p_momento timestamptz, p_causal int, p_descripcion text, p_piezas timestamptz default null) returns int
language plpgsql security definer set search_path = public as $$
declare v int; m timestamptz := coalesce(p_momento, now());
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación registra devoluciones'; end if;
  if not exists (select 1 from remision_linea where remision_id = p_remision and linea_id = p_linea) then raise exception 'Ese ítem no está en la remisión'; end if;
  if p_pieza is null and coalesce(trim(p_pieza_texto), '') = '' then raise exception 'Escoja la pieza'; end if;
  if m > now() + interval '5 minutes' then raise exception 'La fecha y hora del reclamo no puede ser futura'; end if;
  if p_piezas is not null and p_piezas < m then raise exception 'Las piezas no pueden llegar antes del reclamo'; end if;
  insert into devolucion (remision_id, linea_id, pieza_id, pieza_texto, cantidad, fecha_reclamo, reclamo_momento, causal_id, descripcion,
                          piezas_recibidas, piezas_recibidas_por)
  values (p_remision, p_linea, p_pieza, nullif(trim(p_pieza_texto), ''), p_cantidad, (m at time zone 'America/Bogota')::date, m, p_causal,
          nullif(trim(p_descripcion), ''), p_piezas, case when p_piezas is null then null else auth.uid() end)
  returning devolucion_id into v;
  return v;
end $$;

-- llegada de las piezas devueltas (se puede marcar varias medidas a la vez)
create or replace function public.recibir_piezas_devolucion(p_ids int[], p_momento timestamptz, p_nota text default null) returns void
language plpgsql security definer set search_path = public as $$
declare m timestamptz := coalesce(p_momento, now());
begin
  if not public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION']) then raise exception 'Su rol no puede registrar la llegada de piezas'; end if;
  if m > now() + interval '5 minutes' then raise exception 'La fecha y hora no puede ser futura'; end if;
  if exists (select 1 from devolucion where devolucion_id = any(p_ids) and m < reclamo_momento) then raise exception 'Las piezas no pueden llegar antes del reclamo'; end if;
  update devolucion set piezas_recibidas = m, piezas_recibidas_por = auth.uid(), piezas_nota = nullif(trim(p_nota), '')
   where devolucion_id = any(p_ids);
end $$;

-- historial: el registro muestra la hora del reclamo y se anota la llegada de piezas
create or replace function public.tg_hist_devolucion_piezas() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_p text;
begin
  select coalesce(p.nombre, new.pieza_texto) || coalesce(' (' || p.parte || ')', '') into v_p from (select 1) x left join pieza p on p.pieza_id = new.pieza_id;
  if tg_op = 'INSERT' then
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id, 'Cliente informó la devolución',
      v_p || ' × ' || new.cantidad || ' · informó el ' || to_char(new.reclamo_momento at time zone 'America/Bogota', 'DD/MM/YYYY HH12:MI AM'));
    if new.piezas_recibidas is null then return new; end if;
  elsif new.piezas_recibidas is not distinct from old.piezas_recibidas then
    return new;
  end if;
  perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id,
    case when new.piezas_recibidas is null then 'Llegada de piezas borrada' else 'Piezas devueltas llegaron a CWP' end,
    concat_ws(' · ', v_p || ' × ' || new.cantidad,
      to_char(new.piezas_recibidas at time zone 'America/Bogota', 'DD/MM/YYYY HH12:MI AM'),
      case when new.piezas_recibidas is not null then round(extract(epoch from new.piezas_recibidas - new.reclamo_momento) / 3600, 1) || ' h después del reclamo' end,
      new.piezas_nota));
  return new;
end $$;
drop trigger if exists hist_devolucion_piezas on devolucion;
create trigger hist_devolucion_piezas after insert or update of piezas_recibidas on devolucion for each row execute function public.tg_hist_devolucion_piezas();

drop view if exists v_devoluciones;
create view v_devoluciones with (security_invoker = true) as
with tot as (select referencia_id, sum(cantidad) pzas_kit from pieza group by referencia_id),
base as (  -- kits del despacho original (si la remisión salió de una recepción parcial, se toma la original)
  select d.devolucion_id,
         case when r.origen_id is not null then coalesce(rlo.kits, pl.kits) else coalesce(rl.kits, pl.kits) end kd
  from devolucion d join remision r on r.remision_id = d.remision_id join plan_linea pl on pl.linea_id = d.linea_id
  left join remision_linea rl on rl.remision_id = d.remision_id and rl.linea_id = d.linea_id
  left join remision_linea rlo on rlo.remision_id = r.origen_id and rlo.linea_id = d.linea_id)
select d.devolucion_id, d.remision_id, r.codigo remision, r.cliente, coalesce(r.entrega_a, r.cliente) empresa, r.fecha fecha_entrega,
       b.kd kits_despachados, pl.linea_id, pl.op, ref.referencia_id, ref.codigo codigo_kit, ref.nombre referencia,
       p.parte zona_parte, coalesce(p.nombre, d.pieza_texto) pieza,
       case when p.pieza_id is null then null else concat_ws(' × ', trim(to_char(p.largo, 'FM9999990.0')), trim(to_char(p.ancho, 'FM9999990.0')), trim(to_char(p.espesor, 'FM9999990.0'))) end medida,
       p.cantidad cant_kit, t.pzas_kit total_pzas_kit,
       d.fecha_reclamo, d.fecha_reclamo - r.fecha dias_hasta_reclamo,
       zf.nombre proceso, c.nombre causal, d.cantidad cant_devolucion,
       b.kd * t.pzas_kit total_pzas_lote,
       round(d.cantidad / nullif(b.kd * t.pzas_kit, 0), 6) pct_pzas,
       d.cant_entregada, d.fecha_resolucion,
       public.dias_habiles(d.fecha_reclamo, d.fecha_resolucion) dias_habiles_resolucion,
       case when d.decision = 'NO ACEPTADA' then 'NO ACEPTADA'
            when d.resolucion_momento is not null then case when public.horas_habiles(coalesce(d.piezas_recibidas, d.reclamo_momento), d.resolucion_momento) <= 24 then 'RESUELTA' else 'RESUELTA (VENCIDA)' end
            when d.piezas_recibidas is null then 'ESPERANDO PIEZAS'
            when public.horas_habiles(d.piezas_recibidas, now()) > 24 then 'VENCIDA'
            else 'PENDIENTE' end estado,
       ceil(d.cantidad / nullif(p.cantidad, 0))::int productos_afectados,
       round(ceil(d.cantidad / nullif(p.cantidad, 0)) / nullif(b.kd, 0), 6) pct_productos,
       d.decision, d.revision_nota, d.descripcion, d.accion,
       ofa.nombre operario_falla, zr.nombre zona_reproceso, ore.nombre operario_reproceso, d.creado,
       d.reclamo_momento, d.piezas_recibidas, d.piezas_nota,
       round(extract(epoch from d.piezas_recibidas - d.reclamo_momento) / 3600, 1) horas_hasta_piezas,
       d.resolucion_momento,
       public.horas_habiles(coalesce(d.piezas_recibidas, d.reclamo_momento), coalesce(d.resolucion_momento, case when d.decision <> 'NO ACEPTADA' and d.piezas_recibidas is not null then now() end)) horas_habiles,
       case when d.piezas_recibidas is not null and d.resolucion_momento is null and d.decision <> 'NO ACEPTADA'
            then public.horas_habiles(d.piezas_recibidas, now()) end horas_corriendo
from devolucion d
join base b on b.devolucion_id = d.devolucion_id
join remision r on r.remision_id = d.remision_id
join plan_linea pl on pl.linea_id = d.linea_id
join referencia ref on ref.referencia_id = pl.referencia_id
left join tot t on t.referencia_id = ref.referencia_id
left join pieza p on p.pieza_id = d.pieza_id
left join causal c on c.causal_id = d.causal_id
left join zona zf on zf.zona_id = d.zona_falla_id
left join zona zr on zr.zona_id = d.zona_reproceso_id
left join operario ofa on ofa.operario_id = d.operario_falla_id
left join operario ore on ore.operario_id = d.operario_reproceso_id;


grant select on v_devoluciones to authenticated;

-- historial de la resolución con hora y horas hábiles
create or replace function public.tg_hist_resolucion() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_p text;
begin
  if new.resolucion_momento is not distinct from old.resolucion_momento or new.resolucion_momento is null then return new; end if;
  select coalesce(p.nombre, new.pieza_texto) || coalesce(' (' || p.parte || ')', '') into v_p from (select 1) x left join pieza p on p.pieza_id = new.pieza_id;
  perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id, 'Resolución con hora',
    concat_ws(' · ', v_p, to_char(new.resolucion_momento at time zone 'America/Bogota', 'DD/MM/YYYY HH12:MI AM'),
      public.horas_habiles(coalesce(new.piezas_recibidas, new.reclamo_momento), new.resolucion_momento) || ' h hábiles desde la llegada de las piezas'));
  return new;
end $$;
drop trigger if exists hist_resolucion on devolucion;
create trigger hist_resolucion after update of resolucion_momento on devolucion for each row execute function public.tg_hist_resolucion();
grant execute on function public.crear_devolucion(int, int, int, text, int, timestamptz, int, text, timestamptz), public.recibir_piezas_devolucion,
  public.resolver_devolucion(int, int, timestamptz), public.horas_habiles to authenticated;
commit;
select 'Paso 13 aplicado: fecha y hora del reclamo y de la llegada de piezas' as resultado;
