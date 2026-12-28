// Standalone visual check for PR 4. Run from frontend with the Vite dev server.
import assert from 'node:assert/strict'
import { mkdir, readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { createServer } from 'vite'

const require = createRequire(process.env.RUNNER_TEMP + '/screenshot-tools/package.json')
const { chromium } = require('playwright-core')
const server = await createServer({
  server: { host: '127.0.0.1', port: 5173, hmr: false },
  optimizeDeps: { include: ['lib0/decoding', 'lib0/encoding', 'y-protocols/awareness', 'y-protocols/sync'] },
})
await server.listen()
const origin = server.resolvedUrls.local[0]
const browser = await chromium.launch({ channel: 'chrome', headless: true })
console.log('Chromium version', browser.version())
await mkdir('../screenshots', { recursive: true })

// Exercise the actual note route and the existing in-memory collaboration server.
const id = '85bc93f1-302f-447b-a3cd-63fd339e2e22'
const item = {
  id, title: '', body: '', kind: 'note', status: 'inbox', metadata: {}, url: '', collections: [],
  preview_status: '', preview_image_url: null, file_url: null, version: 'v1', created_by: '',
  created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-01T12:00:00Z',
  created_via: 'web', edited_by: '', edited_via: '', edited_logo: '', created_logo: '',
  edited_at: null, public_slug: null, public_url: null, published_at: null, public_listed: true,
}

const intro = [
  'Fin de semana en Baracoa',
  'Dos días para recorrer la costa, probar el chocolate local y caminar junto al **río Toa**.',
]
const trip = [
  ...intro,
  '## Sábado por la mañana',
  'Salir temprano hacia la desembocadura del río. Antes de volver al pueblo, parar en la playa de Maguana para almorzar.',
  '## Qué llevar',
  '- [x] Reservar el alojamiento\n- [x] Cargar la cámara\n- [ ] Guardar el mapa sin conexión\n- [ ] Preparar agua y fruta',
  '> Dejar la tarde libre para caminar por el malecón.',
].join('\n\n')

async function capture(name, theme, width, height, state) {
  const page = await browser.newPage({
    viewport: { width, height }, deviceScaleFactor: width < 600 ? 2 : 1.5,
    locale: 'es-ES', colorScheme: theme, isMobile: width < 600, hasTouch: width < 600,
  })
  const errors = []
  page.on('pageerror', e => errors.push(e.message))
  page.setDefaultTimeout(20000)
  await page.addInitScript(() => {
    window.EventSource = undefined
    localStorage.setItem('brainbro:language', 'es')
  })
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/auth/session/') return route.fulfill({ json: {
      authenticated: true, user: { id: 1, username: 'demo', email: '', is_staff: false },
      language: 'es', theme, welcome_seen: true, tutorial: { started: false, done: [], closed: true },
    }})
    if (path === '/api/items/note-titles/') return route.fulfill({json: []})
    if (path === '/api/items/' + id + '/') return route.fulfill({json: item})
    return route.fulfill({json: {count: 0, next: null, previous: null, results: []}})
  })
  await page.route('**/src/main.tsx*', async route => {
    const response = await route.fetch()
    const body = "import { FakeLiveServer } from '/src/test/liveServer.ts';\n" +
      "window.WebSocket = new FakeLiveServer().WebSocket;\n" + await response.text()
    await route.fulfill({response, body})
  })
  try {
    await page.goto(origin + 'notes/' + id, {waitUntil: 'domcontentloaded'})
    const surface = page.locator('.visual-note[contenteditable="true"]')
    await surface.waitFor()
    await page.getByText('Guardada', {exact:true}).waitFor()
    await surface.evaluate((dom, md) => {
      dom.editor.commands.setContent(md, { contentType: 'markdown' })
      dom.editor.commands.focus('end', { scrollIntoView: false })
    }, state === 'menu' ? intro.join('\n\n') : trip)
    await page.evaluate(() => document.fonts.ready)
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    if (state === 'menu') {
      await page.keyboard.press('Enter')
      await page.keyboard.type('/')
      const menu = page.getByRole('listbox', {name:'Bloques básicos'})
      await menu.waitFor()
      assert.equal(await menu.getByRole('option').count(), 10)
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowDown')
      await menu.getByRole('option', {name:'Encabezado 2', selected:true}).waitFor()
    } else {
      assert.equal(await surface.getByRole('checkbox').count(), 4)
      if (state === 'format') {
        await surface.evaluate(dom => {
          const e = dom.editor
          const target = 'río Toa'
          let start
          e.state.doc.descendants((node, pos) => {
            if (node.isText && node.text.includes(target)) start = pos + node.text.indexOf(target)
          })
          if (start === undefined) throw new Error('Missing selection')
          e.view.focus()
          e.commands.setTextSelection({ from: start, to: start + target.length })
        })
        await page.getByRole('group', {name:'Formato de la selección'}).waitFor()
        await page.getByRole('button', {name:'Negrita', pressed:true}).waitFor()
      } else {
        await surface.evaluate(dom => dom.blur())
      }
    }
    await page.locator('main').evaluate(el => { el.scrollTop = 0 })
    await page.evaluate(() => document.fonts.ready)
    await page.waitForFunction(() => [...document.querySelectorAll('.popover')].every(
      el => getComputedStyle(el).visibility === 'visible' && el.getBoundingClientRect().width > 0))
    await page.mouse.move(1, 1)
    await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))))
    console.log(name, await surface.innerText(), 'errors', errors)
    assert.equal(errors.length, 0)
    const path = '../screenshots/brainbro-' + name + '.png'
    await page.screenshot({ path, animations: 'disabled', caret: 'hide' })
    const png = await readFile(path)
    console.log(path, png.length, png.readUInt32BE(16), png.readUInt32BE(20))
  } catch (error) {
    console.error(name, errors, (await page.locator('body').innerText()).slice(0, 1600))
    throw error
  } finally {
    await page.close()
  }
}

try {
  await capture('nota', 'light', 1080, 760, 'note')
  await capture('bloques', 'light', 1080, 800, 'menu')
  await capture('formato', 'dark', 1080, 760, 'format')
  await capture('movil', 'dark', 412, 880, 'note')
} finally {
  await browser.close()
  await server.close()
}
