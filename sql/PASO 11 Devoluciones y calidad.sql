-- =====================================================================
-- PASO 11 · Recepción parcial, devoluciones y calidad
-- - Recepción de la remisión: si el cliente recibe menos kits, la remisión
--   se reemplaza por dos: una con lo recibido (firmada) y otra con lo
--   pendiente, que no se firma hasta resolver la devolución.
-- - Devoluciones de piezas: causal, revisión contra la carta (se acepta o
--   no), operación y operario que falló, reproceso o reemplazo, quién lo
--   hace, piezas entregadas y fecha de resolución (meta: 1 día hábil).
-- - Vista para los reportes de calidad y de cumplimiento.
-- Requiere la actualización completa (pasos 5 a 10).
-- Se puede correr más de una vez. Supabase → SQL Editor → Run.
-- =====================================================================
begin;

-- ---------- catálogos ----------
create table if not exists causal (
  causal_id serial primary key,
  nombre text not null unique,
  activa boolean not null default true
);
insert into causal (nombre) values ('Chapilla'), ('Torcedura'), ('Despostillado'), ('Corcho'), ('Madera rajada'),
  ('Medidas'), ('Mancha humedad'), ('Perforación errada'), ('Pieza faltante'), ('Golpe / rayón'), ('Otra')
on conflict (nombre) do nothing;

create table if not exists operario (
  operario_id serial primary key,
  nombre text not null unique,
  zona_id int references zona,           -- operación habitual (opcional)
  activo boolean not null default true
);

-- operaciones del reporte de calidad que no estaban como zona
insert into zona (nombre, orden, activa) values ('Hiladora', 11, true), ('Sin fin', 12, true)
on conflict (nombre) do nothing;

-- ---------- remisión: estado de recepción y cantidad por ítem ----------
alter table remision add column if not exists estado text not null default 'EMITIDA';
alter table remision drop constraint if exists remision_estado_check;
alter table remision add constraint remision_estado_check check (estado in ('EMITIDA','RECIBIDA','PENDIENTE'));
alter table remision add column if not exists origen_id int references remision;      -- remisión de la que salió (recepción parcial)
alter table remision add column if not exists recibida timestamptz;
alter table remision add column if not exists recibida_por uuid references perfiles;
alter table remision add column if not exists recibe_nombre text;                       -- quién firmó el recibo
alter table remision_linea add column if not exists kits int check (kits is null or kits > 0);  -- vacío = los kits de la línea del plan

-- ---------- devoluciones ----------
create table if not exists devolucion (
  devolucion_id serial primary key,
  remision_id int not null references remision,
  linea_id int not null references plan_linea,
  pieza_id int references pieza,                 -- pieza de la carta
  pieza_texto text,                              -- si la pieza no está en la carta
  cantidad int not null check (cantidad > 0),    -- piezas devueltas
  fecha_reclamo date not null default (now() at time zone 'America/Bogota')::date,
  causal_id int references causal,
  descripcion text,
  -- revisión contra la carta
  decision text not null default 'PENDIENTE' check (decision in ('PENDIENTE','ACEPTADA','NO ACEPTADA')),
  revision_nota text,
  revisado_por uuid references perfiles,
  revisado timestamptz,
  -- responsables (si se acepta)
  zona_falla_id int references zona,             -- operación que falló
  operario_falla_id int references operario,     -- operario que falló
  accion text check (accion in ('REPROCESO','REEMPLAZO')),
  zona_reproceso_id int references zona,         -- dónde se reprocesa / vuelve a fabricar
  operario_reproceso_id int references operario, -- quién hace el reproceso
  -- resolución
  cant_entregada int check (cant_entregada is null or cant_entregada >= 0),
  fecha_resolucion date,
  resuelto_por uuid references perfiles,
  creado_por uuid default auth.uid() references perfiles,
  creado timestamptz not null default now()
);
create index if not exists devolucion_rem on devolucion(remision_id);

alter table causal enable row level security;
alter table operario enable row level security;
alter table devolucion enable row level security;
drop policy if exists leer on causal;   create policy leer on causal for select to authenticated using (public.mi_rol() is not null);
drop policy if exists leer on operario; create policy leer on operario for select to authenticated using (public.mi_rol() is not null);
drop policy if exists leer on devolucion; create policy leer on devolucion for select to authenticated using (public.mi_rol() is not null);
drop policy if exists escribir on causal;   create policy escribir on causal for all to authenticated using (public.rol_en(array['PLANEACION'])) with check (public.rol_en(array['PLANEACION']));
drop policy if exists escribir on operario; create policy escribir on operario for all to authenticated using (public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION'])) with check (public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION']));
grant select on causal, operario, devolucion to authenticated;
grant insert, update on causal, operario to authenticated;
grant usage on all sequences in schema public to authenticated;

-- días hábiles entre dos fechas (lunes a sábado), igual que NETWORKDAYS.INTL(…,"0000001")-1
create or replace function public.dias_habiles(p_desde date, p_hasta date) returns int
language sql immutable as $$
  select case when p_desde is null or p_hasta is null then null
              else (select count(*)::int from generate_series(p_desde, p_hasta, interval '1 day') d where extract(isodow from d) <> 7) - 1 end
$$;

-- ---------- recepción de la remisión ----------
-- p_recibidos: [{"linea_id": 12, "kits": 18}, ...]  (kits recibidos a conformidad por ítem)
create or replace function public.recibir_remision(p_id int, p_recibidos jsonb, p_recibe text default null)
returns table (recibida_id int, recibida_codigo text, pendiente_id int, pendiente_codigo text)
language plpgsql security definer set search_path = public as $$
declare r remision; v_pref text; v_num int; v_a int; v_b int; v_ca text; v_cb text; v_parcial boolean;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación registra la recepción'; end if;
  select * into r from remision where remision_id = p_id for update;
  if r.remision_id is null or r.anulada then raise exception 'La remisión no existe o está anulada'; end if;
  if r.estado <> 'EMITIDA' then raise exception 'La remisión ya tiene registrada la recepción (%).', r.estado; end if;

  create temp table _rec on commit drop as
  select rl.linea_id, coalesce(rl.kits, pl.kits) despachados,
         least(greatest(coalesce((select (x->>'kits')::int from jsonb_array_elements(p_recibidos) x where (x->>'linea_id')::int = rl.linea_id), coalesce(rl.kits, pl.kits)), 0), coalesce(rl.kits, pl.kits)) recibidos,
         rl.completado
  from remision_linea rl join plan_linea pl using (linea_id) where rl.remision_id = p_id;
  select bool_or(recibidos < despachados) into v_parcial from _rec;

  if not v_parcial then
    update remision set estado = 'RECIBIDA', recibida = now(), recibida_por = auth.uid(), recibe_nombre = nullif(trim(p_recibe), '') where remision_id = p_id;
    return query select p_id, r.codigo, null::int, null::text;
    return;
  end if;

  -- recepción parcial: se anula la original y salen dos remisiones nuevas
  select coalesce(valor, '') into v_pref from parametro where clave = 'remision_prefijo';
  select valor::int into v_num from parametro where clave = 'remision_siguiente' for update;
  v_num := greatest(coalesce(v_num, 1), coalesce((select max(numero) + 1 from remision), 1));

  if exists (select 1 from _rec where recibidos > 0) then
    v_ca := v_pref || v_num;
    insert into remision (numero, codigo, fecha, cliente, entrega_a, entrega_directa, transportadora, placa, conductor, cedula,
                          inicio_despacho, inicio_por, inicio_obs, fin_despacho, fin_por, fin_obs, oc, oc_registrada, oc_por,
                          estado, origen_id, recibida, recibida_por, recibe_nombre)
    values (v_num, v_ca, r.fecha, r.cliente, r.entrega_a, r.entrega_directa, r.transportadora, r.placa, r.conductor, r.cedula,
            r.inicio_despacho, r.inicio_por, r.inicio_obs, r.fin_despacho, r.fin_por, r.fin_obs, r.oc, r.oc_registrada, r.oc_por,
            'RECIBIDA', p_id, now(), auth.uid(), nullif(trim(p_recibe), ''))
    returning remision.remision_id into v_a;
    insert into remision_linea (remision_id, linea_id, completado, kits)
    select v_a, linea_id, completado, recibidos from _rec where recibidos > 0;
    v_num := v_num + 1;
  end if;

  v_cb := v_pref || v_num;
  insert into remision (numero, codigo, fecha, cliente, entrega_a, entrega_directa, transportadora, placa, conductor, cedula,
                        inicio_despacho, inicio_por, inicio_obs, fin_despacho, fin_por, fin_obs, oc, estado, origen_id)
  values (v_num, v_cb, r.fecha, r.cliente, r.entrega_a, r.entrega_directa, r.transportadora, r.placa, r.conductor, r.cedula,
          r.inicio_despacho, r.inicio_por, r.inicio_obs, r.fin_despacho, r.fin_por, r.fin_obs, null, 'PENDIENTE', p_id)
  returning remision.remision_id into v_b;
  insert into remision_linea (remision_id, linea_id, completado, kits)
  select v_b, linea_id, completado, despachados - recibidos from _rec where recibidos < despachados;
  update parametro set valor = (v_num + 1)::text where clave = 'remision_siguiente';

  update remision set anulada = true,
         motivo_anulacion = 'Recepción parcial: reemplazada por ' || coalesce('REM ' || v_ca || ' (recibida) y ', '') || 'REM ' || v_cb || ' (pendiente por devolución)'
   where remision_id = p_id;
  -- las devoluciones ya registradas sobre la original pasan a la pendiente
  update devolucion set remision_id = v_b where remision_id = p_id;
  return query select v_a, v_ca, v_b, v_cb;
end $$;

-- firmar la remisión pendiente cuando se resuelven sus devoluciones
create or replace function public.firmar_pendiente(p_id int, p_recibe text default null) returns void
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación'; end if;
  select count(*) into n from devolucion where remision_id = p_id and (decision = 'PENDIENTE' or (decision = 'ACEPTADA' and fecha_resolucion is null));
  if n > 0 then raise exception 'Todavía hay % devolución(es) sin resolver en esta remisión', n; end if;
  update remision set estado = 'RECIBIDA', recibida = now(), recibida_por = auth.uid(), recibe_nombre = nullif(trim(p_recibe), '')
   where remision_id = p_id and estado = 'PENDIENTE' and not anulada;
end $$;

-- ---------- devoluciones ----------
create or replace function public.crear_devolucion(p_remision int, p_linea int, p_pieza int, p_pieza_texto text, p_cantidad int,
  p_fecha date, p_causal int, p_descripcion text) returns int
language plpgsql security definer set search_path = public as $$
declare v int;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación registra devoluciones'; end if;
  if not exists (select 1 from remision_linea where remision_id = p_remision and linea_id = p_linea) then raise exception 'Ese ítem no está en la remisión'; end if;
  if p_pieza is null and coalesce(trim(p_pieza_texto), '') = '' then raise exception 'Escoja la pieza'; end if;
  insert into devolucion (remision_id, linea_id, pieza_id, pieza_texto, cantidad, fecha_reclamo, causal_id, descripcion)
  values (p_remision, p_linea, p_pieza, nullif(trim(p_pieza_texto), ''), p_cantidad, coalesce(p_fecha, (now() at time zone 'America/Bogota')::date), p_causal, nullif(trim(p_descripcion), ''))
  returning devolucion_id into v;
  return v;
end $$;

-- revisión contra la carta: se acepta o no se acepta
create or replace function public.revisar_devolucion(p_id int, p_decision text, p_nota text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación revisa devoluciones'; end if;
  if p_decision not in ('ACEPTADA','NO ACEPTADA','PENDIENTE') then raise exception 'Decisión no válida'; end if;
  if p_decision = 'NO ACEPTADA' and coalesce(trim(p_nota), '') = '' then raise exception 'Escriba por qué no se acepta (la pieza cumple la carta…)'; end if;
  update devolucion set decision = p_decision, revision_nota = nullif(trim(p_nota), ''),
         revisado_por = case when p_decision = 'PENDIENTE' then null else auth.uid() end,
         revisado = case when p_decision = 'PENDIENTE' then null else now() end,
         fecha_resolucion = case when p_decision = 'NO ACEPTADA' then coalesce(fecha_resolucion, (now() at time zone 'America/Bogota')::date) when p_decision = 'PENDIENTE' then null else fecha_resolucion end
   where devolucion_id = p_id;
end $$;

-- responsables y acción
create or replace function public.responsables_devolucion(p_id int, p_zona_falla int, p_operario_falla int, p_accion text,
  p_zona_reproceso int, p_operario_reproceso int) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION']) then raise exception 'Su rol no puede asignar responsables'; end if;
  update devolucion set zona_falla_id = p_zona_falla, operario_falla_id = p_operario_falla, accion = nullif(p_accion, ''),
         zona_reproceso_id = p_zona_reproceso, operario_reproceso_id = p_operario_reproceso
   where devolucion_id = p_id and decision = 'ACEPTADA';
end $$;

-- resolución: piezas entregadas y fecha
create or replace function public.resolver_devolucion(p_id int, p_entregadas int, p_fecha date) returns void
language plpgsql security definer set search_path = public as $$
declare d devolucion;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO','PRODUCCION']) then raise exception 'Su rol no puede resolver devoluciones'; end if;
  select * into d from devolucion where devolucion_id = p_id;
  if d.decision <> 'ACEPTADA' then raise exception 'Solo se resuelven devoluciones aceptadas'; end if;
  if d.accion is null or d.zona_falla_id is null then raise exception 'Antes registre la operación que falló y si es reproceso o reemplazo'; end if;
  update devolucion set cant_entregada = p_entregadas, fecha_resolucion = p_fecha, resuelto_por = case when p_fecha is null then null else auth.uid() end
   where devolucion_id = p_id;
end $$;

-- ---------- vista del reporte de calidad (mismas columnas del reporte actual) ----------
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
            when d.fecha_resolucion is not null then case when public.dias_habiles(d.fecha_reclamo, d.fecha_resolucion) <= 1 then 'RESUELTA' else 'RESUELTA (VENCIDA)' end
            when public.dias_habiles(d.fecha_reclamo, (now() at time zone 'America/Bogota')::date) > 1 then 'VENCIDA'
            else 'PENDIENTE' end estado,
       ceil(d.cantidad / nullif(p.cantidad, 0))::int productos_afectados,
       round(ceil(d.cantidad / nullif(p.cantidad, 0)) / nullif(b.kd, 0), 6) pct_productos,
       d.decision, d.revision_nota, d.descripcion, d.accion,
       ofa.nombre operario_falla, zr.nombre zona_reproceso, ore.nombre operario_reproceso, d.creado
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

-- ---------- vista del reporte de cumplimiento (una fila por ítem despachado) ----------
create or replace view v_cumplimiento with (security_invoker = true) as
with tot as (select referencia_id, sum(cantidad) pzas_kit from pieza group by referencia_id)
select r.remision_id, r.codigo remision, r.cliente, coalesce(r.entrega_a, r.cliente) empresa, r.estado, r.origen_id,
       ref.referencia_id, ref.codigo codigo_kit, ref.nombre producto, coalesce(rl.kits, pl.kits) cantidad,
       coalesce(rl.kits, pl.kits) * t.pzas_kit piezas,
       r.fecha despacho_programado,
       (coalesce(r.fin_despacho, r.inicio_despacho) at time zone 'America/Bogota')::date despacho_realizado,
       (coalesce(r.fin_despacho, r.inicio_despacho) at time zone 'America/Bogota')::date - r.fecha dif_dias,
       concat_ws(' · ', r.inicio_obs, r.fin_obs) observaciones, pl.op
from remision r
join remision_linea rl on rl.remision_id = r.remision_id
join plan_linea pl on pl.linea_id = rl.linea_id
join referencia ref on ref.referencia_id = pl.referencia_id
left join tot t on t.referencia_id = ref.referencia_id
where not r.anulada;

-- tiempos de despacho: si una remisión se partió en recibida + pendiente, el camión se cuenta una sola vez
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
  and not (r.estado = 'PENDIENTE' and r.origen_id is not null
           and exists (select 1 from remision s where s.origen_id = r.origen_id and s.remision_id <> r.remision_id and not s.anulada))
group by r.remision_id;

grant select on v_devoluciones, v_cumplimiento to authenticated;
grant execute on function public.dias_habiles, public.recibir_remision, public.firmar_pendiente, public.crear_devolucion,
  public.revisar_devolucion, public.responsables_devolucion, public.resolver_devolucion to authenticated;

commit;
select 'Paso 11 aplicado: recepción parcial, devoluciones y calidad' as resultado;
