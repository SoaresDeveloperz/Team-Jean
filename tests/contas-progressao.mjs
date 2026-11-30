// Contas puras da sugestão de carga do dia (src/lib/progression.ts).
// Uso: node tests/contas-progressao.mjs (também roda no roteiro "progressao").
process.removeAllListeners('warning')

const p = await import('../src/lib/progression.ts')

const results = []
const check = (name, condition, detail = '') => results.push(`${condition ? 'OK  ' : 'FAIL'} ${name}${condition || !detail ? '' : ` → ${detail}`}`)

const set = (reps, previous, extra = {}) => ({ type: 'working', targetReps: reps, targetWeight: null, completed: false, previous, ...extra })
const prev = (weight, reps) => ({ weight, reps })

check('topo da faixa "8-12" é 12', p.topOfRepRange('8-12') === 12)
check('"10" vale 10', p.topOfRepRange('10') === 10)
check('"até a falha" não tem topo', p.topOfRepRange('até a falha') === null)
check('vazio não tem topo', p.topOfRepRange('') === null)

check('abaixo de 20 kg sobe 1 kg', p.nextLoad(14) === 15)
check('a partir de 20 kg sobe 2,5 kg', p.nextLoad(60) === 62.5 && p.nextLoad(20) === 22.5)

const bateu = [set('10-12', prev(40, 12)), set('10-12', prev(40, 12)), set('10-12', prev(40, 13))]
const s = p.suggestProgression(bateu)
check('bateu o topo em todas as séries: sugere subir', s?.from === 40 && s?.to === 42.5, JSON.stringify(s))
check('uma série abaixo do topo: não sugere', p.suggestProgression([set('10-12', prev(40, 12)), set('10-12', prev(40, 11))]) === null)
check('com cargas diferentes, parte da menor', p.suggestProgression([set('8', prev(50, 8)), set('8', prev(55, 8))])?.from === 50)
check('série sem registro anterior: não sugere', p.suggestProgression([set('10', prev(40, 10)), set('10', null)]) === null)
check('carga zero (peso do corpo) não sugere', p.suggestProgression([set('10', prev(0, 10))]) === null)
check('a meta de carga do treinador manda: não sugere', p.suggestProgression([set('10', prev(40, 10), { targetWeight: 42 })]) === null)
check('série já concluída: some a sugestão', p.suggestProgression([set('10', prev(40, 10), { completed: true }), set('10', prev(40, 10))]) === null)
check('só séries de trabalho contam (aquecimento é ignorado)', p.suggestProgression([{ ...set('15', null), type: 'warmup' }, set('10', prev(40, 10))])?.to === 42.5)
check('sem série de trabalho: nada', p.suggestProgression([{ ...set('15', null), type: 'warmup' }]) === null)
check('faixa em texto livre: não sugere', p.suggestProgression([set('até a falha', prev(40, 20))]) === null)

console.log(results.join('\n'))
const failed = results.filter((line) => line.startsWith('FAIL')).length
console.log(`\n${results.length - failed} de ${results.length} verificações OK`)
if (failed > 0) process.exitCode = 1
