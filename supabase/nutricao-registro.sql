-- =============================================================================
-- Team Jean - "Comi" no plano alimentar (o que o aluno já comeu hoje)
-- Rode no Supabase: SQL Editor > New query > Run. Pode rodar de novo sem problema.
-- Precisa de nutricao-plano.sql (tabelas nutrition_plans e nutrition_meals).
--
--   - nutrition_meal_checks: uma linha por refeição marcada como feita num dia.
--     O aluno marca e desmarca as dele; o treinador só lê. Não guarda alimento
--     nem quantidade: o total do dia vem do plano, das refeições marcadas.
--
-- Dado de saúde (LGPD): cada aluno vê só as próprias marcações. Sem este arquivo,
-- o app esconde o botão "Comi" e continua mostrando o plano normalmente.
-- =============================================================================

create table if not exists public.nutrition_meal_checks (
  -- O id nasce no aparelho (treino/refeição sem internet nunca duplica ao sincronizar).
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.profiles (id) on delete cascade default auth.uid(),
  meal_id uuid not null references public.nutrition_meals (id) on delete cascade,
  -- Dia no fuso de São Paulo, escolhido pelo aparelho.
  day date not null,
  created_at timestamptz not null default now()
);

-- Uma marcação por refeição e por dia: repetir é ignorado, nunca soma duas vezes.
create unique index if not exists nutrition_meal_checks_unique on public.nutrition_meal_checks (student_id, meal_id, day);
create index if not exists nutrition_meal_checks_day_idx on public.nutrition_meal_checks (student_id, day);

comment on table public.nutrition_meal_checks is
  'Refeições que o aluno marcou como feitas, por dia. Dado de saúde: cada aluno lê só as suas.';

alter table public.nutrition_meal_checks enable row level security;
-- O Supabase dá tudo a quem é logado em tabela nova: tira e devolve só o que o app usa.
revoke all on public.nutrition_meal_checks from anon, authenticated;
grant select, insert, delete on public.nutrition_meal_checks to authenticated;

drop policy if exists "nutrition_meal_checks: aluno lê as suas, treinador lê tudo" on public.nutrition_meal_checks;
create policy "nutrition_meal_checks: aluno lê as suas, treinador lê tudo" on public.nutrition_meal_checks
  for select to authenticated using (student_id = (select auth.uid()) or public.is_admin());

-- Só marca refeição do próprio plano, e só como ele mesmo.
drop policy if exists "nutrition_meal_checks: aluno marca" on public.nutrition_meal_checks;
create policy "nutrition_meal_checks: aluno marca" on public.nutrition_meal_checks
  for insert to authenticated with check (
    student_id = (select auth.uid())
    and exists (
      select 1
      from public.nutrition_meals m
      join public.nutrition_plans p on p.id = m.plan_id
      where m.id = nutrition_meal_checks.meal_id and p.student_id = (select auth.uid())
    )
  );

drop policy if exists "nutrition_meal_checks: aluno desmarca" on public.nutrition_meal_checks;
create policy "nutrition_meal_checks: aluno desmarca" on public.nutrition_meal_checks
  for delete to authenticated using (student_id = (select auth.uid()));
