// Sugestão de carga do dia (sobrecarga progressiva): se no último treino o aluno
// bateu o topo das repetições em TODAS as séries de trabalho, sugere subir a carga.
// Só sugere; quem decide é o aluno. Sem meta de carga do treinador (ela manda).

export type ProgressionEntry = {
  type: string
  targetReps: string
  targetWeight: number | null
  completed: boolean
  previous: { weight: number; reps: number } | null
}

export type LoadSuggestion = { from: number; to: number }

// "8-12" -> 12; "10" -> 10; "até a falha", "AMRAP" ou vazio -> null.
export function topOfRepRange(targetReps: string): number | null {
  const numbers = (targetReps.match(/\d+/g) ?? []).map(Number).filter((n) => n > 0 && n <= 100)
  return numbers.length > 0 ? Math.max(...numbers) : null
}

// shortcut: passo fixo (1 kg abaixo de 20 kg, senão 2,5 kg), não sabe se é barra ou halter; melhorar se o Jean pedir passo por exercício.
export function nextLoad(weight: number): number {
  const step = weight < 20 ? 1 : 2.5
  return Math.round((weight + step) * 10) / 10
}

export function suggestProgression(entries: ProgressionEntry[]): LoadSuggestion | null {
  const working = entries.filter((entry) => entry.type === 'working')
  if (working.length === 0) return null
  // A meta do treinador manda, e depois de começar o exercício a sugestão sai da frente.
  if (working.some((entry) => entry.targetWeight !== null || entry.completed)) return null

  let lowest = Infinity
  for (const entry of working) {
    const top = topOfRepRange(entry.targetReps)
    const previous = entry.previous
    if (top === null || !previous || previous.weight <= 0 || previous.reps < top) return null
    lowest = Math.min(lowest, previous.weight)
  }
  return { from: lowest, to: nextLoad(lowest) }
}
