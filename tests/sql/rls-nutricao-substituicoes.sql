-- Substituições do plano (supabase/nutricao-substituicoes.sql): cada aluno lê só as do próprio plano,
-- só o treinador grava, limites, sem repetir o mesmo alimento no mesmo item, "atualizado em" e cascata.
\set QUIET on
insert into public.profiles (id, role, full_name, email) values
  ('00000000-0000-0000-0000-00000000000a', 'student', 'Jean Treinador', 'jean@x'),
  ('00000000-0000-0000-0000-000000000001', 'student', 'Maria Souza', 'maria@x'),
  ('00000000-0000-0000-0000-000000000002', 'student', 'Carlos Lima', 'carlos@x');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
insert into public.foods (id, name, kcal, protein_g, fat_g, carb_g) values
  ('f0000000-0000-0000-0000-000000000001', 'Batata do Jean', 90, 2, 0, 20),
  ('f0000000-0000-0000-0000-000000000002', 'Macarrão do Jean', 130, 4, 1, 26);

set role authenticated;

-- ------------------------------------------------------------------ Jean (treinador)
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare n int; a timestamptz; b timestamptz; rice uuid;
begin
  select id into rice from public.foods where name = 'Arroz, tipo 1, cozido';
  insert into public.nutrition_plans (id, student_id, responsible_name) values ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Jean Souza');
  insert into public.nutrition_meals (id, plan_id, name) values ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Almoço');
  insert into public.nutrition_meal_items (id, meal_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', rice, 100);

  select updated_at into a from public.nutrition_plans where id = 'a0000000-0000-0000-0000-000000000001';
  insert into public.nutrition_item_substitutes (id, item_id, food_id, grams, portion_text)
    values ('d0000000-0000-0000-0000-000000000001', 'c0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 140, '1 batata média');
  raise notice 'OK  o treinador cria uma substituição';
  select updated_at into b from public.nutrition_plans where id = 'a0000000-0000-0000-0000-000000000001';
  if b > a then raise notice 'OK  criar substituição atualiza o "atualizado em" do plano'; else raise notice 'FALHOU: o plano não foi atualizado'; end if;

  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000001', 100);
    raise notice 'FALHOU: repetiu o mesmo alimento no mesmo item';
  exception when unique_violation then raise notice 'OK  o mesmo alimento não repete no mesmo item'; end;
  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000002', 6000);
    raise notice 'FALHOU: aceitou 6 kg';
  exception when check_violation then raise notice 'OK  mais de 5000 g é recusado'; end;
  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000002', 0);
    raise notice 'FALHOU: aceitou 0 g';
  exception when check_violation then raise notice 'OK  zero grama é recusado'; end;
  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', gen_random_uuid(), 100);
    raise notice 'FALHOU: aceitou alimento que não existe';
  exception when foreign_key_violation then raise notice 'OK  alimento que não existe é recusado'; end;
  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values (gen_random_uuid(), 'f0000000-0000-0000-0000-000000000002', 100);
    raise notice 'FALHOU: aceitou item que não existe';
  exception when foreign_key_violation then raise notice 'OK  item que não existe é recusado'; end;
  begin delete from public.foods where id = 'f0000000-0000-0000-0000-000000000001';
    raise notice 'FALHOU: apagou alimento usado como substituto';
  exception when foreign_key_violation then raise notice 'OK  alimento usado como substituto não pode ser apagado'; end;
end $$;

-- ------------------------------------------------------------------ Maria (aluna)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare n int;
begin
  select count(*) into n from public.nutrition_item_substitutes;
  if n = 1 then raise notice 'OK  a aluna lê as substituições do próprio plano'; else raise notice 'FALHOU: a aluna lê %', n; end if;
  begin insert into public.nutrition_item_substitutes (item_id, food_id, grams) values ('c0000000-0000-0000-0000-000000000001', 'f0000000-0000-0000-0000-000000000002', 100);
    raise notice 'FALHOU: a aluna criou substituição';
  exception when insufficient_privilege then raise notice 'OK  a aluna não cria substituição'; end;
  update public.nutrition_item_substitutes set grams = 999;
  get diagnostics n = row_count;
  if n = 0 then raise notice 'OK  a aluna não muda a quantidade'; else raise notice 'FALHOU: a aluna mudou a quantidade'; end if;
  delete from public.nutrition_item_substitutes;
  get diagnostics n = row_count;
  if n = 0 then raise notice 'OK  a aluna não apaga substituição'; else raise notice 'FALHOU: a aluna apagou'; end if;
end $$;

-- ------------------------------------------------------------------ Carlos (outro aluno)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
declare n int;
begin
  select count(*) into n from public.nutrition_item_substitutes;
  if n = 0 then raise notice 'OK  Carlos não vê as substituições da Maria'; else raise notice 'FALHOU: Carlos vê %', n; end if;
end $$;

-- ------------------------------------------------------------------ apagar o item leva as substituições
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare n int;
begin
  delete from public.nutrition_meal_items where id = 'c0000000-0000-0000-0000-000000000001';
  select count(*) into n from public.nutrition_item_substitutes;
  if n = 0 then raise notice 'OK  apagar o item apaga as substituições'; else raise notice 'FALHOU: sobraram % substituições', n; end if;
end $$;
