'use client'

import { ArrowLeftRight, ChevronDown } from 'lucide-react'
import { formatNutrient } from '@/lib/nutrition'
import type { Substitute } from '@/lib/nutrition-plan'

// "Trocar por outro alimento": as opções que o nutricionista deixou para este item, já na quantidade
// equivalente. Recolhido por padrão (a tela mostra primeiro o que comer); só aparece se houver opção.
export function ItemSubstitutes({ substitutes, foodName }: { substitutes: Substitute[]; foodName: string }) {
  if (substitutes.length === 0) return null
  return (
    <details className="group mt-2">
      <summary
        aria-label={`Trocar ${foodName} por outro alimento: ${substitutes.length} ${substitutes.length === 1 ? 'opção' : 'opções'}`}
        className="flex min-h-11 cursor-pointer list-none items-center gap-2 text-sm font-bold text-brand [&::-webkit-details-marker]:hidden"
      >
        <ArrowLeftRight className="h-4 w-4" aria-hidden="true" />
        <span>
          Trocar por outro alimento <span className="font-medium text-zinc-500">({substitutes.length})</span>
        </span>
        <ChevronDown className="h-4 w-4 transition-transform motion-reduce:transition-none group-open:rotate-180" aria-hidden="true" />
      </summary>
      <ul className="mt-1 space-y-1.5 border-l-2 border-brand/30 pl-3">
        {substitutes.map((substitute) => (
          <li key={substitute.id} className="py-1">
            <p className="text-base font-bold leading-snug text-white">{substitute.portionText ?? `${formatNutrient('fat_g', substitute.grams)} g`}</p>
            <p className="text-sm text-zinc-300">
              {substitute.food.name}
              {substitute.portionText && <span className="text-zinc-500"> · {formatNutrient('fat_g', substitute.grams)} g</span>}
            </p>
          </li>
        ))}
        <li className="pb-1 text-xs text-zinc-500">Quantidades com as mesmas calorias, aproximadas.</li>
      </ul>
    </details>
  )
}
