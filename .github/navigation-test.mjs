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
    // Hold the first save until the profile form has unsaved edits.
    const id='188d6c4c-88b5-4214-a1fc-f4fff748205e'
    const path='/notes/'+id
    const item={id,kind:'note',status:'inbox',title:'',body:'Background capture',url:'',metadata:{},collections:[],
      created_at:new Date().toISOString(),updated_at:new Date().toISOString(),version:'v1',public_slug:null}
    let release, started, captures=0
    const gate=new Promise(resolve=>release=resolve)
    const saving=new Promise(resolve=>started=resolve)
    await page.route('**/api/items/'+id+'/',route=>route.fulfill({json:item}))
    await page.route('**/api/items/capture/',async route=>{
      captures++
      started()
      await gate
      await route.fulfill({status:201,json:item})
    })
    await page.goto(base+'/notes/new')
    await page.locator('.cm-content').first().click()
    const firstEditor=await page.locator('.cm-content').first().elementHandle()
    await page.evaluate(async body=>{
      const {FakeLiveServer}=await import('/src/test/liveServer.ts')
      window.WebSocket=new FakeLiveServer(()=>body).WebSocket
    },item.body)
    await page.keyboard.type(item.body)
    await Promise.race([saving, new Promise((_,reject)=>setTimeout(()=>reject(new Error('No capture')),8000))])
    await open('Settings')
    await check('/settings/profile','Profile')
    const input=dialog.getByLabel('Display name',{exact:true})
    await input.fill('Local draft')
    release()
    await page.waitForFunction(path=>history.state.usr?.background?.pathname===path,path)
    assert.equal(page.url(),base+'/settings/profile')
    assert.equal(await input.inputValue(),'Local draft')
    await page.waitForFunction(node=>!node.isConnected,firstEditor)
    assert.equal(await input.evaluate(node=>document.activeElement===node),true,'new live editor must not steal focus')
    await page.keyboard.type(' stays')
    assert.equal(await input.inputValue(),'Local draft stays')
    console.log(width, 'save and live editor handover preserved focus and unsaved edits')
    await dialog.getByRole('link',{name:'Appearance',exact:true}).click()
    await check('/settings/appearance','Appearance')
    if (width === 390) await page.reload()
    await check('/settings/appearance','Appearance')
    await page.goBack()
    await check('/settings/profile','Profile')
    await page.goBack()
    await page.waitForURL(base+path)
    await dialog.waitFor({state:'detached'})
    await page.goForward()
    await check('/settings/profile','Profile')
    await page.goForward()
    await check('/settings/appearance','Appearance')
    await dialog.getByRole('button',{name:'Close',exact:true}).click()
    await page.waitForURL(base+path)
    await dialog.waitFor({state:'detached'})
    assert.equal(captures,1)
    console.log(width, 'Back, Forward and Close after first capture returned to the saved note OK')
    assert.deepEqual(errors,[])
    await page.close()
  }
} finally { await browser.close() }
