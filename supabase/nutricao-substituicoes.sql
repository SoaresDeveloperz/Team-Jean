-- =============================================================================
-- Team Jean - Substituições de alimentos no plano (aba "Substituições")
-- Rode no Supabase: SQL Editor > New query > Run. Pode rodar de novo sem problema.
-- Precisa de nutricao.sql e nutricao-plano.sql (tabelas foods e nutrition_meal_items).
--
--   - nutrition_item_substitutes: por item do plano, os alimentos que o aluno pode
--     comer no lugar dele, já com a quantidade equivalente (ex.: 100 g de arroz
--     <-> 130 g de batata cozida). Quem escolhe é o treinador; o aluno só lê.
--
-- Dado de saúde (LGPD): o aluno lê só as substituições do próprio plano; só o
-- treinador grava. Sem este arquivo, o app mostra um aviso no lugar da aba.
-- =============================================================================

create table if not exists public.nutrition_item_substitutes (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references public.nutrition_meal_items (id) on delete cascade,
  -- restrict: alimento que serve de substituto também não pode ser apagado.
  food_id uuid not null references public.foods (id) on delete restrict,
  grams numeric(7,1) not null,
  portion_text text,
  position smallint not null default 0,
  created_at timestamptz not null default now()
);

create unique index if not exists nutrition_item_substitutes_unique on public.nutrition_item_substitutes (item_id, food_id);
create index if not exists nutrition_item_substitutes_food_idx on public.nutrition_item_substitutes (food_id);

-- "not valid": vale para o que for gravado daqui em diante.
alter table public.nutrition_item_substitutes drop constraint if exists nutrition_item_substitutes_check;
alter table public.nutrition_item_substitutes add constraint nutrition_item_substitutes_check
  check (
    grams > 0 and grams <= 5000
    and (portion_text is null or char_length(portion_text) <= 60)
    and position between 0 and 20
  ) not valid;

comment on table public.nutrition_item_substitutes is
  'Substituições de um item do plano alimentar (quantidade equivalente). Dado de saúde: aluno lê só as do seu plano.';

-- Mexer nas substituições também atualiza o "atualizado em" do plano.
create or replace function public.touch_nutrition_plan_substitutes()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  target uuid;
begin
  select m.plan_id into target
    from public.nutrition_meal_items i join public.nutrition_meals m on m.id = i.meal_id
    where i.id = coalesce(new.item_id, old.item_id);
  update public.nutrition_plans set updated_at = clock_timestamp() where id = target;
  return null;
end;
$$;

revoke execute on function public.touch_nutrition_plan_substitutes() from public, anon, authenticated;

drop trigger if exists touch_nutrition_plan_substitutes on public.nutrition_item_substitutes;
create trigger touch_nutrition_plan_substitutes
  after insert or update or delete on public.nutrition_item_substitutes
  for each row execute function public.touch_nutrition_plan_substitutes();

-- Permissões
alter table public.nutrition_item_substitutes enable row level security;
-- O Supabase dá tudo a quem é logado em tabela nova: tira e devolve só o que o app usa.
revoke all on public.nutrition_item_substitutes from anon, authenticated;
grant select, insert, update, delete on public.nutrition_item_substitutes to authenticated;

drop policy if exists "nutrition_item_substitutes: aluno lê as suas, treinador lê tudo" on public.nutrition_item_substitutes;
create policy "nutrition_item_substitutes: aluno lê as suas, treinador lê tudo" on public.nutrition_item_substitutes
  for select to authenticated using (
    public.is_admin() or exists (
      select 1
      from public.nutrition_meal_items i
      join public.nutrition_meals m on m.id = i.meal_id
      join public.nutrition_plans p on p.id = m.plan_id
      where i.id = nutrition_item_substitutes.item_id and p.student_id = (select auth.uid())
    )
  );
drop policy if exists "nutrition_item_substitutes: treinador cria" on public.nutrition_item_substitutes;
create policy "nutrition_item_substitutes: treinador cria" on public.nutrition_item_substitutes
  for insert to authenticated with check (public.is_admin());
drop policy if exists "nutrition_item_substitutes: treinador edita" on public.nutrition_item_substitutes;
create policy "nutrition_item_substitutes: treinador edita" on public.nutrition_item_substitutes
  for update to authenticated using (public.is_admin()) with check (public.is_admin());
drop policy if exists "nutrition_item_substitutes: treinador apaga" on public.nutrition_item_substitutes;
create policy "nutrition_item_substitutes: treinador apaga" on public.nutrition_item_substitutes
  for delete to authenticated using (public.is_admin());
