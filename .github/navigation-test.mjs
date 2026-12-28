import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
const browser = await chromium.launch({ channel: 'chrome', headless: true })
try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({ viewport: { width, height: 850 }, reducedMotion:'reduce' })
    page.setDefaultTimeout(9000)
    page.on('framenavigated',frame=>{if(frame===page.mainFrame()) console.log('location', frame.url())})
    const errors=[]
    page.on('pageerror',error=>{errors.push(error.message);console.log('page error:',error.message)})
    await page.route('**/api/**', route => {
      const url = new URL(route.request().url()).pathname
      const json = url.endsWith('/auth/session/') ?
        {authenticated:true,user:{id:1,username:'alex',email:'',is_staff:true},welcome_seen:true,has_sample_content:true,version:'1.4.0'} :
        url.endsWith('/items/note-titles/') ? [] : { count:0, next:null, previous:null, results:[] }
      return route.fulfill({json})
    })
    const base='http://127.0.0.1:5198'
    const boards=base+'/boards?view=all#recent'
    const dialog = page.getByRole('dialog')
    const title=dialog.locator('#settings-page-title')
    const open = async (label) => {
      await page.getByRole('button',{name:'Account',exact:true}).click()
      await page.getByRole('menuitem',{name:label,exact:true}).click()
    }
    const check = async (path, label) => {
      await page.waitForURL(base+path)
      await dialog.waitFor()
      if (label) {
        await dialog.getByRole('heading',{name:label,exact:true}).waitFor()
        assert.equal(await title.innerText(),label)
      }
    }
    await page.goto(boards)
    await open('Settings')
    await check('/settings/profile','Profile')
    const links=dialog.getByRole('link').and(dialog.locator('nav a'))
    const urls=await links.evaluateAll(anchors=>anchors.map(a=>a.getAttribute('href')))
    assert.equal(new Set(urls).size,13)
    console.log(width, 'unique tab URLs',urls.join(' '))
    await dialog.getByRole('link',{name:'Appearance',exact:true}).click()
    await check('/settings/appearance','Appearance')
    await page.goBack()
    await check('/settings/profile','Profile')
    await page.goForward()
    await check('/settings/appearance','Appearance')
    await page.reload()
    await check('/settings/appearance','Appearance')
    await page.keyboard.press('Escape')
    await page.waitForURL(boards)
    await dialog.waitFor({state:'detached'})
    console.log(width,'settings, history, refresh, Escape and original URL OK')
    for (const [label,path,id] of [['About','/about','about-title'], ['Getting started','/getting-started','welcome-title']]) {
      await open(label)
      await check(path)
      await page.reload()
      await check(path)
      await dialog.locator('#'+id).waitFor()
      await page.keyboard.press('Escape')
      await page.waitForURL(boards)
      await dialog.waitFor({state:'detached'})
      console.log(width,label,'reload and close OK')
    }
    await page.goto(base+'/settings/language')
    await check('/settings/language','Language')
    await dialog.getByRole('button',{name:'Close',exact:true}).click()
    await page.waitForURL(base+'/')
    console.log(width,'pasted direct link closes to inbox OK')
    assert.deepEqual(errors,[])
    await page.close()
  }
} finally { await browser.close() }
