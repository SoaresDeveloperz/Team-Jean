// Roteiro da nutrição: o treinador cria o plano pela ficha do aluno (responsável, metas, refeições,
// alimentos da TACO e um cadastrado à mão), a aluna vê "Alimentação" (inclusive sem internet), os
// créditos da TACO ficam só no Perfil, o banco sem o SQL e a auditoria axe nas telas novas.
// As contas puras ficam em contas-nutricao.mjs.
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
const mock = (route) => fetch(`${MOCK}${route}`)

// Menor altura (em px) entre os elementos que casam com o seletor.
const minHeight = (page, selector) =>
  page.evaluate((sel) => {
    const heights = [...document.querySelectorAll(sel)].map((el) => el.getBoundingClientRect().height)
    return heights.length ? Math.min(...heights) : 0
  }, selector)

async function login(page, who) {
  await page.goto(`${BASE}/login`)
  await page.fill('#email', `${who}@teste.com`)
  await page.fill('#password', '123456')
  await page.click('button[type=submit]')
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 60000 })
}

;(async () => {
  fs.mkdirSync(OUT, { recursive: true })
  const browser = await chromium.launch()
  const watch = (page) => {
    page.on('pageerror', (error) => problems.push(`pageerror @ ${page.url()}: ${error.message}`))
    page.on('console', (message) => {
      if (message.type() !== 'error') return
      const text = message.text()
      if (!/\b(400|401|403|404|409|422|429)\b/.test(text) && !/ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR/i.test(text)) problems.push(`console @ ${page.url()}: ${text}`)
    })
  }

  // ------------------------------------------------ o treinador monta o plano
  const jeanContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const jean = await jeanContext.newPage()
  watch(jean)
  await login(jean, 'jean')
  const dialog = '[role=dialog]'
  const top = () => jean.locator(dialog).last()
  const sheet = jean.locator('section[aria-label="Resumo do plano"]')

  // Banco sem o SQL: a aba pede para rodar os arquivos.
  await mock('/__nutricao/off')
  await jean.goto(`${BASE}/admin/students?aluno=u-student`)
  await jean.click(`${dialog} [role=tab]:has-text("Nutrição")`)
  await jean.waitForSelector(`${dialog} >> text=nutricao-plano.sql`)
  check('sem o SQL: a aba pede para rodar os arquivos de nutrição', (await jean.textContent(dialog)).includes('supabase/nutricao.sql'))
  await mock('/__nutricao/on')

  await jean.goto(`${BASE}/admin/students?aluno=u-student`)
  await jean.click(`${dialog} [role=tab]:has-text("Nutrição")`)
  await jean.waitForSelector(`${dialog} >> text=ainda não tem plano de alimentação`)
  check('aluno sem plano: convite para criar', (await jean.textContent(dialog)).includes('Maria ainda não tem plano'))

  await jean.click(`${dialog} button:has-text("Criar plano")`)
  await jean.fill('#plan-resp-name', 'Je')
  await top().getByRole('button', { name: 'Criar plano' }).click()
  await jean.waitForSelector('text=Informe o nome do nutricionista')
  check('plano sem nome do responsável é recusado com aviso (e o plano não foi criado)', (await jean.locator('section[aria-label="Resumo do plano"]').count()) === 0)
  check('não há campo de CRN', (await jean.locator('#plan-resp-crn').count()) === 0)
  await jean.fill('#plan-resp-name', 'Jean Souza')
  await jean.fill('#plan-kcal', '1800')
  await jean.fill('#plan-protein', '110')
  await jean.fill('#plan-carb', '200')
  await jean.fill('#plan-fat', '55')
  await top().getByRole('button', { name: 'Criar plano' }).click()
  await sheet.waitFor()
  check('plano criado: responsável e metas aparecem', (await top().textContent()).includes('Jean Souza') && !(await top().textContent()).includes('CRN') && (await sheet.textContent()).includes('1.800'))

  await jean.click('button:has-text("+ Almoço")')
  await jean.waitForSelector('section[aria-label="Almoço"]')
  const lunch = jean.locator('section[aria-label="Almoço"]')
  // Horário 23:59: o almoço é sempre a "próxima" refeição para a aluna nos testes.
  await jean.fill('input[aria-label="Horário de Almoço"]', '23:59')
  await jean.locator('input[aria-label="Nome da refeição Almoço"]').click()
  await jean.waitForSelector('[role=status]:has-text("Salvo ✓")')
  check('"Salvo ✓" aparece depois de salvar (e o horário ficou)', (await jean.locator('input[aria-label="Horário de Almoço"]').inputValue()) === '23:59')
  const addFood = async (query, optionText, grams, portion) => {
    await lunch.getByRole('button', { name: 'Adicionar alimento' }).click()
    await jean.fill('input[aria-label="Buscar alimento"]', query)
    await jean.getByRole('button', { name: optionText }).first().click()
    await jean.fill('#food-grams', grams)
    if (portion) await jean.fill('#food-portion', portion)
    await jean.getByRole('button', { name: 'Adicionar à refeição' }).click()
    await jean.waitForSelector('#food-grams', { state: 'detached' })
  }
  await addFood('arroz cozido', /Arroz, tipo 1, cozido/, '150', '4 colheres de servir')
  await jean.waitForSelector('input[aria-label="Gramas de Arroz, tipo 1, cozido (Almoço)"]')
  check('arroz 150 g = 192 kcal no total', (await sheet.textContent()).includes('192'), await sheet.textContent())
  await addFood('feijao carioca', /Feijão, carioca, cozido/, '100', '')
  check('com o feijão: 268 kcal', (await sheet.textContent()).includes('268'), await sheet.textContent())

  // Leite integral da TACO vem sem calorias: o total avisa que é parcial.
  await addFood('leite de vaca integral', /Leite, de vaca, integral/, '100', '')
  const partial = await sheet.textContent()
  check('alimento sem calorias na tabela: total marcado como parcial (e não some)', partial.includes('Total parcial') && partial.includes('268'), partial)

  // Cadastra à mão o que a tabela não tem.
  await lunch.getByRole('button', { name: 'Adicionar alimento' }).click()
  await jean.fill('input[aria-label="Buscar alimento"]', 'leite integral')
  await jean.getByRole('button', { name: 'Não achou? Cadastrar alimento' }).click()
  await jean.fill('#new-food-name', 'Leite integral (rótulo)')
  await jean.fill('#new-food-kcal', '61')
  await jean.fill('#new-food-protein', '3')
  await jean.fill('#new-food-carb', '4,6')
  await jean.fill('#new-food-fat', '3,3')
  await jean.getByRole('button', { name: 'Cadastrar e escolher' }).click()
  await jean.waitForSelector('#food-grams')
  await jean.waitForTimeout(200)
  check('seletor: o foco vai para o campo de gramas ao escolher o alimento', await jean.evaluate(() => document.activeElement?.id === 'food-grams'))
  await jean.getByRole('button', { name: '100 g', exact: true }).click()
  check('atalho "100 g" preenche as gramas e mostra a conta ao vivo (61 kcal)', (await jean.locator('#food-grams').inputValue()) === '100' && (await top().textContent()).includes('100 g = 61 kcal'), await top().textContent())
  check('atalho escolhido fica marcado (aria-pressed)', (await jean.getByRole('button', { name: '100 g', exact: true }).getAttribute('aria-pressed')) === 'true')
  await jean.fill('#food-grams', '0')
  await jean.getByRole('button', { name: 'Adicionar à refeição' }).click()
  await jean.waitForSelector('text=Informe as gramas, entre 1 e 5000.')
  check('0 g no seletor é recusado com aviso (e o seletor continua aberto)', (await jean.locator('#food-grams').count()) === 1)
  await jean.fill('#food-grams', '200')
  await jean.getByRole('button', { name: 'Adicionar à refeição' }).click()
  await jean.waitForSelector('input[aria-label="Gramas de Leite integral (rótulo) (Almoço)"]')
  check('alimento cadastrado à mão entra no plano (200 g = 122 kcal, total 390)', (await sheet.textContent()).includes('390'), await sheet.textContent())

  // Edita as gramas direto na linha.
  const grams = jean.locator('input[aria-label="Gramas de Arroz, tipo 1, cozido (Almoço)"]')
  await grams.fill('200')
  await grams.blur()
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('454'))
  check('mudar 150 g para 200 g de arroz atualiza o total (454 kcal)', (await sheet.textContent()).includes('454'), await sheet.textContent())
  check('cada refeição mostra o próprio total (kcal e macros)', /kcal · P [\d,.]+ · C [\d,.]+ · G [\d,.]+/.test(await lunch.textContent()), await lunch.textContent())

  // Gramas inválidas voltam ao valor salvo (nada de "abc" nem 0 no plano).
  await grams.fill('abc')
  await grams.blur()
  check('gramas inválidas ("abc") voltam ao valor salvo', (await grams.inputValue()) === '200', await grams.inputValue())
  check('gramas inválidas: aviso visível "Use um número de 1 a 5000 gramas."', (await lunch.textContent()).includes('Use um número de 1 a 5000 gramas.'))
  await grams.fill('0')
  await grams.blur()
  check('0 g volta ao valor salvo', (await grams.inputValue()) === '200', await grams.inputValue())

  // Substituições do arroz (200 g = 256 kcal): sugestões do mesmo grupo, busca, gramas editáveis e remoção.
  const subsButton = lunch.getByRole('button', { name: /^Substituições de Arroz, tipo 1, cozido \(Almoço\)/ })
  await subsButton.click()
  await jean.waitForSelector('[role=dialog] >> text=Opções do aluno (0)')
  let subsText = await top().textContent()
  check('substituições: abre vazia, com a conta do original (200 g, 256 kcal) e as sugestões do mesmo grupo', subsText.includes('200 g de Arroz, tipo 1, cozido') && subsText.includes('256 kcal') && subsText.includes('Sugestões do mesmo grupo') && subsText.includes('Pão, trigo, francês'), subsText.slice(0, 500))
  check('substituições: a sugestão mostra a quantidade com as mesmas calorias (85 g de pão) e a diferença de macros', subsText.includes('85 g de Pão, trigo, francês') && /Proteína [+−]?[\d,]+ g · Carboidrato [+−]?[\d,]+ g · Gordura/.test(subsText))
  await jean.getByRole('button', { name: 'Adicionar Pão, trigo, francês como substituição' }).click()
  await jean.waitForSelector('[role=dialog] >> text=Opções do aluno (1)')
  check('substituições: adicionar põe o pão nas opções e tira da lista de sugestões', !(await top().textContent()).includes('Adicionar Pão') && (await jean.getByRole('button', { name: 'Adicionar Pão, trigo, francês como substituição' }).count()) === 0)
  await jean.fill('input[aria-label="Buscar alimento para a substituição"]', 'batata doce')
  await jean.waitForSelector('[role=dialog] >> text=Batata, doce, cozida')
  check('substituições: a busca mostra a quantidade equivalente (330 g de batata-doce)', (await top().textContent()).includes('330 g'))
  await jean.getByRole('button', { name: 'Adicionar Batata, doce, cozida como substituição' }).click()
  await jean.waitForSelector('[role=dialog] >> text=Opções do aluno (2)')
  const breadGrams = jean.locator('input[aria-label="Gramas de Pão, trigo, francês na substituição"]')
  await breadGrams.fill('90')
  await breadGrams.blur()
  await jean.waitForFunction(() => [...document.querySelectorAll('[role=dialog]')].at(-1)?.textContent?.includes('270 kcal'))
  check('substituições: mudar as gramas do pão (90 g) atualiza as calorias (270 kcal)', (await top().textContent()).includes('270 kcal'))
  await breadGrams.fill('abc')
  await breadGrams.blur()
  check('substituições: gramas inválidas voltam ao valor salvo, com aviso', (await breadGrams.inputValue()) === '90' && (await top().textContent()).includes('Use um número de 1 a 5000 gramas.'))
  await jean.getByRole('button', { name: 'Tirar Batata, doce, cozida das substituições' }).click()
  await jean.waitForSelector('[role=dialog] >> text=Opções do aluno (1)')
  check('substituições: tirar a batata deixa só o pão', (await jean.locator('input[aria-label="Gramas de Batata, doce, cozida na substituição"]').count()) === 0)
  const minSubs = await jean.evaluate(() => Math.min(...[...[...document.querySelectorAll('[role=dialog]')].at(-1).querySelectorAll('button')].map((element) => element.getBoundingClientRect().height).filter((height) => height > 0)))
  check('substituições: botões com 44 px ou mais', minSubs >= 43.5, String(minSubs))
  const axeSubs = await runAxe(jean)
  check('axe: janela de substituições sem violações', axeSubs.length === 0, JSON.stringify(axeSubs).slice(0, 700))
  await jean.keyboard.press('Escape')
  await jean.waitForSelector('h2:has-text("Substituições")', { state: 'detached' })
  check('substituições: o botão do alimento mostra a contagem (1)', (await lunch.getByRole('button', { name: /^Substituições de Arroz, tipo 1, cozido \(Almoço\): 1/ }).count()) === 1)

  // Banco sem o nutricao-substituicoes.sql: o plano abre normal e a janela pede para rodar o arquivo.
  await mock('/__nutricao/subs-off')
  await jean.goto(`${BASE}/admin/students?aluno=u-student`)
  await jean.click(`${dialog} [role=tab]:has-text("Nutrição")`)
  await jean.waitForSelector('section[aria-label="Almoço"]')
  await jean.locator('section[aria-label="Almoço"]').getByRole('button', { name: /^Substituições de Arroz, tipo 1, cozido \(Almoço\)/ }).click()
  await jean.waitForSelector('[role=dialog] >> text=nutricao-substituicoes.sql')
  check('sem o SQL de substituições: o plano continua aberto e a janela pede para rodar o arquivo', (await jean.locator('section[aria-label="Almoço"]').count()) === 1 && (await top().textContent()).includes('supabase/nutricao-substituicoes.sql'))
  check('sem o SQL de substituições: não oferece adicionar nada', (await jean.getByRole('button', { name: /como substituição/ }).count()) === 0)
  await jean.keyboard.press('Escape')
  await jean.waitForSelector('h2:has-text("Substituições")', { state: 'detached' })
  await mock('/__nutricao/subs-on')
  await jean.goto(`${BASE}/admin/students?aluno=u-student`)
  await jean.click(`${dialog} [role=tab]:has-text("Nutrição")`)
  await jean.waitForSelector('section[aria-label="Almoço"]')

  // Regressão: editar as gramas e tocar logo na medida caseira não pode perder o foco nem o texto digitado.
  const beansGrams = jean.locator('input[aria-label="Gramas de Feijão, carioca, cozido (Almoço)"]')
  const beansPortion = jean.locator('input[aria-label="Medida caseira de Feijão, carioca, cozido (Almoço)"]')
  await beansGrams.fill('120')
  await beansPortion.click()
  await beansPortion.pressSequentially('1 concha', { delay: 40 })
  check('o campo da medida mantém o foco e o texto enquanto as gramas salvam', (await beansPortion.inputValue()) === '1 concha' && (await beansPortion.evaluate((el) => el === document.activeElement)))
  await beansGrams.click()
  await jean.waitForTimeout(900)
  check('as duas edições (gramas e medida) foram salvas', (await beansGrams.inputValue()) === '120' && (await beansPortion.inputValue()) === '1 concha')

  // Enter salva (não precisa sair do campo).
  await beansGrams.fill('130')
  await beansGrams.press('Enter')
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('477'))
  await beansGrams.fill('120')
  await beansGrams.press('Enter')
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('469'))
  check('Enter salva as gramas (130 g = 477 kcal; de volta a 120 g = 469)', (await sheet.textContent()).includes('469'))

  // Toque duplo numa sugestão cria uma refeição só.
  await jean.locator('button:has-text("+ Jantar")').dblclick()
  await jean.waitForSelector('section[aria-label="Jantar"]')
  await jean.waitForTimeout(900)
  check('toque duplo em "+ Jantar" cria uma refeição só', (await jean.locator('section[aria-label="Jantar"]').count()) === 1)
  const sameName = jean.locator('input[aria-label="Nome de outra refeição"]')
  await sameName.fill('almoço')
  await sameName.press('Enter')
  await jean.waitForTimeout(900)
  check('"Outra refeição" com nome que já existe não duplica', (await jean.locator('section[aria-label="Almoço"]').count()) === 1)

  // Vitaminas e minerais (treinador): soma do dia, com nomes técnicos e "parcial".
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('469'))
  await jean.getByRole('button', { name: 'Vitaminas e minerais' }).click()
  await jean.waitForSelector(`${dialog} >> text=Soma de todas as refeições`)
  const microsCoach = await top().textContent()
  check('vitaminas e minerais (treinador): cálcio 163 mg, parcial 3/4 (o alimento cadastrado à mão não tem o dado)', microsCoach.includes('Cálcio') && microsCoach.includes('163') && /parcial.*3\/4/.test(microsCoach), microsCoach.slice(0, 400))
  check('vitaminas e minerais (treinador): nomes técnicos e "sem dado" quando nenhum alimento tem (vitamina A)', microsCoach.includes('tiamina') && /Vitamina A[^]*sem dado/.test(microsCoach))
  await jean.waitForTimeout(500)
  const axeMicrosCoach = await runAxe(jean)
  check('axe: vitaminas e minerais do treinador sem violações', axeMicrosCoach.length === 0, JSON.stringify(axeMicrosCoach).slice(0, 700))
  await jean.keyboard.press('Escape')
  await jean.waitForTimeout(400)

  // Tirar um alimento: some na hora (com animação) e o total volta.
  await addFood('banana prata', /Banana, prata, crua/, '100', '')
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('567'))
  // Com a banana no plano, a vitamina A (RAE) passa a ter dado (16 µg), parcial em 1 de 5 itens.
  await jean.getByRole('button', { name: 'Vitaminas e minerais' }).click()
  await jean.waitForSelector(`${dialog} >> text=Soma de todas as refeições`)
  const microsBanana = await top().textContent()
  check('vitamina A (RAE) mostra 16 µg quando a banana entra (parcial 1/5)', /Vitamina A[^]*16\s*µg[^]*parcial[^]*1\/5/.test(microsBanana), microsBanana.slice(0, 500))
  await jean.keyboard.press('Escape')
  await jean.waitForTimeout(400)

  // Tirar com o banco devagar: some na hora, o foco vai para um lugar que existe e o leitor de tela ouve o aviso.
  await mock('/__nutricao/delete?ms=1500')
  await jean.getByRole('button', { name: 'Tirar Banana, prata, crua' }).click()
  await jean.waitForSelector('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]', { state: 'detached', timeout: 700 })
  check('tirar o alimento: a linha some na hora, mesmo com o banco demorando 1,5 s', true)
  check('depois de tirar, o foco vai para "Adicionar alimento" (e não se perde no corpo da página)', await jean.evaluate(() => (document.activeElement?.textContent ?? '').includes('Adicionar alimento')))
  check('o leitor de tela ouve "removido"', (await jean.locator('p.sr-only[role=status]').first().textContent()).includes('Banana, prata, crua removido do Almoço'))
  await jean.waitForTimeout(2200)
  check('e a linha não volta quando o banco confirma', (await jean.locator('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]').count()) === 0)
  await mock('/__nutricao/delete?ms=0')

  // Se o banco falha ao apagar, o alimento volta para a lista e aparece o aviso.
  await addFood('banana prata', /Banana, prata, crua/, '100', '')
  await jean.waitForSelector('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]')
  await mock('/__nutricao/delete?fail=1')
  await jean.getByRole('button', { name: 'Tirar Banana, prata, crua' }).click()
  await jean.waitForSelector('section[aria-label="Resumo do plano"] [role=alert]', { timeout: 4000 })
  await jean.waitForSelector('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]', { timeout: 4000 })
  check('exclusão que falha: o alimento volta para a lista e o aviso de erro aparece', (await jean.locator('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]').count()) === 1)
  await mock('/__nutricao/delete?fail=0')
  await jean.getByRole('button', { name: 'Tirar Banana, prata, crua' }).click()
  await jean.waitForSelector('input[aria-label="Gramas de Banana, prata, crua (Almoço)"]', { state: 'detached', timeout: 1500 })
  await jean.waitForFunction(() => document.querySelector('section[aria-label="Resumo do plano"]')?.textContent?.includes('469'))
  check('tirar de verdade: a linha some e o total volta a 469 kcal', (await sheet.textContent()).includes('469'))

  // Alvos de toque do treinador: pelo menos 44 px.
  const coachTargets = Math.min(
    await minHeight(jean, 'button[aria-label^="Tirar"]'),
    await minHeight(jean, 'section[aria-label="Almoço"] button'),
    await minHeight(jean, 'section[aria-label="Almoço"] input'),
  )
  check('alvos de toque da aba do treinador têm 44 px ou mais', coachTargets >= 43.5, String(coachTargets))

  await jean.waitForTimeout(900)
  await jean.screenshot({ path: path.join(OUT, 'nu01-treinador-plano.png') })
  const axeCoach = await runAxe(jean)
  check('axe: aba Nutrição do treinador sem violações', axeCoach.length === 0, JSON.stringify(axeCoach).slice(0, 700))

  await lunch.getByRole('button', { name: 'Adicionar alimento' }).click()
  await jean.fill('input[aria-label="Buscar alimento"]', 'pao')
  await jean.waitForSelector(`${dialog} >> text=Pão, trigo, francês`)
  await jean.waitForTimeout(500)
  const axePicker = await runAxe(jean)
  check('axe: busca de alimentos sem violações', axePicker.length === 0, JSON.stringify(axePicker).slice(0, 700))
  await jean.keyboard.press('Escape')

  // ------------------------------------------------ tela "Nutrição" do treinador (todos os alunos)
  await jean.goto(`${BASE}/admin`)
  await jean.click('a[aria-label="Nutrição dos alunos"]')
  await jean.waitForURL('**/admin/nutrition')
  await jean.waitForSelector('main h1:has-text("Nutrição")')
  await jean.waitForSelector('main button:has-text("Maria Souza")')
  const mariaRow = jean.locator('main button', { hasText: 'Maria Souza' })
  const carlosRow = jean.locator('main button', { hasText: 'Carlos Lima' })
  check('lista: Maria aparece com a meta e as refeições do plano', (await mariaRow.textContent()).includes('1.800') && (await mariaRow.textContent()).includes('kcal de meta') && (await mariaRow.textContent()).includes('refeiç'))
  check('lista: Carlos aparece sem plano, com "Criar plano"', (await carlosRow.textContent()).includes('Ainda sem plano') && (await carlosRow.textContent()).includes('Criar plano'))
  await jean.click('main [role=radio]:has-text("Sem plano")')
  check('filtro "Sem plano" mostra só o Carlos', (await jean.locator('main button:has-text("Maria Souza")').count()) === 0 && (await carlosRow.count()) === 1)
  await jean.click('main [role=radio]:has-text("Com plano")')
  check('filtro "Com plano" mostra só a Maria', (await carlosRow.count()) === 0 && (await mariaRow.count()) === 1)
  await jean.click('main [role=radio]:has-text("Todos")')
  await jean.fill('main input[aria-label="Buscar aluno"]', 'carl')
  check('busca acha o Carlos e esconde a Maria', (await carlosRow.count()) === 1 && (await mariaRow.count()) === 0)
  await jean.fill('main input[aria-label="Buscar aluno"]', '')
  await mariaRow.click()
  await jean.waitForSelector(`${dialog} section[aria-label="Resumo do plano"]`)
  check('tocar na aluna abre o plano para administrar', (await top().textContent()).includes('Maria'))
  await jean.keyboard.press('Escape')
  await jean.waitForSelector(dialog, { state: 'detached' })
  await jean.setViewportSize({ width: 1440, height: 900 })
  await jean.goto(`${BASE}/admin/nutrition`)
  check('computador: o menu lateral tem a Nutrição', await jean.isVisible('aside nav[aria-label="Menu do treinador"] a:has-text("Nutrição")'))
  await jean.setViewportSize({ width: 390, height: 844 })
  await mock('/__nutricao/off')
  await jean.goto(`${BASE}/admin/nutrition`)
  await jean.waitForSelector('main >> text=nutricao-plano.sql')
  check('sem o SQL: a tela avisa o que rodar e ainda lista os alunos', (await jean.locator('main button:has-text("Maria Souza")').count()) === 1)
  await mock('/__nutricao/on')

  // ------------------------------------------------ a aluna vê "Alimentação"
  const mariaContext = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const maria = await mariaContext.newPage()
  watch(maria)
  await login(maria, 'maria')
  await maria.goto(`${BASE}/student/today`)
  await maria.waitForSelector('h1:has-text("Fala,")')
  const todayLink = maria.locator('nav[aria-label="Menu do aluno"] a[href="/student/nutrition"]')
  const linkHeight = await todayLink.evaluate((el) => el.getBoundingClientRect().height)
  check('a aba "Dieta" da barra de baixo tem 44 px ou mais de altura', linkHeight >= 43.5, String(linkHeight))
  await todayLink.click()
  await maria.waitForSelector('h1:has-text("Alimentação")')
  await maria.waitForSelector('section[aria-labelledby]')
  await maria.waitForFunction(() => document.querySelector('main')?.textContent?.includes('469'))
  let text = await maria.textContent('main')
  check('a aluna vê o plano: refeição, medida caseira e gramas', text.includes('Almoço') && text.includes('4 colheres de servir') && text.includes('200 g') && text.includes('Arroz, tipo 1, cozido'))
  check('mostra o responsável técnico, sem CRN', text.includes('Jean Souza') && !text.includes('CRN'))
  check('aviso: valores aproximados e seguir as orientações do médico', text.includes('Valores aproximados. Siga também as orientações do seu médico.'))
  const mealTexts = await maria.locator('section[aria-labelledby]').allTextContents()
  check('por refeição só aparecem calorias (nada de carboidrato, proteína ou gordura)', mealTexts.length >= 1 && mealTexts.every((meal) => !/carboidrato|proteína|gordura/i.test(meal)), mealTexts.join(' || ').slice(0, 300))
  check('refeição vazia (Jantar) não aparece para a aluna', !text.includes('Jantar') && !text.includes('Nada nesta refeição ainda.'))
  check('responsável técnico em letra legível, perto do topo', (await maria.locator('p:has-text("Plano de Jean Souza")').first().evaluate((el) => parseFloat(getComputedStyle(el).fontSize))) >= 14)
  check('resumo do dia: calorias em número grande e metas do plano, sem barras para "encher"', (await maria.locator('[role=progressbar]').count()) === 0 && text.includes('469') && text.includes('Meta do plano: 1.800 kcal') && text.includes('meta 110 g'), text.slice(0, 400))
  check('"Próxima" refeição marcada pelo horário (Almoço 23:59)', text.includes('Próxima') && text.includes('23:59'))
  const subsSummary = maria.locator('details', { hasText: 'Trocar por outro alimento' })
  check('aluna: "Trocar por outro alimento (1)" aparece recolhido só no arroz', (await subsSummary.count()) === 1 && (await subsSummary.evaluate((element) => !element.open)) && (await subsSummary.textContent()).includes('(1)'))
  await subsSummary.locator('summary').click()
  const subsStudent = await subsSummary.textContent()
  check('aluna: a opção mostra a quantidade (90 g) e o nome, sem macros', subsStudent.includes('90 g') && subsStudent.includes('Pão, trigo, francês') && subsStudent.includes('mesmas calorias') && !/proteína|carboidrato|gordura/i.test(subsStudent), subsStudent)
  check('aluna: o botão "Trocar por outro alimento" tem 44 px ou mais', (await subsSummary.locator('summary').evaluate((element) => element.getBoundingClientRect().height)) >= 43.5)
  // ------------------------------------------------ "Comi": marcar a refeição e acompanhar o dia
  const checksNow = async () => (await (await fetch(`${MOCK}/__state`)).json()).nutrition_meal_checks
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' })
  const comi = maria.locator('section[aria-labelledby]', { hasText: 'Almoço' }).locator('button[aria-pressed]')
  const pressed = (value) => maria.waitForFunction((expected) => [...document.querySelectorAll('button[aria-pressed]')].some((button) => button.getAttribute('aria-pressed') === expected), value)
  const serverHas = async (count) => {
    for (let i = 0; i < 25; i += 1) {
      if ((await checksNow()).length === count) return true
      await maria.waitForTimeout(200)
    }
    return false
  }
  check('"Comi": o plano começa com 0 comido e sem refeição marcada', text.includes('Hoje você já comeu') && text.includes('de 1.800 kcal') && (await comi.getAttribute('aria-pressed')) === 'false')
  check('"Comi": o botão tem 44 px ou mais de altura e diz a refeição para o leitor de tela', (await comi.evaluate((element) => element.getBoundingClientRect().height)) >= 43.5 && (await comi.textContent()).includes('Almoço'))
  await comi.click()
  await pressed('true')
  const afterLunch = await maria.textContent('main')
  check('"Comi": marcar o almoço soma as calorias ao dia e mostra quanto comeu de cada macro', !/\b0 de 1\.800 kcal/.test(afterLunch) && /comeu [\d,.]+ g/.test(afterLunch), afterLunch.slice(0, 500))
  check('"Comi": a marcação chega ao banco, com o aluno e o dia de hoje', await (async () => { await serverHas(1); const rows = await checksNow(); return rows.length === 1 && rows[0].student_id === 'u-student' && rows[0].day === today })())
  await maria.reload()
  await maria.waitForSelector('button[aria-pressed="true"]')
  check('"Comi": depois de recarregar a refeição continua marcada', (await comi.getAttribute('aria-pressed')) === 'true')
  // Sem internet: a marcação fica no aparelho e sobe quando a conexão volta, sem duplicar.
  const goOffline = () => maria.route('**/rest/v1/nutrition_meal_checks**', (route) => (route.request().method() === 'GET' ? route.continue() : route.abort()))
  const goOnline = async () => {
    await maria.unroute('**/rest/v1/nutrition_meal_checks**')
    await maria.evaluate(() => window.dispatchEvent(new Event('online')))
  }
  await goOffline()
  await comi.click()
  await pressed('false')
  await maria.waitForTimeout(300)
  check('sem internet: desmarcar aparece na tela, mas o banco ainda tem a marcação', (await checksNow()).length === 1)
  await goOnline()
  check('ao voltar a internet: a desmarcação chega ao banco', await serverHas(0))
  await goOffline()
  await comi.click()
  await pressed('true')
  await maria.waitForTimeout(300)
  check('sem internet: marcar aparece na tela, mas o banco ainda não recebeu', (await checksNow()).length === 0)
  await goOnline()
  check('ao voltar a internet: a marcação sobe', await serverHas(1))
  await maria.evaluate(() => window.dispatchEvent(new Event('online')))
  await maria.waitForTimeout(500)
  check('reenviar não duplica', (await checksNow()).length === 1)
  await comi.click()
  await pressed('false')
  check('desmarcar com internet apaga a marcação do banco', await serverHas(0))
  await comi.click()
  await pressed('true')
  check('marcar de novo grava uma só vez', await serverHas(1))
  const axeChecks = await runAxe(maria)
  check('axe: tela Alimentação com a refeição marcada sem violações', axeChecks.length === 0, JSON.stringify(axeChecks).slice(0, 700))
  // Banco sem o SQL do registro: o botão "Comi" some e o plano segue normal.
  await mock('/__nutricao/checks-off')
  await maria.reload()
  await maria.waitForSelector('section[aria-labelledby]')
  await maria.waitForTimeout(400)
  text = await maria.textContent('main')
  check('sem o SQL do "Comi": o plano abre, sem botão nem barra do dia', text.includes('4 colheres de servir') && (await maria.locator('button[aria-pressed]').count()) === 0 && !text.includes('Hoje você já comeu'))
  await mock('/__nutricao/checks-on')
  await maria.reload()
  await maria.waitForSelector('button[aria-pressed="true"]')
  text = await maria.textContent('main')

  check('total parcial avisado numa frase só (leite sem calorias na TACO), sem lista de nutrientes', text.includes('Alguns alimentos não têm todos os dados; o total real pode ser um pouco maior.') && !/Total parcial/.test(text))
  // Vitaminas e minerais do dia (recolhido; abre ao tocar).
  const microsButton = maria.getByRole('button', { name: 'Vitaminas e minerais do dia' })
  check('vitaminas e minerais começam recolhidos', (await microsButton.getAttribute('aria-expanded')) === 'false' && !text.includes('Cálcio'))
  await microsButton.click()
  await maria.waitForSelector('text=Não é meta: serve para conversar com o seu nutricionista.')
  const microsStudent = await maria.textContent('main')
  check('vitaminas e minerais (aluna): cálcio 163 mg com selo "parcial"; vitamina A fica de fora (ninguém tem o dado)', microsStudent.includes('Cálcio') && microsStudent.includes('163') && microsStudent.includes('parcial') && !microsStudent.includes('Vitamina A'), microsStudent.slice(-700))
  check('vitaminas e minerais (aluna): grupos e nomes simples, sem metas nem barras', microsStudent.includes('Minerais') && microsStudent.includes('Vitaminas') && microsStudent.includes('Do rótulo') && microsStudent.includes('Vitamina B1') && (await maria.locator('[role=progressbar]').count()) === 0)
  check('créditos da TACO NÃO ficam nas telas de nutrição', !/TACO|Tabela Brasileira/i.test(text))
  await maria.waitForTimeout(1200)
  await maria.screenshot({ path: path.join(OUT, 'nu02-aluna-alimentacao.png'), fullPage: true })
  const axeStudent = await runAxe(maria)
  check('axe: tela Alimentação sem violações', axeStudent.length === 0, JSON.stringify(axeStudent).slice(0, 700))

  // 320 px: nada estoura para o lado e os alvos de toque têm 44 px.
  await maria.setViewportSize({ width: 320, height: 640 })
  await maria.waitForTimeout(300)
  const narrow = await maria.evaluate(() => ({ overflow: document.documentElement.scrollWidth > window.innerWidth + 1 }))
  check('320 px: sem rolagem para o lado', !narrow.overflow)
  await maria.setViewportSize({ width: 390, height: 844 })

  // Movimento reduzido: as entradas (rise/pop) viram troca imediata; com movimento normal, os itens entram animados.
  await maria.emulateMedia({ reducedMotion: 'reduce' })
  await maria.reload()
  await maria.waitForSelector('section[aria-labelledby]')
  await maria.waitForTimeout(200)
  const slowEntrances = await maria.evaluate(() => document.getAnimations().filter((animation) => ['rise', 'pop'].includes(animation.animationName) && (animation.effect.getComputedTiming().duration > 1 || animation.effect.getComputedTiming().delay > 0)).length)
  const looping = await maria.evaluate(() => document.getAnimations().filter((animation) => animation.effect.getComputedTiming().iterations === Infinity && !(animation.animationName ?? '').includes('spin') && !(animation.animationName ?? '').includes('shimmer')).length)
  check('movimento reduzido: entradas sem duração nem atraso e nada em loop', slowEntrances === 0 && looping === 0, `${slowEntrances} lentas, ${looping} em loop`)
  await maria.emulateMedia({ reducedMotion: 'no-preference' })
  await maria.reload()
  const entered = await maria.waitForFunction(() => document.getAnimations().some((animation) => animation.animationName === 'rise'), null, { timeout: 4000 }).then(() => true, () => false)
  check('movimento normal: os itens da refeição entram animados (rise)', entered)

  // Sem internet (o servidor some): abre pela cópia do aparelho.
  await maria.route('**/rest/v1/nutrition_**', (route) => route.abort())
  await maria.reload()
  await maria.waitForSelector('text=Mostrando a cópia deste aparelho')
  text = await maria.textContent('main')
  check('sem internet: abre pela cópia do aparelho e avisa', text.includes('4 colheres de servir') && text.includes('Mostrando a cópia deste aparelho'))
  await maria.unroute('**/rest/v1/nutrition_**')

  // Créditos da TACO: no fim do Perfil.
  await maria.goto(`${BASE}/student/profile`)
  await maria.waitForSelector('text=Valores nutricionais')
  check('créditos da TACO no fim do Perfil', (await maria.textContent('main')).includes('Tabela Brasileira de Composição de Alimentos (TACO), 4ª edição revisada e ampliada, NEPA/UNICAMP, 2011'))

  // Sair da conta apaga a cópia do plano deste aparelho.
  const before = await maria.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('team-jean:alimentacao:')).length)
  await maria.click('[aria-label="Sair da conta"]')
  await maria.waitForURL(/\/login/)
  const after = await maria.evaluate(() => Object.keys(window.localStorage).filter((key) => key.startsWith('team-jean:alimentacao:')).length)
  check('sair da conta apaga a cópia do plano do aparelho', before === 1 && after === 0, `${before} → ${after}`)

  // ------------------------------------------------ o treinador apaga o plano
  await jean.goto(`${BASE}/admin/students?aluno=u-student`)
  await jean.click(`${dialog} [role=tab]:has-text("Nutrição")`)
  await jean.getByRole('button', { name: 'Editar', exact: true }).click()
  await top().getByRole('button', { name: 'Apagar plano de Maria' }).click()
  await top().getByRole('button', { name: 'Apagar', exact: true }).click()
  await jean.waitForSelector(`${dialog} >> text=ainda não tem plano de alimentação`)
  check('treinador apaga o plano e volta ao convite', (await jean.textContent(dialog)).includes('Maria ainda não tem plano') && (await jean.locator('section[aria-label="Resumo do plano"]').count()) === 0)
  await login(maria, 'maria')
  await maria.goto(`${BASE}/student/nutrition`)
  await maria.waitForSelector('text=ainda não foi montado')
  check('sem plano, a aluna vê "ainda não foi montado" e nenhuma refeição', (await maria.textContent('main')).includes('ainda não foi montado') && (await maria.locator('section[aria-labelledby]').count()) === 0)
  await maria.goto(`${BASE}/student/today`)
  await maria.waitForSelector('h1:has-text("Fala,")')
  check('sem plano, a aba "Dieta" some da barra', (await maria.locator('nav[aria-label="Menu do aluno"] a[href="/student/nutrition"]').count()) === 0)

  // O único 500 esperado é o da exclusão que o roteiro faz falhar de propósito.
  const expected500 = problems.findIndex((problem) => /status of 500/.test(problem))
  if (expected500 >= 0) problems.splice(expected500, 1)
  check('sem erro de página', problems.length === 0, problems.join(' | '))
  await browser.close()
  console.log(results.join('\n'))
  const failed = results.filter((line) => line.startsWith('FAIL')).length
  console.log(`\n${results.length - failed} de ${results.length} verificações OK`)
  if (failed > 0) process.exitCode = 1
})().catch((error) => {
  console.error(error)
  process.exit(1)
})
