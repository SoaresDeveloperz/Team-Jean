-- Treino presencial (supabase/treino-presencial.sql): o treinador cria a sessão no nome do aluno
-- (só com treino dele), grava e fecha as séries; o aluno não se marca como "lançado pelo treinador"
-- nem cria sessão no nome de outro; os dois vêem o treino no histórico do aluno.
\set QUIET on
insert into public.profiles (id, role, full_name, email) values
  ('00000000-0000-0000-0000-00000000000a', 'student', 'Jean Treinador', 'jean@x'),
  ('00000000-0000-0000-0000-000000000001', 'student', 'Maria Souza', 'maria@x'),
  ('00000000-0000-0000-0000-000000000002', 'student', 'Carlos Lima', 'carlos@x');
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-00000000000a';
insert into public.assigned_workouts (id, student_id, name) values
  ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'Treino A'),
  ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'Treino C');
insert into public.exercises (id, name, muscle_group) values ('e0000000-0000-0000-0000-000000000001', 'Supino do teste', 'Peito');

do $$
declare t text; d text;
begin
  select data_type, column_default into t, d from information_schema.columns
  where table_schema = 'public' and table_name = 'workout_sessions' and column_name = 'logged_by_coach';
  if t = 'boolean' then raise notice 'OK  workout_sessions.logged_by_coach existe (boolean)'; else raise notice 'FALHOU: sem a coluna (%)', t; end if;
  if d = 'false' then raise notice 'OK  padrão é false (treinos do aluno não são "lançados pelo treinador")'; else raise notice 'FALHOU: padrão %', d; end if;
end $$;

set role authenticated;

-- ------------------------------------------------------------------ Jean (treinador)
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$
declare n int; flag boolean;
begin
  insert into public.workout_sessions (id, assigned_workout_id, student_id, status, logged_by_coach)
  values ('30000000-0000-0000-0000-000000000001', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'in_progress', true);
  raise notice 'OK  o treinador cria a sessão no nome da Maria, com um treino dela';

  begin
    insert into public.workout_sessions (assigned_workout_id, student_id, status, logged_by_coach)
    values ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000001', 'in_progress', true);
    raise notice 'FALHOU: criou sessão com treino de outro aluno';
  exception when insufficient_privilege then raise notice 'OK  não cria sessão da Maria com o treino do Carlos'; end;
  begin
    insert into public.workout_sessions (assigned_workout_id, student_id, status)
    values ('20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'in_progress');
    raise notice 'FALHOU: o treinador criou sessão no nome do aluno sem marcar como lançada';
  exception when insufficient_privilege then raise notice 'OK  sessão no nome do aluno só vale marcada como lançada pelo treinador'; end;

  insert into public.session_sets (id, session_id, exercise_id, set_number, weight_kg, reps, completed)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 1, 60, 10, true);
  raise notice 'OK  o treinador grava a série da sessão';
  update public.workout_sessions set status = 'completed', completed_at = now(), session_rpe = null where id = '30000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  if n = 1 then raise notice 'OK  o treinador conclui a sessão sem nota de esforço'; else raise notice 'FALHOU: concluiu %', n; end if;
  delete from public.session_sets where id = '40000000-0000-0000-0000-000000000001';
  get diagnostics n = row_count;
  if n = 1 then raise notice 'OK  o treinador desmarca uma série'; else raise notice 'FALHOU: desmarcou %', n; end if;
  insert into public.session_sets (id, session_id, exercise_id, set_number, weight_kg, reps, completed)
  values ('40000000-0000-0000-0000-000000000001', '30000000-0000-0000-0000-000000000001', 'e0000000-0000-0000-0000-000000000001', 1, 60, 10, true);
  select logged_by_coach into flag from public.workout_sessions where id = '30000000-0000-0000-0000-000000000001';
  if flag then raise notice 'OK  a sessão fica marcada como lançada pelo treinador'; else raise notice 'FALHOU: marca perdida'; end if;
end $$;

-- ------------------------------------------------------------------ Maria (aluna)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000001';
do $$
declare n int; flag boolean;
begin
  select count(*) into n from public.workout_sessions where logged_by_coach;
  if n = 1 then raise notice 'OK  a aluna vê o treino que o treinador lançou'; else raise notice 'FALHOU: aluna vê %', n; end if;
  select count(*) into n from public.session_sets;
  if n = 1 then raise notice 'OK  a aluna vê as séries lançadas'; else raise notice 'FALHOU: séries %', n; end if;

  insert into public.workout_sessions (id, assigned_workout_id, student_id, status, logged_by_coach)
  values ('30000000-0000-0000-0000-000000000002', '20000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-000000000001', 'in_progress', true);
  select logged_by_coach into flag from public.workout_sessions where id = '30000000-0000-0000-0000-000000000002';
  if flag = false then raise notice 'OK  a aluna não consegue se marcar como "lançada pelo treinador"'; else raise notice 'FALHOU: aluna marcou a própria sessão'; end if;
  begin
    insert into public.workout_sessions (assigned_workout_id, student_id, status, logged_by_coach)
    values ('20000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-000000000002', 'in_progress', true);
    raise notice 'FALHOU: a aluna criou sessão no nome do Carlos';
  exception when insufficient_privilege then raise notice 'OK  a aluna não cria sessão no nome de outro aluno'; end;
end $$;

-- ------------------------------------------------------------------ Carlos (outro aluno)
set request.jwt.claim.sub = '00000000-0000-0000-0000-000000000002';
do $$
declare n int;
begin
  select count(*) into n from public.workout_sessions;
  if n = 0 then raise notice 'OK  Carlos não vê as sessões da Maria'; else raise notice 'FALHOU: Carlos vê %', n; end if;
end $$;
