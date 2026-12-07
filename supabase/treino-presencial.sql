-- =============================================================================
-- Team Jean - Treino presencial (o treinador lança as cargas pelo aluno)
-- Rode no Supabase: SQL Editor > New query > Run. Pode rodar de novo sem problema.
-- Precisa de policies.sql (tabelas workout_sessions e session_sets).
--
--   - workout_sessions.logged_by_coach: o treino foi lançado pelo treinador, no
--     treino presencial. O treino conta para o aluno (histórico, recordes, semana).
--   - O treinador pode criar a sessão no nome de um aluno, só com um treino que
--     já é desse aluno. As séries já podem ser gravadas pelo treinador
--     (policy "session_sets: aluno gerencia as suas").
--
-- Sem este arquivo, a tela "Treino presencial" mostra o aviso de qual arquivo rodar.
-- =============================================================================

alter table public.workout_sessions add column if not exists logged_by_coach boolean not null default false;

comment on column public.workout_sessions.logged_by_coach is
  'Treino lançado pelo treinador no treino presencial (o aluno não marcou as séries).';

-- Só o treinador cria sessão no nome de um aluno, com um treino que é desse aluno.
drop policy if exists "workout_sessions: treinador lança pelo aluno" on public.workout_sessions;
create policy "workout_sessions: treinador lança pelo aluno" on public.workout_sessions
  for insert to authenticated
  with check (
    public.is_admin()
    and logged_by_coach
    and exists (
      select 1 from public.assigned_workouts w
      where w.id = assigned_workout_id and w.student_id = workout_sessions.student_id
    )
  );

-- O aluno não marca a própria sessão como "lançada pelo treinador".
create or replace function public.protect_logged_by_coach()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if new.logged_by_coach and not public.is_admin() then
    new.logged_by_coach := false;
  end if;
  return new;
end;
$$;

revoke execute on function public.protect_logged_by_coach() from public, anon, authenticated;

drop trigger if exists protect_logged_by_coach on public.workout_sessions;
create trigger protect_logged_by_coach
  before insert or update of logged_by_coach on public.workout_sessions
  for each row execute function public.protect_logged_by_coach();
