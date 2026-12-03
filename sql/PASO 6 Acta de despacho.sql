-- ALISTAMIENTO CWP — PASO 6: historial con notas para el acta de despacho
alter table alistamiento_log add column if not exists nota text;
insert into zona (nombre, orden) values ('Reproceso', 7) on conflict (nombre) do nothing;

create or replace function public.marcar_pieza(p_alist int, p_montadas int, p_zona int default null, p_nota text default null)
returns void language plpgsql security definer set search_path = public as $$
declare v alistamiento;
begin
  if not rol_en(array['ALISTADOR','PLANEACION']) then raise exception 'Su rol no puede chulear piezas'; end if;
  select * into v from alistamiento where alist_id = p_alist for update;
  if p_montadas < 0 or p_montadas > v.requeridas then raise exception 'Cantidad fuera de rango (0 a %)', v.requeridas; end if;
  if p_montadas < v.requeridas and p_zona is null then raise exception 'Indique en qué zona están las piezas que faltan'; end if;
  update alistamiento set montadas = p_montadas, revisada = true,
         zona_id = case when p_montadas < v.requeridas then p_zona end,
         nota = p_nota, actualizado_por = auth.uid(), actualizado = now()
   where alist_id = p_alist;
  insert into alistamiento_log (alist_id, montadas_antes, montadas_despues, zona_id, nota)
  values (p_alist, v.montadas, p_montadas, p_zona, p_nota);
end $$;

select 'listo' as acta;
