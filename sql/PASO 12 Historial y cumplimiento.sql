-- =====================================================================
-- PASO 12 · Historial de todo, partir remisión y cumplimiento justo
-- - HISTORIAL: cada acción queda registrada con fecha, hora y usuario
--   (100 %, remisión generada, inicio/fin, recepción, partición, anulación,
--   OC, devoluciones: registro, revisión, responsables, resolución, y
--   retrasos causados por el cliente).
-- - La remisión del 100 % no se cambia: solo si la devolución se demora,
--   se PARTE la remisión dejando por fuera los kits afectados.
-- - Retraso por causa del cliente (no recoge / no recibe): no cuenta
--   como incumplimiento si el producto estaba listo a tiempo.
-- Requiere el PASO 11. Se puede correr más de una vez. Supabase → SQL Editor → Run.
-- =====================================================================
begin;

-- ---------------------------------------------------------------------
-- 1. Retraso por causa del cliente (por referencia del plan)
-- ---------------------------------------------------------------------
alter table plan_linea add column if not exists retraso_causa text;
alter table plan_linea drop constraint if exists plan_linea_retraso_check;
alter table plan_linea add constraint plan_linea_retraso_check
  check (retraso_causa is null or retraso_causa in ('CLIENTE NO RECOGE','CLIENTE NO RECIBE','OTRA CAUSA DEL CLIENTE'));
alter table plan_linea add column if not exists retraso_nota text;
alter table plan_linea add column if not exists retraso_por uuid references perfiles;
alter table plan_linea add column if not exists retraso_registro timestamptz;

create or replace function public.marcar_retraso(p_linea int, p_causa text, p_nota text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación'; end if;
  if nullif(p_causa, '') is not null and coalesce(trim(p_nota), '') = '' then raise exception 'Escriba el detalle (ej. el cliente no envió el camión)'; end if;
  update plan_linea set retraso_causa = nullif(p_causa, ''), retraso_nota = nullif(trim(p_nota), ''),
         retraso_por = case when nullif(p_causa, '') is null then null else auth.uid() end,
         retraso_registro = case when nullif(p_causa, '') is null then null else now() end
   where linea_id = p_linea;
end $$;

-- ---------------------------------------------------------------------
-- 2. Recepción y partición
--    Recibir: la remisión del 100 % se firma tal cual (aunque tenga devoluciones).
--    Partir: si una devolución se demora, se dejan por fuera los kits afectados.
-- ---------------------------------------------------------------------
create or replace function public.recibir_remision(p_id int, p_recibidos jsonb, p_recibe text default null)
returns table (recibida_id int, recibida_codigo text, pendiente_id int, pendiente_codigo text)
language plpgsql security definer set search_path = public as $$
declare r remision; v_pref text; v_num int; v_a int; v_b int; v_ca text; v_cb text; v_parcial boolean;
begin
  if not public.rol_en(array['PLANEACION','DESPACHO']) then raise exception 'Solo despacho o planeación'; end if;
  select * into r from remision where remision_id = p_id for update;
  if r.remision_id is null or r.anulada then raise exception 'La remisión no existe o está anulada'; end if;
  if r.estado = 'PENDIENTE' then raise exception 'Esta remisión ya es la parte pendiente: fírmela cuando se resuelva la devolución'; end if;

  drop table if exists _rec;
  create temp table _rec on commit drop as
  select rl.linea_id, coalesce(rl.kits, pl.kits) despachados,
         least(greatest(coalesce((select (x->>'kits')::int from jsonb_array_elements(p_recibidos) x where (x->>'linea_id')::int = rl.linea_id), coalesce(rl.kits, pl.kits)), 0), coalesce(rl.kits, pl.kits)) recibidos,
         rl.completado
  from remision_linea rl join plan_linea pl using (linea_id) where rl.remision_id = p_id;
  select bool_or(recibidos < despachados) into v_parcial from _rec;

  if not v_parcial then
    if r.estado = 'RECIBIDA' then raise exception 'La remisión ya está recibida'; end if;
    update remision set estado = 'RECIBIDA', recibida = now(), recibida_por = auth.uid(), recibe_nombre = nullif(trim(p_recibe), '') where remision_id = p_id;
    return query select p_id, r.codigo, null::int, null::text;
    return;
  end if;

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
            'RECIBIDA', p_id, now(), auth.uid(), coalesce(nullif(trim(p_recibe), ''), r.recibe_nombre))
    returning remision.remision_id into v_a;
    insert into remision_linea (remision_id, linea_id, completado, kits)
    select v_a, linea_id, completado, recibidos from _rec where recibidos > 0;
    v_num := v_num + 1;
  end if;

  v_cb := v_pref || v_num;
  insert into remision (numero, codigo, fecha, cliente, entrega_a, entrega_directa, transportadora, placa, conductor, cedula,
                        inicio_despacho, inicio_por, inicio_obs, fin_despacho, fin_por, fin_obs, estado, origen_id)
  values (v_num, v_cb, r.fecha, r.cliente, r.entrega_a, r.entrega_directa, r.transportadora, r.placa, r.conductor, r.cedula,
          r.inicio_despacho, r.inicio_por, r.inicio_obs, r.fin_despacho, r.fin_por, r.fin_obs, 'PENDIENTE', p_id)
  returning remision.remision_id into v_b;
  insert into remision_linea (remision_id, linea_id, completado, kits)
  select v_b, linea_id, completado, despachados - recibidos from _rec where recibidos < despachados;
  update parametro set valor = (v_num + 1)::text where clave = 'remision_siguiente';

  update remision set anulada = true,
         motivo_anulacion = 'Partida por devolución: ' || coalesce('REM ' || v_ca || ' (recibida) y ', '') || 'REM ' || v_cb || ' (pendiente por devolución)'
   where remision_id = p_id;
  -- devoluciones: las de los ítems que quedaron por fuera pasan a la pendiente; las demás, a la recibida
  update devolucion d set remision_id = case when exists (select 1 from _rec x where x.linea_id = d.linea_id and x.recibidos < x.despachados) or v_a is null then v_b else v_a end
   where d.remision_id = p_id;
  return query select v_a, v_ca, v_b, v_cb;
end $$;

-- ---------------------------------------------------------------------
-- 3. HISTORIAL
-- ---------------------------------------------------------------------
create table if not exists historial (
  hist_id bigserial primary key,
  momento timestamptz not null default now(),
  usuario uuid default auth.uid(),
  entidad text not null,             -- REMISION, DEVOLUCION, REFERENCIA
  entidad_id int,
  remision_id int,
  linea_id int,
  devolucion_id int,
  evento text not null,
  detalle text
);
create index if not exists historial_rem on historial(remision_id);
create index if not exists historial_lin on historial(linea_id);
create index if not exists historial_dev on historial(devolucion_id);
create index if not exists historial_mom on historial(momento desc);
alter table historial enable row level security;
drop policy if exists leer on historial;
create policy leer on historial for select to authenticated using (public.mi_rol() is not null);
grant select on historial to authenticated;

create or replace view v_historial with (security_invoker = true) as
select h.*, p.nombre usuario_nombre, r.codigo remision_codigo, coalesce(r.entrega_a, r.cliente) remision_cliente,
       ref.nombre referencia, d.fecha fecha_plan
from historial h
left join perfiles p on p.id = h.usuario
left join remision r on r.remision_id = h.remision_id
left join plan_linea pl on pl.linea_id = h.linea_id
left join referencia ref on ref.referencia_id = pl.referencia_id
left join plan_despacho d on d.plan_id = pl.plan_id;
grant select on v_historial to authenticated;

create or replace function public.h(p_entidad text, p_id int, p_rem int, p_lin int, p_dev int, p_evento text, p_detalle text) returns void
language sql security definer set search_path = public as $$
  insert into historial (entidad, entidad_id, remision_id, linea_id, devolucion_id, evento, detalle)
  values (p_entidad, p_id, p_rem, p_lin, p_dev, p_evento, nullif(p_detalle, ''));
$$;
revoke execute on function public.h(text, int, int, int, int, text, text) from public, anon, authenticated;

-- ---- remisión ----
create or replace function public.tg_hist_remision() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_or text;
begin
  if tg_op = 'INSERT' then
    select codigo into v_or from remision where remision_id = new.origen_id;
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null,
      case when new.origen_id is null then 'Remisión generada'
           when new.estado = 'PENDIENTE' then 'Remisión pendiente (partida de REM ' || v_or || ')'
           else 'Remisión con lo recibido (partida de REM ' || v_or || ')' end,
      concat_ws(' · ', 'REM ' || new.codigo, new.cliente || coalesce(' → ' || new.entrega_a, ''),
        case when new.entrega_directa then 'entrega directa' else nullif(concat_ws(' ', new.placa, new.conductor), '') end));
    return new;
  end if;
  if new.anulada and not old.anulada then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null, 'Remisión anulada', new.motivo_anulacion);
  end if;
  if new.estado is distinct from old.estado and new.estado = 'RECIBIDA' then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null, 'Recibida y firmada por el cliente', 'Recibió: ' || coalesce(new.recibe_nombre, 'sin nombre'));
  end if;
  if new.inicio_despacho is distinct from old.inicio_despacho then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null,
      case when new.inicio_despacho is null then 'Inicio de despacho borrado (corrección)' else 'Inicio de despacho' end, new.inicio_obs);
  end if;
  if new.fin_despacho is distinct from old.fin_despacho then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null,
      case when new.fin_despacho is null then 'Finalización de despacho borrada (corrección)' else 'Finalización de despacho' end, new.fin_obs);
  end if;
  if new.oc is distinct from old.oc and new.origen_id is not distinct from old.origen_id then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null,
      case when new.oc is null then 'OC borrada' when old.oc is null then 'OC de Jamar registrada' else 'OC de Jamar cambiada' end,
      coalesce(old.oc || ' → ', '') || coalesce(new.oc, '(sin OC)'));
  end if;
  if (new.transportadora, new.placa, new.conductor, new.cedula) is distinct from (old.transportadora, old.placa, old.conductor, old.cedula) and not new.anulada then
    perform public.h('REMISION', new.remision_id, new.remision_id, null, null, 'Datos de transporte corregidos',
      concat_ws(' · ', new.transportadora, new.placa, new.conductor, new.cedula));
  end if;
  return new;
end $$;
drop trigger if exists hist_remision on remision;
create trigger hist_remision after insert or update on remision for each row execute function public.tg_hist_remision();

-- ---- devolución ----
create or replace function public.tg_hist_devolucion() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_p text; v_c text; v_zf text; v_of text; v_zr text; v_or text; v_rem text;
begin
  select coalesce(p.nombre, new.pieza_texto) || coalesce(' (' || p.parte || ')', '') into v_p from (select 1) x left join pieza p on p.pieza_id = new.pieza_id;
  if tg_op = 'INSERT' then
    select nombre into v_c from causal where causal_id = new.causal_id;
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id, 'Devolución registrada',
      concat_ws(' · ', v_p || ' × ' || new.cantidad, v_c, 'reclamo ' || to_char(new.fecha_reclamo, 'DD/MM/YYYY'), new.descripcion));
    return new;
  end if;
  if new.decision is distinct from old.decision then
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id,
      case new.decision when 'ACEPTADA' then 'Revisada contra la carta: SE ACEPTA' when 'NO ACEPTADA' then 'Revisada contra la carta: NO SE ACEPTA' else 'Revisión reabierta' end,
      concat_ws(' · ', v_p || ' × ' || new.cantidad, new.revision_nota));
  end if;
  if (new.zona_falla_id, new.operario_falla_id, new.accion, new.zona_reproceso_id, new.operario_reproceso_id)
     is distinct from (old.zona_falla_id, old.operario_falla_id, old.accion, old.zona_reproceso_id, old.operario_reproceso_id) then
    select nombre into v_zf from zona where zona_id = new.zona_falla_id;
    select nombre into v_of from operario where operario_id = new.operario_falla_id;
    select nombre into v_zr from zona where zona_id = new.zona_reproceso_id;
    select nombre into v_or from operario where operario_id = new.operario_reproceso_id;
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id,
      case when old.accion is null then 'Responsables asignados' else 'Responsables corregidos' end,
      concat_ws(' · ', v_p, 'falló: ' || concat_ws(' / ', v_zf, v_of), new.accion, 'reprocesa: ' || nullif(concat_ws(' / ', v_zr, v_or), '')));
  end if;
  if new.fecha_resolucion is distinct from old.fecha_resolucion and new.decision = 'ACEPTADA' then
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id,
      case when new.fecha_resolucion is null then 'Resolución borrada' else 'Devolución resuelta' end,
      concat_ws(' · ', v_p, new.cant_entregada || ' pzas entregadas', to_char(new.fecha_resolucion, 'DD/MM/YYYY'),
        public.dias_habiles(new.fecha_reclamo, new.fecha_resolucion) || ' día(s) hábil(es)'));
  end if;
  if new.remision_id is distinct from old.remision_id then
    select codigo into v_rem from remision where remision_id = new.remision_id;
    perform public.h('DEVOLUCION', new.devolucion_id, new.remision_id, new.linea_id, new.devolucion_id, 'Devolución pasó a REM ' || v_rem, v_p);
  end if;
  return new;
end $$;
drop trigger if exists hist_devolucion on devolucion;
create trigger hist_devolucion after insert or update on devolucion for each row execute function public.tg_hist_devolucion();

-- ---- referencia del plan: 100 % y retraso del cliente ----
create or replace function public.tg_hist_aviso() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  perform public.h('REFERENCIA', new.linea_id, null, new.linea_id, null, 'Referencia al 100 %', new.mensaje);
  return new;
end $$;
drop trigger if exists hist_aviso on aviso;
create trigger hist_aviso after insert on aviso for each row execute function public.tg_hist_aviso();

create or replace function public.tg_hist_linea() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.retraso_causa is distinct from old.retraso_causa or new.retraso_nota is distinct from old.retraso_nota then
    perform public.h('REFERENCIA', new.linea_id, null, new.linea_id, null,
      case when new.retraso_causa is null then 'Retraso del cliente retirado' else 'Retraso por causa del cliente: ' || new.retraso_causa end, new.retraso_nota);
  end if;
  return new;
end $$;
drop trigger if exists hist_linea on plan_linea;
create trigger hist_linea after update of retraso_causa, retraso_nota on plan_linea for each row execute function public.tg_hist_linea();

-- historial inicial con lo que ya existe (solo la primera vez)
insert into historial (momento, usuario, entidad, entidad_id, remision_id, evento, detalle)
select r.creado, r.creado_por, 'REMISION', r.remision_id, r.remision_id, 'Remisión generada', 'REM ' || r.codigo || ' · ' || r.cliente || coalesce(' → ' || r.entrega_a, '')
from remision r where not exists (select 1 from historial);
insert into historial (momento, entidad, entidad_id, linea_id, evento, detalle)
select a.creado, 'REFERENCIA', a.linea_id, a.linea_id, 'Referencia al 100 %', a.mensaje
from aviso a where not exists (select 1 from historial where evento = 'Referencia al 100 %');
insert into historial (momento, usuario, entidad, entidad_id, remision_id, linea_id, devolucion_id, evento, detalle)
select d.creado, d.creado_por, 'DEVOLUCION', d.devolucion_id, d.remision_id, d.linea_id, d.devolucion_id, 'Devolución registrada', d.cantidad || ' pzas'
from devolucion d where not exists (select 1 from historial where entidad = 'DEVOLUCION');

-- ---------------------------------------------------------------------
-- 4. Cumplimiento: listo en fábrica y causa del cliente
--    A TIEMPO                 = se despachó en la fecha programada o antes
--    A TIEMPO (CAUSA CLIENTE) = estaba listo a tiempo y el cliente no recogió / no recibió
--    EN PLAZO                 = todavía no llega la fecha programada
--    NO                       = se despachó tarde o sigue sin despachar por causa de CWP
-- ---------------------------------------------------------------------
drop view if exists v_cumplimiento;
create view v_cumplimiento with (security_invoker = true) as
with tot as (select referencia_id, sum(cantidad) pzas_kit from pieza group by referencia_id),
hoy as (select (now() at time zone 'America/Bogota')::date d),
filas as (
  -- ítems despachados (con remisión)
  select r.remision_id, r.codigo remision, r.cliente, coalesce(r.entrega_a, r.cliente) empresa, r.estado, r.origen_id,
         pl.linea_id, ref.referencia_id, ref.codigo codigo_kit, ref.nombre producto, coalesce(rl.kits, pl.kits) cantidad,
         coalesce(rl.kits, pl.kits) * t.pzas_kit piezas, r.fecha despacho_programado,
         (rl.completado at time zone 'America/Bogota')::date listo_fabrica,
         (coalesce(r.fin_despacho, r.inicio_despacho) at time zone 'America/Bogota')::date despacho_realizado,
         concat_ws(' · ', r.inicio_obs, r.fin_obs) observaciones, pl.op, pl.retraso_causa, pl.retraso_nota
  from remision r
  join remision_linea rl on rl.remision_id = r.remision_id
  join plan_linea pl on pl.linea_id = rl.linea_id
  join referencia ref on ref.referencia_id = pl.referencia_id
  left join tot t on t.referencia_id = ref.referencia_id
  where not r.anulada
  union all
  -- referencias del plan sin remisión (todavía no despachadas)
  select null, null, coalesce(d.cliente, ref.cliente), coalesce(d.cliente, ref.cliente), 'SIN DESPACHAR', null,
         pl.linea_id, ref.referencia_id, ref.codigo, ref.nombre, pl.kits, pl.kits * t.pzas_kit, d.fecha,
         case when v.estado = 'COMPLETA' then (public.hora_completa(pl.linea_id) at time zone 'America/Bogota')::date end,
         null, null, pl.op, pl.retraso_causa, pl.retraso_nota
  from plan_linea pl
  join plan_despacho d on d.plan_id = pl.plan_id
  join referencia ref on ref.referencia_id = pl.referencia_id
  left join tot t on t.referencia_id = ref.referencia_id
  left join v_avance_linea v on v.linea_id = pl.linea_id
  where not exists (select 1 from remision_linea rl join remision r using (remision_id) where rl.linea_id = pl.linea_id and not r.anulada)
)
select f.*, f.despacho_realizado - f.despacho_programado dif_dias,
       case when f.despacho_realizado is not null and f.despacho_realizado <= f.despacho_programado then 'A TIEMPO'
            when f.retraso_causa is not null and f.listo_fabrica is not null and f.listo_fabrica <= f.despacho_programado then 'A TIEMPO (CAUSA CLIENTE)'
            when f.despacho_realizado is null and f.despacho_programado >= (select d from hoy) then 'EN PLAZO'
            else 'NO' end cumplimiento
from filas f;
grant select on v_cumplimiento to authenticated;

grant execute on function public.marcar_retraso, public.recibir_remision to authenticated;
commit;
select 'Paso 12 aplicado: historial, partir remisión y cumplimiento' as resultado;
