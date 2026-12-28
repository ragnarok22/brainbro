// Timing harness for PR 419. No timing thresholds in CI.
import assert from 'node:assert/strict'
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


// Exercise the actual note route and the existing in-memory collaboration server.
const id = '85bc93f1-302f-447b-a3cd-63fd339e2e22'
const item = {
  id, title: '', body: '', kind: 'note', status: 'inbox', metadata: {}, url: '', collections: [],
  preview_status: '', preview_image_url: null, file_url: null, version: 'v1', created_by: '',
  created_at: '2026-01-01T12:00:00Z', updated_at: '2026-01-01T12:00:00Z',
  created_via: 'web', edited_by: '', edited_via: '', edited_logo: '', created_logo: '',
  edited_at: null, public_slug: null, public_url: null, published_at: null, public_listed: true,
}

async function capture(name, theme, width, height) {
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
      "import { LiveNote } from '/src/notes/live.ts';\n" +
      "const write = LiveNote.prototype.setText; LiveNote.prototype.setText = function(...args) {window.live = this;return write.apply(this,args)};\n" +
      "window.WebSocket = new FakeLiveServer().WebSocket;\n" + await response.text()
    await route.fulfill({response, body})
  })
  try {
    await page.goto(origin + 'notes/' + id, {waitUntil: 'domcontentloaded'})
    const surface = page.locator('.visual-note[contenteditable="true"]')
    await surface.waitFor()
    await page.getByText('Guardada', {exact:true}).waitFor()
    await surface.evaluate(dom => {
      const block = "A note about **maps** and [[Trips|trips]]. ".padEnd(198, 'w')
      const md = new Array(1000).fill(block).join('\n\n') + 'ab'
      if (md.length !== 200000) throw Error('Incorrect fixture length')
      dom.editor.commands.setContent(md, { contentType: 'markdown' })
      dom.editor.commands.focus('end', { scrollIntoView: false })
    })
    await page.waitForFunction(() => window.live?.text.length === 200000)
    await page.evaluate(() => document.fonts.ready)
    console.log('Fixture ready, 1000 paragraphs')
    const results = await surface.evaluate(async dom => {
      const editor = dom.editor
      const live = window.live
      const raf = window.requestAnimationFrame.bind(window)
      const frame = () => new Promise(resolve => raf(resolve))
      await frame()
      await frame()
      const times = {}
      let body = live.text.toString()
      for (const count of [1, 5]) {
        for (const kind of ['local', 'remote']) {
          const samples = []
          for (let i = 0; i < 11; i++) {
            await frame()
            // Include the work scheduled for the next frame, without wall time spent waiting for vsync.
            const callbacks = new Map()
            let id = 0
            const cancel = window.cancelAnimationFrame
            window.requestAnimationFrame = cb => { callbacks.set(++id, cb); return id }
            window.cancelAnimationFrame = handle => callbacks.delete(handle)
            const t = performance.now()
            try {
              for (let j = 0; j < count; j++) {
                if (kind === 'local') editor.view.dispatch(editor.state.tr.insertText('x'))
                else live.doc.transact(() => live.text.insert(live.text.length, 'x'), 'peer')
              }
              for (const cb of [...callbacks.values()]) cb(performance.now())
              samples.push(performance.now() - t)
            } finally {
              window.requestAnimationFrame = raf
              window.cancelAnimationFrame = cancel
            }
            body += 'x'.repeat(count)
            if (live.text.toString() !== body || editor.getMarkdown() !== body) throw Error('Editor and Y.Text diverged')
          }
          const sorted = samples.slice(2).sort((a,b) => a-b)
          times[kind + count] = +sorted[4].toFixed(2)
        }
      }
      return times
    })
    console.log('BENCHMARK 200000 bytes, median milliseconds (9 samples, 2 warmups)', JSON.stringify(results))
    assert.deepEqual(errors, [])
  } catch (error) {
    console.error(name, errors, (await page.locator('body').innerText()).slice(0, 160))
    throw error
  } finally { await page.close() }
}
try { await capture('notes', 'light', 1080, 760) } finally {
  await browser.close()
  await server.close()
}
