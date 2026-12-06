'use client'

import { useEffect, useRef, useState } from 'react'
import { Apple, Check, Coffee, Dumbbell, Moon, Salad, Soup, UtensilsCrossed } from 'lucide-react'
import { createClient, getCurrentUser } from '@/lib/supabase/client'
import { MISSING_SESSION, friendlyError } from '@/lib/errors'
import { formatNutrient, type Nutrient } from '@/lib/nutrition'
import {
  NutritionLoadError,
  forgetNutritionCopy,
  loadPlan,
  mealTotals,
  planTotals,
  readNutritionCopy,
  saveNutritionCopy,
  type MealItem,
  type Plan,
} from '@/lib/nutrition-plan'
import { loadChecks, readLocalChecks, saveCheck, todayInSaoPaulo, writeLocalChecks } from '@/lib/nutrition-checks'
import { cn } from '@/lib/cn'
import { Alert } from '@/components/ui/alert'
import { AnimatedNumber } from '@/components/ui/animated-number'
import { Skeleton } from '@/components/ui/skeleton'
import { Eyebrow, Stagger, Tile } from '@/components/ui/tile'
import { NutrientDetails } from '@/components/nutrition/NutrientDetails'
import { ItemSubstitutes } from '@/components/nutrition/ItemSubstitutes'

const shortDate = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

// Verdadeiro quando há itens e nenhum deles tem o dado: mostrar "sem dado" em vez de 0.
const allMissing = (items: MealItem[], nutrient: Nutrient) => items.length > 0 && items.every((item) => item.food[nutrient] === null)

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

// Minutos desde a meia-noite em São Paulo (o horário das refeições é o do Brasil, não o do aparelho).
function nowInSaoPaulo() {
  const parts = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date())
  const part = (type: string) => Number(parts.find((entry) => entry.type === type)?.value ?? 0)
  return part('hour') * 60 + part('minute')
}

// Ícone da refeição pelo nome (sem acento e sem maiúscula).
function mealIcon(name: string) {
  const text = name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
  if (/lanche|fruta/.test(text)) return Apple
  if (/cafe|desjejum/.test(text)) return Coffee
  if (/ceia/.test(text)) return Moon
  if (/pre|treino|pos/.test(text)) return Dumbbell
  if (/jantar/.test(text)) return Soup
  return UtensilsCrossed
}

// "Alimentação" do aluno: o plano que o nutricionista montou, em refeições. Só leitura.
export default function StudentNutritionPage() {
  const [supabase] = useState(() => createClient())
  const [plan, setPlan] = useState<Plan | null | undefined>(undefined)
  const [fromCopy, setFromCopy] = useState(false)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  // Marca a "próxima" refeição pelo horário que o nutricionista definiu; atualiza a cada minuto e ao voltar para a aba.
  const [minutesNow, setMinutesNow] = useState(nowInSaoPaulo)
  // "Comi": refeições marcadas hoje (o dia é o de São Paulo e vira à meia-noite com a tela aberta).
  const [day, setDay] = useState(todayInSaoPaulo)
  const [userId, setUserId] = useState('')
  const [checks, setChecks] = useState<ReadonlySet<string>>(new Set())
  const [checksReady, setChecksReady] = useState(false)
  const pendingSaves = useRef(0)
  // Alguma marcação não chegou ao banco (sem internet): o aparelho guarda e reenvia ao reconectar.
  const unsaved = useRef(false)
  useEffect(() => {
    const tick = () => {
      setMinutesNow(nowInSaoPaulo())
      setDay(todayInSaoPaulo())
    }
    const timer = setInterval(tick, 60_000)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])

  useEffect(() => {
    let active = true
    const load = async () => {
      const user = await getCurrentUser(supabase)
      if (!active) return
      if (!user) {
        setError(friendlyError(MISSING_SESSION, 'Não foi possível carregar seu plano'))
        return
      }
      try {
        const loaded = await loadPlan(supabase, user.id)
        if (!active) return
        setUserId(user.id)
        if (loaded) saveNutritionCopy(user.id, loaded)
        else forgetNutritionCopy(user.id)
        setError('')
        setFromCopy(false)
        setPlan(loaded)
      } catch (loadError) {
        if (!active) return
        // Sem o SQL, o aluno só vê "ainda não tem plano" (nada de pedir arquivo para quem não é o treinador).
        if (loadError instanceof NutritionLoadError && loadError.missing) {
          setError('')
          setPlan(null)
          return
        }
        const copy = readNutritionCopy(user.id)
        if (copy) {
          setUserId(user.id)
          setError('')
          setFromCopy(true)
          setPlan(copy)
          return
        }
        setError(loadError instanceof Error ? loadError.message : friendlyError(loadError, 'Não foi possível carregar seu plano'))
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [supabase, attempt])

  // Marcações de hoje: do banco, ou as do aparelho quando não há internet. Volta a subir ao reconectar.
  useEffect(() => {
    if (!userId || !plan) return
    let active = true
    const sync = async () => {
      try {
        const loaded = await loadChecks(supabase, userId, day)
        if (!active || pendingSaves.current > 0) return
        unsaved.current = false
        setChecksReady(loaded.ready)
        setChecks(new Set(loaded.ids))
      } catch {
        if (!active) return
        setChecksReady(true)
        setChecks(new Set(readLocalChecks(userId, day).ids))
      }
    }
    void sync()
    window.addEventListener('online', sync)
    return () => {
      active = false
      window.removeEventListener('online', sync)
    }
  }, [supabase, userId, plan, day])

  const toggleMeal = async (mealId: string) => {
    if (!userId) return
    const checked = !checks.has(mealId)
    const next = new Set(checks)
    if (checked) next.add(mealId)
    else next.delete(mealId)
    setChecks(next)
    writeLocalChecks(userId, { day, ids: [...next], dirty: true })
    pendingSaves.current += 1
    const saved = await saveCheck(supabase, mealId, day, checked)
    pendingSaves.current -= 1
    if (!saved) unsaved.current = true
    // Tudo gravado e nada em andamento: o aparelho não precisa mais reenviar.
    if (!unsaved.current && pendingSaves.current === 0) writeLocalChecks(userId, { day, ids: readLocalChecks(userId, day).ids, dirty: false })
  }

  const header = (
    <div className="px-1">
      <Eyebrow>Seu plano</Eyebrow>
      <h1 className="mt-1 font-display text-[2.75rem] font-bold uppercase leading-[0.9]">Alimentação</h1>
    </div>
  )

  if (error) {
    return (
      <div className="space-y-4">
        {header}
        <Alert
          variant="error"
          onRetry={() => {
            setError('')
            setAttempt((value) => value + 1)
          }}
        >
          {error}
        </Alert>
      </div>
    )
  }

  if (plan === undefined) {
    return (
      <div className="space-y-4">
        {header}
        <div className="space-y-3" role="status" aria-label="Carregando sua alimentação">
          <span className="sr-only">Carregando sua alimentação…</span>
          <Skeleton className="h-44 rounded-3xl" />
          <Skeleton className="h-40 rounded-3xl" />
          <Skeleton className="h-40 rounded-3xl" />
        </div>
      </div>
    )
  }

  if (plan === null) {
    return (
      <div className="space-y-4">
        {header}
        <div className="space-y-3 rounded-3xl border border-line bg-surface p-8 text-center">
          <Salad className="mx-auto h-10 w-10 text-zinc-700" aria-hidden="true" />
          <p className="text-base font-semibold text-zinc-300">Seu plano de alimentação ainda não foi montado.</p>
          <p className="text-sm text-zinc-500">Quando o seu nutricionista montar, ele aparece aqui.</p>
        </div>
      </div>
    )
  }

  const totals = planTotals(plan)
  const allItems = plan.meals.flatMap((meal) => meal.items)
  const meals = plan.meals.filter((meal) => meal.items.length > 0)
  const nextMealId = meals.find((meal) => meal.time && minutesOf(meal.time) >= minutesNow)?.id
  const macros: { nutrient: Nutrient; key: 'protein_g' | 'carb_g' | 'fat_g'; label: string }[] = [
    { nutrient: 'protein_g', key: 'protein_g', label: 'Proteína' },
    { nutrient: 'carb_g', key: 'carb_g', label: 'Carboidrato' },
    { nutrient: 'fat_g', key: 'fat_g', label: 'Gordura' },
  ]
  const partial = (['kcal', 'protein_g', 'carb_g', 'fat_g'] as Nutrient[]).some((nutrient) => totals.incomplete.includes(nutrient) && !allMissing(allItems, nutrient))
  const kcalMissing = allMissing(allItems, 'kcal')
  // O que já foi comido hoje: só as refeições marcadas "Comi", pelas quantidades do plano.
  const eaten = planTotals({ ...plan, meals: plan.meals.filter((meal) => checks.has(meal.id)) })
  const eatenCount = meals.filter((meal) => checks.has(meal.id)).length
  const kcalGoal = plan.targets.kcal ?? totals.values.kcal
  const kcalPercent = kcalGoal > 0 ? Math.min(100, Math.round((eaten.values.kcal / kcalGoal) * 100)) : 0

  return (
    <div className="space-y-4">
      {header}
      <div className="space-y-2 px-1 text-sm leading-relaxed">
        <p className="inline-flex items-center gap-2 rounded-full border border-line bg-surface px-3 py-1.5 text-zinc-300">
          <Salad className="h-3.5 w-3.5 text-brand" aria-hidden="true" />
          <span>
            Plano de <span className="font-bold text-white">{plan.responsibleName}</span>
          </span>
        </p>
        <p className="text-zinc-500">Valores aproximados. Siga também as orientações do seu médico.</p>
      </div>
      {fromCopy && (
        <Alert variant="info" onRetry={() => setAttempt((value) => value + 1)}>
          Sem internet agora. Mostrando a cópia deste aparelho, de {shortDate(plan.updatedAt)}.
        </Alert>
      )}

      <Stagger className="space-y-4">
        <Tile>
          <Eyebrow>O dia todo</Eyebrow>
          <p className="mt-2 flex items-end gap-2">
            {kcalMissing ? (
              <span className="font-display text-4xl font-bold leading-none text-zinc-400">sem dado</span>
            ) : (
              <span className="font-display text-7xl font-bold leading-none tabular-nums text-white">
                {/* A contagem é só visual; o leitor de tela lê o valor final desde o primeiro instante. */}
                <span aria-hidden="true">
                  <AnimatedNumber value={totals.values.kcal} duration={0.4} format={(value) => formatNutrient('kcal', value)} />
                </span>
                <span className="sr-only">{formatNutrient('kcal', totals.values.kcal)}</span>
              </span>
            )}
            <span className="pb-1.5 text-base font-semibold text-zinc-400">kcal</span>
          </p>
          {plan.targets.kcal !== null && <p className="mt-1.5 text-sm text-zinc-500">Meta do plano: {formatNutrient('kcal', plan.targets.kcal)} kcal</p>}
          {checksReady && !kcalMissing && (
            <div className="mt-4">
              <p className="flex items-baseline justify-between gap-3 text-sm font-semibold text-zinc-300">
                <span>Hoje você já comeu</span>
                <span className="tabular-nums text-white">
                  {formatNutrient('kcal', eaten.values.kcal)} <span className="text-zinc-500">de {formatNutrient('kcal', kcalGoal)} kcal</span>
                </span>
              </p>
              <div aria-hidden="true" className="mt-2 h-2 overflow-hidden rounded-full bg-white/[0.08]">
                <div className="h-full origin-left rounded-full bg-brand transition-transform duration-300" style={{ transform: `scaleX(${kcalPercent / 100})` }} />
              </div>
            </div>
          )}
          <dl className="mt-5 grid grid-cols-3 gap-2">
            {macros.map(({ nutrient, key, label }) => {
              const target = plan.targets[key]
              return (
                <div key={key} className="rounded-2xl border border-line bg-black/30 px-3 py-3">
                  <dt className="text-xs font-bold text-zinc-400">{label}</dt>
                  <dd className="mt-1.5 font-display text-3xl font-bold leading-none tabular-nums">
                    {allMissing(allItems, nutrient) ? (
                      <span className="text-lg text-zinc-500">sem dado</span>
                    ) : (
                      <>
                        {formatNutrient(nutrient, totals.values[nutrient])}
                        <span className="ml-0.5 text-sm font-semibold text-zinc-500">g</span>
                      </>
                    )}
                  </dd>
                  {target !== null && <dd className="mt-1 text-xs text-zinc-500">meta {formatNutrient(nutrient, target)} g</dd>}
                  {checksReady && eatenCount > 0 && !allMissing(allItems, nutrient) && (
                    <dd className="mt-1 text-xs font-semibold text-brand">comeu {formatNutrient(nutrient, eaten.values[nutrient])} g</dd>
                  )}
                </div>
              )
            })}
          </dl>
          {partial && <p className="mt-4 text-sm text-zinc-400">Alguns alimentos não têm todos os dados; o total real pode ser um pouco maior.</p>}
        </Tile>

        {plan.notes && (
          <Tile>
            <Eyebrow>Recado do seu nutricionista</Eyebrow>
            <p className="mt-2 whitespace-pre-line text-base leading-relaxed text-zinc-200">{plan.notes}</p>
          </Tile>
        )}

        {meals.length === 0 && (
          <p className="rounded-3xl border border-dashed border-line-strong p-6 text-center text-sm text-zinc-400">As refeições ainda não foram montadas.</p>
        )}
        {meals.length > 0 && (
          <div className="relative space-y-4 pl-8 before:absolute before:bottom-6 before:left-[11px] before:top-6 before:w-px before:bg-gradient-to-b before:from-brand/50 before:via-line-strong before:to-transparent">
            {meals.map((meal) => {
              const kcal = mealTotals(meal)
              const Icon = mealIcon(meal.name)
              const isNext = meal.id === nextMealId
              return (
                <div key={meal.id} className="relative">
                  <span
                    aria-hidden="true"
                    className={cn(
                      'absolute -left-8 top-7 h-[23px] w-[23px] rounded-full border-2',
                      isNext ? 'border-brand bg-brand shadow-[0_0_0_5px_rgb(52_211_153/0.18)]' : 'border-line-strong bg-surface-2',
                    )}
                  />
                  <Tile aria-labelledby={`refeicao-${meal.id}`} className={cn(isNext && 'border-brand/40')}>
                    <div className="flex items-center gap-3">
                      <span className={cn('grid h-12 w-12 shrink-0 place-items-center rounded-2xl', isNext ? 'bg-brand text-black' : 'bg-white/[0.06] text-zinc-300')}>
                        <Icon className="h-5 w-5" aria-hidden="true" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <h2 id={`refeicao-${meal.id}`} className="scroll-mt-24 font-display text-2xl font-bold uppercase leading-none">
                          {meal.name}
                        </h2>
                        <p className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          {meal.time && <span className={cn('font-bold tabular-nums', isNext ? 'text-brand' : 'text-zinc-400')}>{meal.time}</span>}
                          {isNext && <span className="pop-in rounded-full bg-brand-soft px-2 py-0.5 text-xs font-black uppercase tracking-wide text-brand">Próxima</span>}
                        </p>
                      </div>
                      <span className="shrink-0 text-right text-sm font-semibold tabular-nums text-zinc-400">
                        {allMissing(meal.items, 'kcal') ? 'sem dado de calorias' : `${formatNutrient('kcal', kcal.values.kcal)} kcal${kcal.incomplete.includes('kcal') ? ' · parcial' : ''}`}
                      </span>
                    </div>
                    <ul className="mt-4 space-y-2">
                      {meal.items.map((item, index) => (
                        <li key={item.id} style={{ '--i': index } as React.CSSProperties} className="rise-in rounded-2xl border border-line bg-black/25 px-4 py-3">
                          <p className="text-lg font-bold leading-snug text-white">{item.portionText ?? `${formatNutrient('fat_g', item.grams)} g`}</p>
                          <p className="mt-0.5 text-sm text-zinc-300">
                            {item.food.name}
                            {item.portionText && <span className="text-zinc-500"> · {formatNutrient('fat_g', item.grams)} g</span>}
                          </p>
                          <ItemSubstitutes substitutes={item.substitutes ?? []} foodName={item.food.name} />
                        </li>
                      ))}
                    </ul>
                    {checksReady && (
                      <button
                        type="button"
                        onClick={() => void toggleMeal(meal.id)}
                        aria-pressed={checks.has(meal.id)}
                        className={cn(
                          'mt-4 flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl border px-4 text-base font-bold transition active:scale-[0.99]',
                          checks.has(meal.id) ? 'border-brand bg-brand text-black' : 'border-line-strong bg-white/[0.04] text-white hover:bg-white/[0.08]',
                        )}
                      >
                        <Check className="h-5 w-5" aria-hidden="true" />
                        Comi
                        <span className="sr-only"> — {meal.name}</span>
                      </button>
                    )}
                  </Tile>
                </div>
              )
            })}
          </div>
        )}

        <NutrientDetails items={allItems} variant="student" />

        <p className="px-1 pb-2 text-xs leading-relaxed text-zinc-500">Atualizado em {shortDate(plan.updatedAt)}.</p>
      </Stagger>
    </div>
  )
}
