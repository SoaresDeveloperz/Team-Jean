'use client'

// Treino presencial: o treinador abre o treino do aluno e lança as cargas por ele,
// como num logbook. O treino vale para o aluno (histórico, recordes, semana).
// Usa a mesma fila do treino do aluno: sem internet espera e sobe depois, sem duplicar.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import { ArrowLeft, Check, CloudOff, CloudUpload, Dumbbell, Flag } from 'lucide-react'
import { createClient, getCurrentUser } from '@/lib/supabase/client'
import { MISSING_SESSION, friendlyError } from '@/lib/errors'
import type { AssignedWorkout } from '@/lib/types'
import { getPlannedSets, normalizeRir, normalizeWeight } from '@/lib/workouts'
import { fetchWorkoutBundle, type WorkoutBundle } from '@/lib/workout-session'
import {
  clearSyncIssue,
  enqueueWorkoutOp,
  newId,
  pendingSetIds,
  startWorkoutSync,
  useWorkoutSync,
} from '@/lib/workout-sync'
import { ExerciseBlock } from '@/components/workout/session/ExerciseBlock'
import { parseNumber, type ExerciseRow, type SetEntry } from '@/components/workout/session/types'
import { Alert } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'

function buildEntries(row: ExerciseRow, bundle: WorkoutBundle): SetEntry[] {
  const previousBySet = new Map(bundle.previousSets.filter((set) => set.assigned_exercise_id === row.id).map((set) => [set.set_number, set]))
  return getPlannedSets(row).map((plan, index) => {
    const previous = previousBySet.get(index + 1)
    return {
      setNumber: index + 1,
      type: plan.type,
      targetReps: String(plan.reps || '8-12'),
      targetRir: normalizeRir(plan.rir),
      targetWeight: normalizeWeight(plan.weight),
      weight: '',
      reps: '',
      previous: previous ? { weight: Number(previous.weight_kg) || 0, reps: Number(previous.reps) || 0 } : null,
      completed: false,
      rowId: null,
      isPR: false,
      extra: false,
    }
  })
}

export default function CoachPresentialWorkoutPage() {
  const { id: studentId } = useParams<{ id: string }>()
  const [supabase] = useState(() => createClient())
  const sync = useWorkoutSync()
  const pendingIds = useMemo(() => pendingSetIds(sync), [sync])
  const [coachId, setCoachId] = useState('')
  const [studentName, setStudentName] = useState('')
  const [workouts, setWorkouts] = useState<AssignedWorkout[] | null>(null)
  // false = o banco ainda não tem o treino-presencial.sql.
  const [ready, setReady] = useState<boolean | null>(null)
  const [error, setError] = useState('')
  const [workoutId, setWorkoutId] = useState<string | null>(null)
  const [rows, setRows] = useState<ExerciseRow[]>([])
  const [sets, setSets] = useState<Record<string, SetEntry[]>>({})
  const [loadingWorkout, setLoadingWorkout] = useState(false)
  const [finished, setFinished] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const sessionIdRef = useRef<string | null>(null)
  const setsRef = useRef(sets)
  useEffect(() => {
    setsRef.current = sets
  }, [sets])

  useEffect(() => {
    let active = true
    const load = async () => {
      const user = await getCurrentUser(supabase)
      if (!active) return
      if (!user) {
        setError(friendlyError(MISSING_SESSION, 'Não foi possível abrir o treino presencial'))
        return
      }
      setCoachId(user.id)
      void startWorkoutSync(supabase, user.id)
      const [profileResult, workoutsResult, probeResult] = await Promise.all([
        supabase.from('profiles').select('full_name, email').eq('id', studentId).maybeSingle(),
        supabase.from('assigned_workouts').select('*').eq('student_id', studentId).order('created_at', { ascending: true }),
        supabase.from('workout_sessions').select('logged_by_coach').limit(1),
      ])
      if (!active) return
      if (profileResult.error || workoutsResult.error) {
        setError(friendlyError(profileResult.error ?? workoutsResult.error, 'Não foi possível carregar o aluno'))
        return
      }
      setError('')
      setReady(!probeResult.error)
      setStudentName(profileResult.data?.full_name || profileResult.data?.email || 'Aluno')
      const all = (workoutsResult.data ?? []) as AssignedWorkout[]
      const current = all.filter((workout) => workout.is_current)
      setWorkouts(current.length > 0 ? current : all)
    }
    void load()
    return () => {
      active = false
    }
  }, [supabase, studentId, attempt])

  const openWorkout = useCallback(
    async (id: string) => {
      setLoadingWorkout(true)
      setError('')
      try {
        const bundle = await fetchWorkoutBundle(supabase, studentId, id, 12_000)
        const bundleRows = bundle.rows as ExerciseRow[]
        sessionIdRef.current = null
        setRows(bundleRows)
        setSets(Object.fromEntries(bundleRows.map((row) => [row.id, buildEntries(row, bundle)])))
        setWorkoutId(id)
      } catch (loadError) {
        setError(loadError instanceof Error ? loadError.message : friendlyError(loadError, 'Não foi possível abrir o treino'))
      } finally {
        setLoadingWorkout(false)
      }
    },
    [supabase, studentId],
  )

  const updateEntry = useCallback((rowId: string, index: number, patch: Partial<SetEntry>) => {
    setSets((previous) => ({
      ...previous,
      [rowId]: (previous[rowId] ?? []).map((entry, entryIndex) => (entryIndex === index ? { ...entry, ...patch } : entry)),
    }))
  }, [])

  // A sessão nasce na fila na primeira série marcada, no nome do aluno.
  const ensureSession = useCallback(() => {
    if (sessionIdRef.current) return sessionIdRef.current
    if (!coachId || !workoutId) return null
    const id = newId()
    sessionIdRef.current = id
    void enqueueWorkoutOp(supabase, coachId, {
      kind: 'session',
      row: { id, assigned_workout_id: workoutId, student_id: studentId, status: 'in_progress', logged_by_coach: true },
    })
    return id
  }, [supabase, coachId, studentId, workoutId])

  const toggleSet = useCallback(
    (rowId: string, index: number) => {
      const row = rows.find((item) => item.id === rowId)
      const entry = setsRef.current[rowId]?.[index]
      if (!row || !entry || !coachId) return
      setError('')
      clearSyncIssue()
      if (entry.completed) {
        updateEntry(rowId, index, { completed: false, rowId: null })
        if (entry.rowId && sessionIdRef.current) void enqueueWorkoutOp(supabase, coachId, { kind: 'unset', id: entry.rowId, sessionId: sessionIdRef.current })
        return
      }
      const suggestedWeight = entry.targetWeight ?? entry.previous?.weight ?? null
      const weightText = entry.weight.trim() || (suggestedWeight !== null ? String(suggestedWeight) : '')
      const repsText = entry.reps.trim() || (entry.previous ? String(entry.previous.reps) : String(parseInt(entry.targetReps, 10) || ''))
      const weight = Math.max(0, parseNumber(weightText))
      const reps = Math.max(0, Math.round(parseNumber(repsText)))
      if (reps <= 0) {
        setError(`Informe as repetições feitas em ${row.exercises?.name ?? 'exercício'}.`)
        return
      }
      const sessionId = ensureSession()
      if (!sessionId) return
      const setId = newId()
      updateEntry(rowId, index, { completed: true, weight: weightText, reps: String(reps), rowId: setId })
      void enqueueWorkoutOp(supabase, coachId, {
        kind: 'set',
        row: {
          id: setId,
          session_id: sessionId,
          exercise_id: row.exercise_id,
          assigned_exercise_id: row.id,
          set_number: entry.setNumber,
          weight_kg: weight,
          reps,
          rir: entry.targetRir,
          set_type: entry.type,
          completed: true,
        },
      })
    },
    [rows, supabase, coachId, updateEntry, ensureSession],
  )

  const addSet = useCallback((rowId: string) => {
    setSets((previous) => {
      const entries = previous[rowId] ?? []
      const last = entries[entries.length - 1]
      const setNumber = entries.reduce((max, entry) => Math.max(max, entry.setNumber), 0) + 1
      return {
        ...previous,
        [rowId]: [
          ...entries,
          { setNumber, type: 'working', targetReps: last?.targetReps ?? '8-12', targetRir: last?.targetRir ?? null, targetWeight: last?.targetWeight ?? null, weight: '', reps: '', previous: null, completed: false, rowId: null, isPR: false, extra: true },
        ],
      }
    })
  }, [])

  const removeExtra = useCallback((rowId: string) => {
    setSets((previous) => {
      const entries = previous[rowId] ?? []
      const last = entries[entries.length - 1]
      if (!last?.extra || last.completed) return previous
      return { ...previous, [rowId]: entries.slice(0, -1) }
    })
  }, [])

  const doneCount = Object.values(sets).reduce((total, entries) => total + entries.filter((entry) => entry.completed).length, 0)

  const finish = () => {
    const sessionId = sessionIdRef.current
    if (!sessionId || !coachId || doneCount === 0) return
    void enqueueWorkoutOp(supabase, coachId, {
      kind: 'finish',
      sessionId,
      workoutId: workoutId ?? undefined,
      patch: { completed_at: new Date().toISOString(), session_rpe: null, status: 'completed' },
    })
    setFinished(true)
  }

  const back = (
    <Link href={`/admin/students?aluno=${studentId}`} className="inline-flex min-h-11 items-center gap-2 text-sm font-bold text-zinc-300 hover:text-white">
      <ArrowLeft className="h-4 w-4" aria-hidden="true" /> Voltar para a ficha
    </Link>
  )
  const header = (
    <div className="px-1">
      {back}
      <h1 className="mt-1 font-display text-[2.25rem] font-bold uppercase leading-[0.95]">Treino presencial</h1>
      {studentName && <p className="mt-1 text-sm text-zinc-400">{studentName}</p>}
    </div>
  )
  const syncBanner =
    sync.ops.length > 0 ? (
      <div role="status" className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-xs font-semibold text-zinc-300">
        {sync.offline ? <CloudOff className="h-4 w-4 text-gold" aria-hidden="true" /> : <CloudUpload className="h-4 w-4 text-brand" aria-hidden="true" />}
        {sync.offline ? 'Sem internet: guardado neste aparelho, sobe sozinho quando voltar.' : 'Enviando…'}
      </div>
    ) : null

  if (error && workouts === null) {
    return (
      <div className="space-y-4">
        {header}
        <Alert variant="error" onRetry={() => setAttempt((value) => value + 1)}>
          {error}
        </Alert>
      </div>
    )
  }

  if (workouts === null || ready === null) {
    return (
      <div className="space-y-4">
        {header}
        <Skeleton className="h-40 rounded-3xl" />
      </div>
    )
  }

  if (!ready) {
    return (
      <div className="space-y-4">
        {header}
        <Alert variant="info">Para lançar o treino presencial, rode o arquivo supabase/treino-presencial.sql no Supabase.</Alert>
      </div>
    )
  }

  if (finished) {
    return (
      <div className="space-y-4">
        {header}
        <div className="space-y-3 rounded-3xl border border-brand/30 bg-surface p-6 text-center">
          <Check className="mx-auto h-10 w-10 text-brand" aria-hidden="true" />
          <p className="text-lg font-bold text-white">Treino lançado para {studentName}.</p>
          <p className="text-sm text-zinc-400">
            {doneCount} {doneCount === 1 ? 'série registrada' : 'séries registradas'}. O treino já conta no histórico do aluno.
          </p>
        </div>
        {syncBanner}
      </div>
    )
  }

  if (!workoutId) {
    return (
      <div className="space-y-4">
        {header}
        {error && <Alert variant="error">{error}</Alert>}
        <section aria-labelledby="escolher-treino" className="space-y-2">
          <h2 id="escolher-treino" className="px-1 text-xs font-black uppercase tracking-[0.1em] text-zinc-500">
            Qual treino o aluno vai fazer?
          </h2>
          {workouts.length === 0 ? (
            <p className="rounded-2xl border border-dashed border-line-strong p-4 text-center text-sm text-zinc-400">Este aluno ainda não tem treino ativo. Prescreva um na ficha.</p>
          ) : (
            <ul className="space-y-2">
              {workouts.map((workout) => (
                <li key={workout.id}>
                  <button
                    type="button"
                    disabled={loadingWorkout}
                    onClick={() => void openWorkout(workout.id)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-2xl border border-line bg-surface px-4 text-left text-base font-bold text-white transition hover:border-brand/40 disabled:opacity-60"
                  >
                    <Dumbbell className="h-5 w-5 shrink-0 text-brand" aria-hidden="true" />
                    {workout.name}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    )
  }

  return (
    <div className="space-y-4">
      {header}
      <p className="px-1 text-sm text-zinc-400">Preencha carga e repetições e toque no ✓ de cada série. O treino vale para o aluno.</p>
      {error && <Alert variant="error">{error}</Alert>}
      {sync.issue && <Alert variant="error">{sync.issue}</Alert>}
      {syncBanner}
      {rows.map((row, index) => (
        <ExerciseBlock
          key={row.id}
          row={row}
          index={index}
          entries={sets[row.id] ?? []}
          record={undefined}
          pendingIds={pendingIds}
          onChangeSet={updateEntry}
          onToggleSet={toggleSet}
          onAddSet={addSet}
          onRemoveExtra={removeExtra}
        />
      ))}
      <button
        type="button"
        onClick={finish}
        disabled={doneCount === 0}
        className="flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-brand text-base font-black uppercase tracking-wider text-black transition disabled:opacity-40"
      >
        <Flag className="h-5 w-5" aria-hidden="true" /> Finalizar treino de {studentName.split(' ')[0]}
      </button>
    </div>
  )
}
