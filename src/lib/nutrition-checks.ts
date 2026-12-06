// "Comi": refeições que o aluno marcou como feitas hoje (supabase/nutricao-registro.sql).
// A marcação vale por refeição e por dia (fuso de São Paulo). Sem internet, fica no aparelho
// e sobe quando a conexão volta; o id nasce no aparelho e repetir é ignorado, então nunca duplica.
import type { createClient } from './supabase/client'
import { isNutritionSetupMissing } from './nutrition-plan'

type Supabase = ReturnType<typeof createClient>

const KEY_PREFIX = 'team-jean:nutrition-checks:'

// Dia de hoje no Brasil (AAAA-MM-DD), não o do aparelho.
export function todayInSaoPaulo(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now)
}

type Local = { day: string; ids: string[]; dirty: boolean }

export function readLocalChecks(userId: string, day: string): Local {
  try {
    const raw = window.localStorage.getItem(KEY_PREFIX + userId)
    const parsed = raw ? (JSON.parse(raw) as Partial<Local>) : null
    if (parsed && parsed.day === day && Array.isArray(parsed.ids)) {
      return { day, ids: parsed.ids.filter((id): id is string => typeof id === 'string'), dirty: parsed.dirty === true }
    }
  } catch {
    // Sem armazenamento: só não guarda para depois.
  }
  return { day, ids: [], dirty: false }
}

export function writeLocalChecks(userId: string, local: Local) {
  try {
    window.localStorage.setItem(KEY_PREFIX + userId, JSON.stringify(local))
  } catch {
    // Aba privada ou cheio: a marcação vale só enquanto a tela está aberta.
  }
}

export function clearLocalChecks() {
  try {
    Object.keys(window.localStorage)
      .filter((key) => key.startsWith(KEY_PREFIX))
      .forEach((key) => window.localStorage.removeItem(key))
  } catch {
    // Nada a apagar.
  }
}

// ready = false quando o banco ainda não tem o SQL (o botão "Comi" some).
export type LoadedChecks = { ready: boolean; ids: string[] }

// Lê do banco (ou sobe o que ficou no aparelho). Lança erro sem internet: quem chama usa a cópia local.
export async function loadChecks(supabase: Supabase, userId: string, day: string): Promise<LoadedChecks> {
  const { data, error } = await supabase.from('nutrition_meal_checks').select('meal_id').eq('student_id', userId).eq('day', day)
  if (error) {
    if (isNutritionSetupMissing(error)) return { ready: false, ids: [] }
    throw error
  }
  const server = new Set((data ?? []).map((row) => String((row as { meal_id: string }).meal_id)))
  const local = readLocalChecks(userId, day)
  if (!local.dirty) {
    const ids = [...server]
    writeLocalChecks(userId, { day, ids, dirty: false })
    return { ready: true, ids }
  }
  // Ficou algo marcado sem internet: o aparelho manda.
  const wanted = new Set(local.ids)
  for (const mealId of wanted) {
    if (server.has(mealId)) continue
    const { error: insertError } = await supabase.from('nutrition_meal_checks').insert({ id: crypto.randomUUID(), meal_id: mealId, day })
    if (insertError && insertError.code !== '23505') throw insertError
  }
  const extra = [...server].filter((mealId) => !wanted.has(mealId))
  if (extra.length > 0) {
    const { error: deleteError } = await supabase.from('nutrition_meal_checks').delete().eq('day', day).in('meal_id', extra)
    if (deleteError) throw deleteError
  }
  writeLocalChecks(userId, { day, ids: [...wanted], dirty: false })
  return { ready: true, ids: [...wanted] }
}

// Grava uma marcação no banco. true = gravou; false = sem internet (fica no aparelho).
export async function saveCheck(supabase: Supabase, mealId: string, day: string, checked: boolean): Promise<boolean> {
  try {
    if (checked) {
      const { error } = await supabase.from('nutrition_meal_checks').insert({ id: crypto.randomUUID(), meal_id: mealId, day })
      return !error || error.code === '23505'
    }
    const { error } = await supabase.from('nutrition_meal_checks').delete().eq('meal_id', mealId).eq('day', day)
    return !error
  } catch {
    return false
  }
}
