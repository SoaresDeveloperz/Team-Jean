// Roteiro da sugestão de carga do dia: aparece quando o aluno bateu o topo das
// repetições em todas as séries no último treino, aplica com um toque, some
// quando a meta do treinador existe. As contas ficam em contas-progressao.mjs.
const { chromium } = require('playwright')
const { runAxe } = require('./a11y/run-axe.cjs')

const BASE = process.env.BASE || 'http://localhost:3200'
const results = []
const problems = []
const check = (name, condition, detail = '') => results.push(`${condition ? 'OK  ' : 'FAIL'} ${name}${condition || !detail ? '' : ` → ${detail}`}`)
async function login(page, email, password = '123456') {
  await page.goto(`${BASE}/login`)
  await page.fill('#email', email)
  await page.fill('#password', password)
  await page.click('button[type=submit]')
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

;(async () => {
  const browser = await chromium.launch()
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  page.on('pageerror', (error) => problems.push(`pageerror @ ${page.url()}: ${error.message}`))
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (!/\b(400|401|403|404|422|429)\b/.test(text) && !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/i.test(text)) problems.push(`console @ ${page.url()}: ${text}`)
  })

  // Carlos bateu 12 repetições (topo de "12") com 14 kg no treino C.
  await login(page, 'carlos@teste.com')
  await page.goto(`${BASE}/student/workout/w-c`)
  await page.waitForSelector('text=Anterior')
  const chip = page.locator('button', { hasText: 'Hoje tente 15 kg' })
  check('treino C: sugere 15 kg depois de 14 kg nas 3 séries', (await chip.count()) === 1)
  check('o texto diz o que aconteceu (completou todas as repetições com 14 kg)', ((await chip.textContent()) ?? '').includes('completou todas as repetições com 14 kg'))
  const box = await chip.boundingBox()
  check('o botão tem pelo menos 44 px de altura', box !== null && box.height >= 44, JSON.stringify(box))
  const axe = await runAxe(page)
  check('axe: treino com a sugestão sem violações', axe.length === 0, JSON.stringify(axe).slice(0, 600))
  await chip.click()
  const weights = await Promise.all([0, 1, 2].map((i) => page.inputValue(`#set-awe5-${i}-weight`)))
  check('um toque preenche a carga das 3 séries', weights.every((value) => value === '15'), weights.join())
  check('depois de aplicar, a sugestão some', (await page.locator('button', { hasText: 'Hoje tente' }).count()) === 0)

  // Maria: a última série do treino B ficou abaixo do topo, então nada é sugerido.
  await context.clearCookies()
  await page.evaluate(() => localStorage.clear())
  await login(page, 'maria@teste.com')
  await page.goto(`${BASE}/student/workout/w-b`)
  await page.waitForSelector('text=Anterior')
  check('treino B: sem sugestão quando não bateu o topo', (await page.locator('button', { hasText: 'Hoje tente' }).count()) === 0)

  await browser.close()
  console.log(results.join('\n'))
  console.log('\nPROBLEMAS DE CONSOLE/PÁGINA:', problems.length ? '\n' + problems.join('\n') : 'nenhum')
  const failed = results.filter((line) => line.startsWith('FAIL')).length
  console.log(`\n${results.length - failed} de ${results.length} verificações OK`)
  if (failed > 0 || problems.length > 0) process.exitCode = 1
})().catch((error) => {
  console.log(results.join('\n'))
  console.error('ERRO NO ROTEIRO:', error.message)
  process.exit(1)
})
