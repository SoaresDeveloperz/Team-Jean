// Roteiro do treino presencial: o treinador abre o treino do aluno na ficha, lança as
// cargas por ele (como um logbook), desmarca, finaliza e o treino vale para o aluno.
// Também confere o banco sem o SQL e a auditoria axe.
const path = require('path')
const fs = require('fs')
const { chromium } = require('playwright')
const { runAxe } = require('./a11y/run-axe.cjs')

const BASE = process.env.BASE || 'http://localhost:3200'
const MOCK = 'http://localhost:54321'
const OUT = path.join(__dirname, '.output', 'shots')
const results = []
const problems = []
const check = (name, condition, detail = '') => results.push(`${condition ? 'OK  ' : 'FAIL'} ${name}${condition || !detail ? '' : ` → ${detail}`}`)
const state = async () => (await fetch(`${MOCK}/__state`)).json()
const mock = (route) => fetch(`${MOCK}${route}`)
async function login(page, email, password = '123456') {
  await page.goto(`${BASE}/login`)
  await page.fill('#email', email)
  await page.fill('#password', password)
  await page.click('button[type=submit]')
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.on('pageerror', (error) => problems.push(`pageerror @ ${page.url()}: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    // Esperados: o banco sem o SQL recusa a leitura da coluna nova.
    if (!/\b(400|401|403|404|422|429)\b/.test(text) && !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/i.test(text)) problems.push(`console @ ${page.url()}: ${text}`)
  })
  const mariaSessions = async () => (await state()).workout_sessions.filter((row) => row.student_id === 'u-student' && row.logged_by_coach === true)
  const setRows = async (sessionId) => (await state()).session_sets.filter((row) => row.session_id === sessionId)

  await login(page, 'jean@teste.com')

  // ------------------------------------------------ entrada pela ficha do aluno
  await page.goto(`${BASE}/admin/students?aluno=u-student`)
  await page.waitForSelector('[role=dialog] a:has-text("Treino presencial")')
  check('ficha do aluno: botão "Treino presencial" com 44 px ou mais', (await page.locator('[role=dialog] a:has-text("Treino presencial")').evaluate((el) => el.getBoundingClientRect().height)) >= 43.5)
  await page.click('[role=dialog] a:has-text("Treino presencial")')
  await page.waitForURL('**/admin/students/u-student/presencial')
  await page.waitForSelector('text=Qual treino o aluno vai fazer?')
  const choose = await page.textContent('main')
  check('lista os treinos ativos da Maria (A e B), sem o treino antigo', choose.includes('Treino A - Peito e Tríceps') && choose.includes('Treino B - Costas') && !choose.includes('Adaptação') && choose.includes('Maria Souza'))
  const axeChoose = await runAxe(page)
  check('axe: escolha do treino sem violações', axeChoose.length === 0, JSON.stringify(axeChoose).slice(0, 600))

  // ------------------------------------------------ lançar as cargas
  await page.click('button:has-text("Treino B - Costas")')
  await page.waitForSelector('section#exercise-awe4')
  check('o treino abre com o exercício e o "Anterior" do último treino da Maria', (await page.textContent('section#exercise-awe4')).includes('50×12'))
  check('nada foi gravado antes da primeira série', (await mariaSessions()).length === 0)
  await page.fill('#set-awe4-0-weight', '60')
  await page.fill('#set-awe4-0-reps', '10')
  await page.click('section#exercise-awe4 button[aria-label="Marcar série 1 como concluída"]')
  await page.waitForSelector('section#exercise-awe4 button[aria-label="Desmarcar série 1"]')
  await page.waitForTimeout(600)
  let sessions = await mariaSessions()
  check('a sessão nasce no nome da aluna, marcada como lançada pelo treinador, em andamento', sessions.length === 1 && sessions[0].status === 'in_progress' && sessions[0].assigned_workout_id === 'w-b')
  let sets = await setRows(sessions[0].id)
  check('a série chega ao banco com 60 kg × 10', sets.length === 1 && Number(sets[0].weight_kg) === 60 && Number(sets[0].reps) === 10 && sets[0].assigned_exercise_id === 'awe4')
  // Campos vazios usam o que aparece de sugestão (o treino anterior).
  await page.click('section#exercise-awe4 button[aria-label="Marcar série 2 como concluída"]')
  await page.waitForSelector('section#exercise-awe4 button[aria-label="Desmarcar série 2"]')
  await page.waitForTimeout(500)
  sets = await setRows(sessions[0].id)
  check('série sem digitar usa a sugestão do treino anterior (52,5 kg × 10)', sets.length === 2 && sets.some((row) => Number(row.weight_kg) === 52.5 && Number(row.reps) === 10), JSON.stringify(sets.map((row) => [row.weight_kg, row.reps])))
  // Desmarcar tira do banco.
  await page.click('section#exercise-awe4 button[aria-label="Desmarcar série 2"]')
  await page.waitForSelector('section#exercise-awe4 button[aria-label="Marcar série 2 como concluída"]')
  await page.waitForTimeout(500)
  check('desmarcar apaga a série do banco', (await setRows(sessions[0].id)).length === 1)
  const axeLog = await runAxe(page)
  check('axe: treino presencial com série lançada sem violações', axeLog.length === 0, JSON.stringify(axeLog).slice(0, 600))
  await page.screenshot({ path: path.join(OUT, 'pr01-treino-presencial.png'), fullPage: true })

  // ------------------------------------------------ finalizar
  const finishButton = page.locator('button:has-text("Finalizar treino de Maria")')
  check('o botão de finalizar diz o nome do aluno e tem 44 px ou mais', (await finishButton.evaluate((el) => el.getBoundingClientRect().height)) >= 43.5)
  await finishButton.click()
  await page.waitForSelector('text=Treino lançado para Maria Souza.')
  await page.waitForTimeout(600)
  sessions = await mariaSessions()
  check('finalizar fecha a sessão como concluída, sem nota de esforço', sessions.length === 1 && sessions[0].status === 'completed' && sessions[0].session_rpe === null && Boolean(sessions[0].completed_at))
  check('a tela diz quantas séries foram registradas', (await page.textContent('main')).includes('1 série registrada'))

  // ------------------------------------------------ vale para a aluna
  await context.clearCookies()
  await page.evaluate(() => localStorage.clear())
  await login(page, 'maria@teste.com')
  await page.goto(`${BASE}/student/history`)
  await page.waitForSelector('text=Treino B - Costas')
  const countB = await page.locator('text=Treino B - Costas').count()
  check('a aluna vê o treino lançado no histórico (ao lado do que já tinha)', countB >= 2, String(countB))

  // ------------------------------------------------ sem o SQL
  await context.clearCookies()
  await page.evaluate(() => localStorage.clear())
  await mock('/__presencial/off')
  await login(page, 'jean@teste.com')
  await page.goto(`${BASE}/admin/students/u-student/presencial`)
  await page.waitForSelector('text=supabase/treino-presencial.sql')
  check('sem o SQL: aviso diz qual arquivo rodar, sem listar treinos', (await page.locator('button:has-text("Treino B - Costas")').count()) === 0)
  await mock('/__presencial/on')

  await browser.close()
  console.log(results.join('\n'))
  console.log('\nPROBLEMAS DE CONSOLE/PÁGINA:', problems.length ? '\n' + problems.join('\n') : 'nenhum')
  const failed = results.filter((line) => line.startsWith('FAIL')).length
  console.log(`\n${results.length - failed} de ${results.length} verificações OK`)
  if (failed > 0 || problems.length > 0) process.exitCode = 1
})().catch((error) => {
  console.log(results.join('\n'))
  console.log('\nPROBLEMAS:', problems.join('\n'))
  console.error('ERRO NO ROTEIRO:', error.message)
  process.exit(1)
})
