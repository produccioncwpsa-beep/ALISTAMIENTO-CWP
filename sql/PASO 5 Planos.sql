-- ALISTAMIENTO CWP — PASO 5: planos (PDF) por referencia
alter table referencia add column if not exists plano text;   -- ruta del PDF en el almacenamiento

insert into storage.buckets (id, name, public) values ('planos', 'planos', false)
on conflict (id) do nothing;

drop policy if exists "planos leer" on storage.objects;
create policy "planos leer" on storage.objects for select to authenticated
  using (bucket_id = 'planos' and public.mi_rol() is not null);
drop policy if exists "planos subir" on storage.objects;
create policy "planos subir" on storage.objects for insert to authenticated
  with check (bucket_id = 'planos' and public.rol_en(array['PLANEACION']));
drop policy if exists "planos cambiar" on storage.objects;
create policy "planos cambiar" on storage.objects for update to authenticated
  using (bucket_id = 'planos' and public.rol_en(array['PLANEACION']));
drop policy if exists "planos borrar" on storage.objects;
create policy "planos borrar" on storage.objects for delete to authenticated
  using (bucket_id = 'planos' and public.rol_en(array['PLANEACION']));

select 'listo' as planos;
