'use client'

import { useState } from 'react'
import { Plus, Search, X } from 'lucide-react'
import { equivalentGrams, formatNutrient, nutrientIn, parseAmount, searchFoods, substituteDiff, suggestSubstitutes, type Food } from '@/lib/nutrition'
import { NUTRITION_SETUP_MESSAGE, type MealItem, type Substitute } from '@/lib/nutrition-plan'
import { Alert } from '@/components/ui/alert'
import { Modal } from '@/components/ui/modal'

const inputClassName = 'min-h-11 w-full rounded-xl border border-line-strong bg-black/40 px-3 py-2.5 text-sm text-white placeholder:text-zinc-600 focus:border-brand focus:outline-none'
const iconButton = 'grid h-11 w-11 shrink-0 place-items-center rounded-xl text-zinc-500 transition hover:bg-white/[0.06] hover:text-white disabled:opacity-50'

// shortcut: até 8 opções por alimento (a tela do aluno fica legível); subir se o Jean pedir mais.
export const MAX_SUBSTITUTES = 8

const signed = (value: number) => (value > 0 ? `+${formatNutrient('protein_g', value)}` : value < 0 ? `−${formatNutrient('protein_g', Math.abs(value))}` : '0')
const diffText = (diff: { protein_g: number; carb_g: number; fat_g: number }) => `Proteína ${signed(diff.protein_g)} g · Carboidrato ${signed(diff.carb_g)} g · Gordura ${signed(diff.fat_g)} g`

type Props = {
  open: boolean
  onClose: () => void
  item: MealItem | null
  mealName: string
  foods: Food[]
  // false = o banco ainda não tem a tabela (nutricao-substituicoes.sql).
  ready: boolean
  onAdd: (item: MealItem, food: Food, grams: number) => Promise<boolean>
  onRemove: (item: MealItem, substitute: Substitute) => Promise<boolean>
  onSaveGrams: (substitute: Substitute, grams: number) => Promise<boolean>
}

// "Substituições" de um alimento do plano: o que o aluno pode comer no lugar, na quantidade que dá as mesmas
// calorias. Mostra a diferença de macros para o Jean decidir; o aluno só vê o resultado.
export function SubstitutesSheet({ open, onClose, item, mealName, foods, ready, onAdd, onRemove, onSaveGrams }: Props) {
  const [query, setQuery] = useState('')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const act = async (id: string, action: () => Promise<boolean>) => {
    setBusyId(id)
    setError('')
    const ok = await action()
    setBusyId(null)
    if (!ok) setError('Não foi possível salvar. Tente de novo.')
  }

  const kcal = item ? nutrientIn(item.food, 'kcal', item.grams) : null
  const taken = new Set(item?.substitutes.map((substitute) => substitute.food.id) ?? [])
  const full = (item?.substitutes.length ?? 0) >= MAX_SUBSTITUTES
  const suggestions = item ? suggestSubstitutes(item.food, item.grams, foods, 12).filter((entry) => !taken.has(entry.food.id)).slice(0, 5) : []
  const found = item
    ? searchFoods(foods, query, 8).filter((food) => food.id !== item.food.id && !taken.has(food.id))
    : []

  return (
    <Modal
      open={open && item !== null}
      onClose={onClose}
      title="Substituições"
      description={item ? `${item.food.name} · ${formatNutrient('fat_g', item.grams)} g (${mealName})` : undefined}
    >
      {item && (
        <div className="space-y-5">
          <p className="rounded-2xl border border-line bg-black/30 p-3 text-sm text-zinc-300">
            O aluno poderá trocar{' '}
            <span className="font-bold text-white">
              {formatNutrient('fat_g', item.grams)} g de {item.food.name}
            </span>
            {kcal !== null && <> ({formatNutrient('kcal', kcal)} kcal)</>} por uma destas opções, com as mesmas calorias.
          </p>

          {!ready && <Alert variant="info">{NUTRITION_SETUP_MESSAGE.replace('nutricao-plano.sql', 'nutricao-plano.sql e nutricao-substituicoes.sql')}</Alert>}
          {kcal === null && <Alert variant="info">Este alimento não tem calorias na tabela: não dá para calcular a quantidade equivalente.</Alert>}
          {error && <Alert variant="error">{error}</Alert>}

          <section aria-labelledby="subs-current" className="space-y-2">
            <h3 id="subs-current" className="text-xs font-black uppercase tracking-[0.1em] text-zinc-500">
              Opções do aluno ({item.substitutes.length})
            </h3>
            {item.substitutes.length === 0 ? (
              <p className="rounded-2xl border border-dashed border-line-strong p-4 text-center text-xs text-zinc-500">Nenhuma ainda. Escolha entre as sugestões ou busque um alimento.</p>
            ) : (
              <ul className="space-y-2">
                {item.substitutes.map((substitute) => (
                  <SubstituteRow
                    key={substitute.id}
                    item={item}
                    substitute={substitute}
                    busy={busyId === substitute.id}
                    onRemove={() => void act(substitute.id, () => onRemove(item, substitute))}
                    onSaveGrams={(grams) => act(substitute.id, () => onSaveGrams(substitute, grams))}
                  />
                ))}
              </ul>
            )}
            {full && <p className="text-xs text-zinc-500">Limite de {MAX_SUBSTITUTES} opções por alimento. Tire uma para adicionar outra.</p>}
          </section>

          {ready && kcal !== null && !full && (
            <>
              <section aria-labelledby="subs-suggest" className="space-y-2">
                <h3 id="subs-suggest" className="text-xs font-black uppercase tracking-[0.1em] text-zinc-500">
                  Sugestões do mesmo grupo
                </h3>
                {suggestions.length === 0 ? (
                  <p className="text-xs text-zinc-500">Sem sugestões para este alimento. Use a busca abaixo.</p>
                ) : (
                  <ul className="space-y-2">
                    {suggestions.map((entry) => (
                      <li key={entry.food.id} className="flex items-center gap-2 rounded-2xl border border-line bg-black/20 p-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold leading-snug text-white">
                            {formatNutrient('fat_g', entry.grams)} g de {entry.food.name}
                          </p>
                          <p className="text-xs text-zinc-500">{diffText(entry.diff)}</p>
                        </div>
                        <button
                          type="button"
                          disabled={busyId !== null}
                          onClick={() => void act(entry.food.id, () => onAdd(item, entry.food, entry.grams))}
                          aria-label={`Adicionar ${entry.food.name} como substituição`}
                          className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand disabled:opacity-50"
                        >
                          <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section aria-labelledby="subs-search" className="space-y-2">
                <h3 id="subs-search" className="text-xs font-black uppercase tracking-[0.1em] text-zinc-500">
                  Buscar outro alimento
                </h3>
                <div className="relative">
                  <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" aria-hidden="true" />
                  <input
                    type="search"
                    value={query}
                    onChange={(event) => setQuery(event.target.value)}
                    placeholder="Ex.: batata doce"
                    aria-label="Buscar alimento para a substituição"
                    autoComplete="off"
                    className={`${inputClassName} pl-10`}
                  />
                </div>
                {query.trim() !== '' && (
                  <ul className="space-y-2">
                    {found.length === 0 && <li className="text-xs text-zinc-500">Nenhum alimento encontrado.</li>}
                    {found.map((food) => {
                      const grams = equivalentGrams(item.food, item.grams, food)
                      return (
                        <li key={food.id} className="flex items-center gap-2 rounded-2xl border border-line bg-black/20 p-3">
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold leading-snug text-white">{food.name}</p>
                            <p className="text-xs text-zinc-500">
                              {grams === null ? 'Sem calorias na tabela: não dá para igualar.' : `${formatNutrient('fat_g', grams)} g · ${diffText(substituteDiff(item.food, item.grams, food, grams))}`}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={grams === null || busyId !== null}
                            onClick={() => grams !== null && void act(food.id, () => onAdd(item, food, grams))}
                            aria-label={`Adicionar ${food.name} como substituição`}
                            className="flex min-h-11 shrink-0 items-center gap-1 rounded-xl bg-brand-soft px-3 text-xs font-bold text-brand disabled:opacity-40"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" /> Adicionar
                          </button>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </section>
            </>
          )}
        </div>
      )}
    </Modal>
  )
}

function SubstituteRow({
  item,
  substitute,
  busy,
  onRemove,
  onSaveGrams,
}: {
  item: MealItem
  substitute: Substitute
  busy: boolean
  onRemove: () => void
  onSaveGrams: (grams: number) => Promise<void>
}) {
  const saved = String(substitute.grams).replace('.', ',')
  const [grams, setGrams] = useState(saved)
  const [seen, setSeen] = useState(saved)
  if (saved !== seen) {
    setSeen(saved)
    setGrams(saved)
  }
  const [error, setError] = useState('')
  const value = parseAmount(grams) ?? substitute.grams
  const kcal = nutrientIn(substitute.food, 'kcal', value)
  const diff = substituteDiff(item.food, item.grams, substitute.food, value)

  const save = async () => {
    const next = parseAmount(grams)
    if (next === null || next <= 0 || next > 5000) {
      setError('Use um número de 1 a 5000 gramas.')
      return setGrams(saved)
    }
    setError('')
    if (next === substitute.grams) return
    await onSaveGrams(next)
  }

  return (
    <li className="space-y-2 rounded-2xl border border-line bg-black/20 p-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold leading-snug text-white">{substitute.food.name}</p>
          <p className="text-xs tabular-nums text-zinc-500">
            {kcal === null ? 'sem kcal na tabela' : `${formatNutrient('kcal', kcal)} kcal`} · {diffText(diff)}
          </p>
        </div>
        <button type="button" onClick={onRemove} disabled={busy} aria-label={`Tirar ${substitute.food.name} das substituições`} className={iconButton}>
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      <div className="relative w-28">
        <input
          type="text"
          inputMode="decimal"
          value={grams}
          disabled={busy}
          onChange={(event) => setGrams(event.target.value)}
          onBlur={() => void save()}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur()
          }}
          aria-label={`Gramas de ${substitute.food.name} na substituição`}
          aria-invalid={error ? true : undefined}
          className={`${inputClassName} pr-7`}
        />
        <span aria-hidden="true" className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs font-semibold text-zinc-500">
          g
        </span>
      </div>
      {error && (
        <p role="alert" className="text-xs font-semibold text-danger">
          {error}
        </p>
      )}
    </li>
  )
}
