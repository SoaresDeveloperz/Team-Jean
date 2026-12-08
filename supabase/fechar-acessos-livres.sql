-- =============================================================================
-- Team Jean - Fecha as políticas "Acesso livre" criadas à mão no painel do Supabase
-- Rode no Supabase: SQL Editor > New query > Run. Pode rodar de novo sem problema.
--
-- Essas políticas (using true) davam a QUALQUER usuário logado leitura e escrita em
-- treinos, séries, sessões, avisos e perfis de todos os alunos, e passavam por cima
-- das políticas certas de policies.sql. Aqui elas saem; ficam as políticas corretas:
--   - aluno só vê e grava o que é dele; o treinador (is_admin) vê e grava tudo;
--   - o ranking da comunidade continua pela função community_members() (security definer).
-- =============================================================================

do $$
declare
  p record;
begin
  for p in
    select * from (values
      ('workout_sessions', 'Acesso livre autenticados sessions'),
      ('session_sets', 'Acesso livre autenticados sets'),
      ('assigned_workouts', 'Acesso livre autenticados assigned_w'),
      ('assigned_workout_exercises', 'Acesso livre autenticados assigned_ex'),
      ('notifications', 'Acesso livre autenticados notifications'),
      ('workout_templates', 'Acesso livre autenticados templates'),
      ('workout_template_exercises', 'Acesso livre autenticados template_ex'),
      ('profiles', 'Admins edit all profiles'),
      ('profiles', 'Permitir inserção de perfis'),
      ('profiles', 'Permitir leitura de perfis para autenticados'),
      ('profiles', 'Permitir atualização do próprio perfil')
    ) as t(tabela, politica)
  loop
    if exists (select 1 from pg_policies where schemaname = 'public' and tablename = p.tabela and policyname = p.politica) then
      execute format('drop policy %I on public.%I', p.politica, p.tabela);
    end if;
  end loop;
end $$;
