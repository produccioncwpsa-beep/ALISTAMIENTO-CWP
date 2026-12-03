-- ALISTAMIENTO CWP — PASO 7: alerta cuando una referencia llega al 100 %
create table if not exists aviso (
  aviso_id bigserial primary key,
  linea_id int references plan_linea on delete cascade,
  mensaje text not null,
  creado timestamptz not null default now()
);
alter table aviso enable row level security;
drop policy if exists leer on aviso;
create policy leer on aviso for select to authenticated using (public.rol_en(array['PLANEACION']));
grant select on aviso to authenticated;
grant usage, select on all sequences in schema public to authenticated;

create or replace function public.tg_aviso_completa() returns trigger
language plpgsql security definer set search_path = public as $$
declare v record;
begin
  if new.montadas >= new.requeridas and old.montadas < old.requeridas
     and not exists (select 1 from alistamiento where linea_id = new.linea_id and montadas < requeridas)
     and not exists (select 1 from aviso where linea_id = new.linea_id) then
    select r.nombre, l.kits, l.estiba, d.fecha, coalesce(d.cliente, r.cliente) cliente into v
      from plan_linea l join plan_despacho d using (plan_id) join referencia r using (referencia_id) where l.linea_id = new.linea_id;
    insert into aviso (linea_id, mensaje)
    values (new.linea_id, format('✅ %s (%s kits%s) quedó al 100%% · %s · despacho %s',
            v.nombre, v.kits, coalesce(' · estiba ' || v.estiba, ''), coalesce(v.cliente, ''), to_char(v.fecha, 'DD/MM')));
  end if;
  return new;
end $$;
drop trigger if exists aviso_completa on alistamiento;
create trigger aviso_completa after update of montadas on alistamiento for each row execute function public.tg_aviso_completa();

select 'listo' as alertas;
