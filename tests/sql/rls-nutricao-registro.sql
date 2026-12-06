-- "Comi" no plano (supabase/nutricao-registro.sql): cada aluno marca e vê só as próprias refeições,
-- só as do próprio plano, uma marcação por refeição e dia, o treinador só lê, e apagar a refeição leva a marcação.
\set QUIET on
insert into public.profiles (id, role, full_name, email) values
  ('00000000-0000-0000-0000-00000000000a', 'student', 'Jean Treinador', 'jean@x'),
  ('00000000-0000-0000-0000-000000000001', 'student', 'Maria Souza', 'maria@x'),
  ('00000000-0000-0000-0000-000000000002', 'student', 'Carlos Lima', 'carlos@x');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';

set role authenticated;

-- ------------------------------------------------------------------ Jean monta os planos
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
begin
  insert into public.nutrition_plans (id, student_id, responsible_name) values
    ('a0000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Jean Souza'),
    ('a0000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'Jean Souza');
  insert into public.nutrition_meals (id, plan_id, name) values
    ('b0000000-0000-0000-0000-000000000001', 'a0000000-0000-0000-0000-000000000001', 'Almoço da Maria'),
    ('b0000000-0000-0000-0000-000000000002', 'a0000000-0000-0000-0000-000000000002', 'Almoço do Carlos');
end $$;

-- ------------------------------------------------------------------ Maria (aluna)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare n int; who uuid;
begin
  insert into public.nutrition_meal_checks (id, meal_id, day) values ('c0000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '2026-12-06');
  select student_id into who from public.nutrition_meal_checks;
  if who = '00000000-0000-0000-0000-000000000001' then raise notice 'OK  a aluna marca a própria refeição (o aluno vem do login)'; else raise notice 'FALHOU: aluno gravado %', who; end if;

  begin insert into public.nutrition_meal_checks (meal_id, day) values ('b0000000-0000-0000-0000-000000000001', '2026-12-06');
    raise notice 'FALHOU: marcou a mesma refeição duas vezes no dia';
  exception when unique_violation then raise notice 'OK  a mesma refeição não repete no mesmo dia'; end;
  insert into public.nutrition_meal_checks (meal_id, day) values ('b0000000-0000-0000-0000-000000000001', '2026-12-07');
  raise notice 'OK  em outro dia a marcação é nova';

  begin insert into public.nutrition_meal_checks (meal_id, day) values ('b0000000-0000-0000-0000-000000000002', '2026-12-06');
    raise notice 'FALHOU: marcou refeição do plano de outro aluno';
  exception when insufficient_privilege then raise notice 'OK  não marca refeição do plano de outro aluno'; end;
  begin insert into public.nutrition_meal_checks (student_id, meal_id, day) values ('00000000-0000-0000-0000-000000000002', 'b0000000-0000-0000-0000-000000000001', '2026-12-08');
    raise notice 'FALHOU: marcou em nome de outro aluno';
  exception when insufficient_privilege then raise notice 'OK  não marca em nome de outro aluno'; end;
  begin insert into public.nutrition_meal_checks (meal_id, day) values (gen_random_uuid(), '2026-12-06');
    raise notice 'FALHOU: aceitou refeição que não existe';
  exception when insufficient_privilege or foreign_key_violation then raise notice 'OK  refeição que não existe é recusada'; end;

  delete from public.nutrition_meal_checks where day = '2026-12-07';
  get diagnostics n = row_count;
  if n = 1 then raise notice 'OK  a aluna desmarca a própria refeição'; else raise notice 'FALHOU: desmarcou %', n; end if;
end $$;

-- ------------------------------------------------------------------ Carlos (outro aluno)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
declare n int;
begin
  select count(*) into n from public.nutrition_meal_checks;
  if n = 0 then raise notice 'OK  Carlos não vê as marcações da Maria'; else raise notice 'FALHOU: Carlos vê %', n; end if;
  delete from public.nutrition_meal_checks;
  get diagnostics n = row_count;
  if n = 0 then raise notice 'OK  Carlos não apaga as marcações da Maria'; else raise notice 'FALHOU: Carlos apagou %', n; end if;
end $$;

-- ------------------------------------------------------------------ Jean (treinador): só lê
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare n int;
begin
  select count(*) into n from public.nutrition_meal_checks;
  if n = 1 then raise notice 'OK  o treinador lê as marcações'; else raise notice 'FALHOU: treinador vê %', n; end if;
  begin insert into public.nutrition_meal_checks (student_id, meal_id, day) values ('00000000-0000-0000-0000-000000000001', 'b0000000-0000-0000-0000-000000000001', '2026-12-09');
    raise notice 'FALHOU: o treinador marcou pelo aluno';
  exception when insufficient_privilege then raise notice 'OK  o treinador não marca pelo aluno'; end;
  delete from public.nutrition_meal_checks;
  get diagnostics n = row_count;
  if n = 0 then raise notice 'OK  o treinador não apaga marcações'; else raise notice 'FALHOU: o treinador apagou %', n; end if;
end $$;

-- ------------------------------------------------------------------ apagar a refeição leva a marcação
do $$
declare n int;
begin
  delete from public.nutrition_meals where id = 'b0000000-0000-0000-0000-000000000001';
  select count(*) into n from public.nutrition_meal_checks;
  if n = 0 then raise notice 'OK  apagar a refeição apaga as marcações'; else raise notice 'FALHOU: sobraram %', n; end if;
end $$;
