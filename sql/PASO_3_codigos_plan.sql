-- ALISTAMIENTO CWP — PASO 3: códigos de cliente por referencia (para leer el plan de producción)
create table if not exists referencia_codigo (
  codigo text primary key,
  referencia_id int not null references referencia on delete cascade,
  descripcion text
);
alter table referencia_codigo enable row level security;
drop policy if exists leer on referencia_codigo;
create policy leer on referencia_codigo for select to authenticated using (public.mi_rol() is not null);
drop policy if exists escribir on referencia_codigo;
create policy escribir on referencia_codigo for all to authenticated using (public.rol_en(array['PLANEACION'])) with check (public.rol_en(array['PLANEACION']));
grant select, insert, update, delete on referencia_codigo to authenticated;

insert into referencia_codigo (codigo, referencia_id, descripcion)
select v.codigo, r.referencia_id, v.descripcion from (values
('7039199','Cama Nepal 1,20 Natural','CAMA 1.20 NEPAL BEIGE/NATURAL'),
('7039198','Cama Nepal 1,00 Natural','CAMA 1.00 NEPAL BEIGE/NATURAL'),
('7037426','Cama Nepal 1,52 Natural','CAMA 1.53 NEPAL BEIGE NATURAL EXP'),
('7043155','Alcoba Misuri 1,40 Natural','ALCOBA MISURI 1,40 NATURAL'),
('7036415','Cama Mila 1,60 Natural','CAMA 1.60 MILA BEIGE/NATURAL'),
('7036416','Cama Mila 2x2 Natural','CAMA 2.00 MILA BEIGE/NATURAL'),
('7044694','Alcoba Artemisa 1,93 Color','ALCOBA 1.93 ARTEMISA NAT OSCURO/MARFIL'),
('7038420','Alcoba Artemisa 1,93 Natural','ALCOBA 1.93 ARTEMISA NATURAL/MARFIL EXP'),
('7038419','Alcoba Artemisa 1,52 Natural','ALCOBA 1.52  ARTEMISA NATURAL/MARFIL EXP'),
('7041079','Cama Artemisa 1,00 Natural','ALCOBA 1.00 ARTEMISA NATURAL/MARFIL'),
('7030851','Litera Moscú 1,00 Natural','LITERA 1.00 MOSCU NATURAL MARFIL'),
('7038418','Alcoba Artemisa 1,37 Natural','ALCOBA 1.37 ARTEMISA NATURAL/MARFIL EXP'),
('7044692','Alcoba Artemisa 1,37 Color','ALCOBA 1.37 ARTEMISA NAT OSCURO/MARFIL'),
('7037257','Cama Artemisa 1,20 Natural','ALCOBA 1.20 ARTEMISA NATURAL/MARFIL'),
('7037259','Cama Artemisa 1,60 Natural','ALCOBA 1.60 ARTEMISA NATURAL/MARFIL'),
('7038386','Cama Sabina 1,40','CAMA SABINA 1.40 OFF WH/CHAM/BEIG PERL B'),
('7043199','Cama Porter 1,40 Natural','CAMA 1.40 PORTER  EUROLINO ARENA/NATURAL'),
('7039145','Cama Piero 1,40 Natural Sin Cubierta','ALCOBA 1.40 PIERO EUROLINO MARFIL/NAT B'),
('7034343','Cama Fox 1,20 Natural','CAMA 1.20 FOX NATURAL'),
('7037928','Cama Ibiza 1,40 Natural','CAMA 1.40 IBIZA NATURAL'),
('7038388','Cama Sabina 2x2','CAMA SABINA 2.00 OFF WH/CHAM/BEIG PERL B'),
('7044906','Alcoba Misuri 2x2 Natural','ALCOBA MISURI NAT. 2*2'),
('7044905','Alcoba Misuri 1,93 Natural','ALCOBA MISURI NAT. 1,93'),
('7043156','Alcoba Misuri 1,60 Natural','ALCOBA MISURI 1,60 NATURAL'),
('7037906','Silla Capri','SILLA COMEDOR CAPRI NAT'),
('7038690','CamaCuna Artemisa 1,00','CAMA CUNA 1,00 ARTEMISA MARFIL/NATURAL'),
('7034154','Litera Isis','LITERA 1.00 ISIS NATURAL'),
('7033136','Nochero Nepal Natural','NOCHERO NEPAL NATURAL'),
('7035907','Cama Marriot 1,60 Natural','CAMA DBL 1.60 MARRIOT BEIGE/NATURAL'),
('7036410','Cama Celeste 1,60 Natural','CAMA DOBLE 1.60 CELESTE BEIGE/NATURAL'),
('7037894','Camarote Isis Mixta 1,00-1,40 Natural','CAMAROTE ISIS MIXTA 1.00-140 NAT/OFF WH'),
('7038387','Cama Sabina 1,60','CAMA SABINA 1.60 OFF WH/CHAM/BEIG PERL B'),
('7032407','Cama Marriot 1,40 Natural','CAMA MARRIOT 1,40 NAT'),
('7036214','Cama Celeste 1,40 Natural','CAMA CELESTE 1,40 NAT')
) as v(codigo, ref, descripcion) join referencia r on r.nombre = v.ref
on conflict (codigo) do update set referencia_id = excluded.referencia_id, descripcion = excluded.descripcion;

select count(*) codigos_cargados from referencia_codigo;
