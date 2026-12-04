// 수정 화면(pb_public/admin.html)을 실제 브라우저로 눌러 본다. 사용: node check_admin.js
// 임시 폴더로 빈 서버(127.0.0.1:8094)를 잠깐 띄워 검사하므로 켜 둔 서버(8090)나 샘플 매장은 건드리지 않는다.
// 필요한 것: pocketbase 실행 파일(다른 위치면 POCKETBASE 환경 변수), Playwright(npm i playwright, npx playwright install chromium).
// 확인하는 것: 첫 계정 만들기, 가격 "4,500원" 읽기, 가격 10배 확인창, 100원 단위 경고, 저장 중 버튼 잠금,
// 어느 TV 화면에 나오는지 안내, 큰 사진을 1920px(배경·홍보는 3840px)로 줄여 올림, 품절 목록과 품절 풀기, 메뉴가 있는 구역 지우기 막기,
// TV 미리보기, TV가 쓰는 화면 지우기 확인(TV 이름), 폰 크기에서 옆으로 넘치지 않음, 서버 꺼짐 안내(B-11)와 끊긴 저장 다시 읽기(M-24), 시계 경고(B-13), 끝난 로그인(B-12),
// 화면 상한 넘는 메뉴(M-38), 화면 구성 확인·되돌리기(M-37), 끊긴 TV(B-37), 비밀번호 바뀜 알림(R-13), 이 서버 이름(M-41), 다시 로그인.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')
const { chromium } = require('playwright')

const BASE = 'http://127.0.0.1:8094'
const PB = process.env.POCKETBASE || path.join(__dirname, 'pocketbase.exe')
const SHOTS = process.env.SHOTS // 화면 사진을 남길 폴더(선택)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const EMAIL = 'owner@menu.test', PASSWORD = 'password-1234'

async function call(method, url, body, headers = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) },
    body: body && JSON.stringify(body),
  })
  const text = await res.text()
  assert.ok(res.status < 300, `${method} ${url}: ${res.status} ${text}`)
  return text ? JSON.parse(text) : {}
}

async function main(browser) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 768 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  // 확인창: answers 앞에서부터 하나씩 꺼내 답한다(비면 확인)
  const dialogs = [], answers = []
  page.on('dialog', (d) => {
    dialogs.push(d.message())
    return answers.shift() === 'dismiss' ? d.dismiss() : d.accept()
  })
  const msg = (text) => page.waitForFunction((t) => document.getElementById('msg').textContent.indexOf(t) >= 0, text, { timeout: 10000 })
    .catch(async () => assert.fail(`안내 "${text}"가 안 나옴. 지금 안내: ${await page.textContent('#msg')}`))
  const idle = () => page.waitForFunction(() => !document.querySelector('#app button:disabled'), null, { timeout: 10000 })
  const shot = async (name) => { if (SHOTS) await page.screenshot({ path: path.join(SHOTS, name + '.png'), fullPage: true }) }

  let token = null
  const api = async (url) => {
    if (!token) token = (await call('POST', '/api/collections/users/auth-with-password', { identity: EMAIL, password: PASSWORD })).token
    return call('GET', url, null, { Authorization: token })
  }
  const items = async () => (await api('/api/collections/items/records?sort=sort_order')).items
  const send0 = async (method, url, body) => { await api('/api/collections/items/records'); return call(method, url, body, { Authorization: token }) }

  // ── 첫 계정 ──
  await page.goto(BASE + '/admin.html')
  await shot('1-login')
  await page.fill('#email', EMAIL)
  await page.fill('#password', PASSWORD)
  await page.fill('#storeName', '검사카페')
  await page.click('#signUp')
  await msg('설치를 마쳤습니다')
  await page.waitForSelector('#sections .row')

  // ── 구역 ──
  await page.locator('#sections .row').last().locator('input').first().fill('커피')
  await page.locator('#sections .row').last().getByRole('button', { name: '추가' }).click()
  await msg('구역을 추가했습니다')
  await idle()
  assert.match(await page.locator('#sections .row').first().textContent(), /TV에 안 나옴/)

  // ── 메뉴 추가: "4,500원"으로 넣어도 4500 ──
  let row = page.locator('#items .row').last()
  await row.locator('input[placeholder="메뉴 이름"]').fill('아메리카노')
  await row.locator('input.price').first().fill('4,500원')
  assert.strictEqual(await row.locator('.won').first().textContent(), '4,500원')
  assert.strictEqual(await row.locator('input.price').first().getAttribute('inputmode'), 'numeric')
  await row.getByRole('button', { name: '추가' }).click()
  await msg('이 구역은 어느 화면에도 없어 TV에 나오지 않습니다')
  await idle()
  assert.deepStrictEqual((await items())[0].prices, [{ label: null, amount: 4500 }])

  // 100원 단위가 아니면 묻고, 아니오면 저장하지 않는다
  row = page.locator('#items .row').last()
  await row.locator('input[placeholder="메뉴 이름"]').fill('쿠키')
  await row.locator('input.price').first().fill('4550')
  answers.push('dismiss')
  await row.getByRole('button', { name: '추가' }).click()
  await msg('저장하지 않았습니다')
  assert.match(dialogs[dialogs.length - 1], /4,550원은 100원 단위가 아닙니다/)
  assert.strictEqual((await items()).length, 1)

  // ── 가격 10배: 확인창, 아니오면 그대로, 예면 저장 ──
  row = page.locator('#items .row').first()
  await row.locator('input.price').first().fill('45000')
  answers.push('dismiss')
  await row.getByRole('button', { name: '저장' }).click()
  await msg('저장하지 않았습니다')
  assert.strictEqual(dialogs[dialogs.length - 1], '4,500원 → 45,000원, 맞나요?')
  assert.strictEqual((await items())[0].prices[0].amount, 4500)
  answers.push('accept')
  await row.getByRole('button', { name: '저장' }).click()
  await msg('메뉴를 저장했습니다')
  await idle()
  assert.strictEqual((await items())[0].prices[0].amount, 45000)
  console.log('  가격: "4,500원" → 4500, 10배 확인창, 100원 단위 경고')

  // ── 화면 1(사진 격자)에 커피 구역 넣기 ──
  await page.getByRole('button', { name: '화면 더하기' }).click()
  await page.locator('#screens .row').last().getByLabel('커피').check()
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('[번호가 TV에 안 나와도 저장]') // 번호 띠를 안 켰다(M-52)
  await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).locator('input').check()
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('화면 구성을 저장했습니다')
  await idle()
  assert.match(await page.locator('#sections .row').first().textContent(), /TV 화면 1번/)

  // 사진 없는 메뉴는 격자 화면에 안 나온다고 알린다. 이름이 길면 경고(저장은 된다)
  row = page.locator('#items .row').first()
  await row.locator('input[placeholder="메뉴 이름"]').fill('아메리카노 아주 진하게 내린 큰 컵 한정판')
  await row.getByRole('button', { name: '저장' }).click()
  await msg('사진이 없어 TV에 나오지 않습니다')
  await msg('이름이 20자를 넘어')
  await idle()
  row = page.locator('#items .row').first()
  await row.locator('input[placeholder="메뉴 이름"]').fill('아메리카노')

  // ── 큰 사진: 브라우저가 1920px JPEG로 줄여 올린다 ──
  const big = Buffer.from(await page.evaluate(() => {
    const c = document.createElement('canvas')
    c.width = 4032; c.height = 3024
    const g = c.getContext('2d')
    const d = g.createImageData(c.width, c.height) // 잘 안 눌리는 잡음 사진(실제 폰 사진처럼 몇 MB)
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = (i >> 6) % 256; d.data[i + 1] = Math.random() * 255; d.data[i + 2] = 128; d.data[i + 3] = 255
    }
    g.putImageData(d, 0, 0)
    return new Promise((r) => c.toBlob((b) => {
      const f = new FileReader()
      f.onload = () => r(f.result.split(',')[1])
      f.readAsDataURL(b)
    }, 'image/jpeg', 0.95))
  }), 'base64')
  await row.locator('input[type=file]').setInputFiles({ name: 'big.jpg', mimeType: 'image/jpeg', buffer: big })
  await row.locator('.note', { hasText: '줄임' }).waitFor({ timeout: 10000 })
  assert.ok(await row.locator('img').first().isVisible(), '고른 사진 미리보기가 안 보임')
  // 저장하는 동안: 누른 버튼은 "저장 중…", 화면의 버튼은 모두 잠김
  await page.evaluate(() => {
    window.__busy = []
    new MutationObserver(() => {
      const b = Array.prototype.some.call(document.querySelectorAll('#app button'), (x) => x.textContent === '저장 중…')
      if (b) window.__busy.push(document.querySelectorAll('#app button:not(:disabled)').length)
    }).observe(document.getElementById('app'), { subtree: true, childList: true, characterData: true, attributes: true })
  })
  await row.getByRole('button', { name: '저장' }).click()
  await msg('이 메뉴는 TV 1번 화면에 나옵니다')
  await idle()
  const busy = await page.evaluate(() => window.__busy)
  assert.ok(busy.length && busy.every((n) => n === 0), `저장 중 버튼 잠금이 안 됨: ${JSON.stringify(busy)}`)
  const saved = (await items())[0]
  assert.ok(saved.photo, '사진이 저장되지 않음')
  const photoUrl = `/api/files/${saved.collectionId}/${saved.id}/${saved.photo}`
  const stored = await page.evaluate(async (u) => {
    const blob = await (await fetch(u)).blob()
    const bmp = await createImageBitmap(blob)
    return { size: blob.size, width: bmp.width, height: bmp.height }
  }, photoUrl)
  assert.strictEqual(stored.width, 1920)
  assert.strictEqual(stored.height, 1440)
  assert.ok(stored.size < big.length / 2, `사진이 줄지 않음: ${big.length} → ${stored.size}`)
  console.log(`  사진: 4032×3024 ${(big.length / 1e6).toFixed(1)}MB → ${stored.width}×${stored.height} ${(stored.size / 1e6).toFixed(2)}MB`)
  // 배경·홍보 이미지는 화면 전체에 깔리므로 4K 기준(긴 변 3840px)으로 줄인다
  const full = await page.evaluate(async () => {
    const c = document.createElement('canvas')
    c.width = 6000; c.height = 3000
    c.getContext('2d').fillRect(0, 0, 10, 10)
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'))
    const out = await shrinkPhoto(new File([blob], 'wide.png', { type: 'image/png' }), FULL_SIDE)
    const bmp = await createImageBitmap(out)
    return [bmp.width, bmp.height, out.type]
  })
  assert.deepStrictEqual(full, [3840, 1920, 'image/jpeg'], `배경·홍보 이미지가 3840px로 줄지 않음: ${full}`)
  await shot('2-pos-1366')

  // ── 품절 목록과 품절 풀기 ──
  assert.match(await page.textContent('#soldout'), /품절인 메뉴가 없습니다/)
  await page.locator('#items .row').first().getByLabel('품절').check()
  await page.locator('#soldout', { hasText: '지금 품절 1개: 아메리카노' }).waitFor({ timeout: 10000 })
  await idle()
  await page.locator('#soldout').getByRole('button', { name: '품절 풀기' }).click()
  await page.locator('#soldout', { hasText: '품절인 메뉴가 없습니다' }).waitFor({ timeout: 10000 })
  await idle()

  // ── 메뉴가 있는 구역은 지우지 않는다(확인창도 없이 안내만) ──
  const before = dialogs.length
  await page.locator('#sections .row').first().getByRole('button', { name: '삭제' }).click()
  await msg('메뉴 1개가 있습니다. 메뉴를 다른 구역으로 옮기거나 지운 뒤 구역을 지워 주세요.')
  assert.strictEqual(dialogs.length, before)
  assert.strictEqual((await api('/api/collections/sections/records')).items.length, 1)
  console.log('  구역 지우기 막힘, 품절 목록, 저장 중 잠금, 어느 화면에 나오는지 안내')

  // ── TV 미리보기 ──
  await page.locator('#screens .row').first().getByRole('button', { name: '미리보기' }).click()
  await page.locator('#preview').waitFor({ state: 'visible' })
  assert.match(await page.getAttribute('#pvFrame iframe', 'src'), /screen=1$/)
  await page.frameLocator('#pvFrame iframe').getByText('아메리카노').first().waitFor({ timeout: 10000 })
  await shot('3-preview')
  await page.click('#pvClose')
  await page.locator('#preview').waitFor({ state: 'hidden' })

  // ── TV가 띄운 화면을 지우려 하면 그 TV 이름으로 묻는다 ──
  const tv = await call('POST', '/api/menuboard/devices/register', { name: '카운터 TV', model: 'test', version: '1' })
  await call('POST', '/api/menuboard/devices/report', { version: '1', model: 'test', reported: { screen: 1 } }, { 'X-Device-Token': tv.token })
  await page.reload()
  await page.locator('#screens .row', { hasText: '띄운 TV: 카운터 TV' }).waitFor({ timeout: 10000 })
  await page.locator('#screens .row').first().getByRole('button', { name: '빼기' }).click()
  answers.push('dismiss')
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('화면 구성을 저장하지 않았습니다')
  assert.match(dialogs[dialogs.length - 1], /1번 화면을 지우면 이 화면을 띄운 TV\(카운터 TV\)에는 메뉴 대신 매장 이름만 나옵니다/)
  assert.strictEqual((await api('/api/collections/screens/records')).items.length, 1)
  console.log('  TV 미리보기, TV가 쓰는 화면 지우기 확인')

  // ── 없는 화면 번호를 띄운 TV는 화면 구성에 경고 (M-24) ──
  await call('POST', '/api/menuboard/devices/report', { version: '1', model: 'test', reported: { screen: 3 } }, { 'X-Device-Token': tv.token })
  await page.reload()
  await page.locator('#screens .warn', { hasText: '카운터 TV는 3번 화면을 띄우고 있는데 3번 화면이 없습니다' }).waitFor({ timeout: 10000 })

  // ── 여러 줄을 고쳐 두고 한 줄씩 저장해도 다른 줄의 수정은 남는다 (M-23, M-58) ──
  const beforeDialogs = dialogs.length
  await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').fill('고친이름')
  await page.locator('#sections .row').first().locator('input[placeholder="구역 이름"]').fill('커피와 차')
  await page.locator('#dirtyNote', { hasText: '저장 안 한 줄 2개' }).waitFor({ timeout: 5000 })
  await page.locator('#sections .row').first().getByRole('button', { name: '저장' }).click()
  await msg('저장 안 한 다른 1줄은 아직 저장되지 않았습니다')
  await idle()
  assert.strictEqual(dialogs.length, beforeDialogs) // 확인 창 없이 저장된다
  assert.strictEqual((await api('/api/collections/sections/records')).items[0].name, '커피와 차')
  assert.strictEqual(await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').inputValue(), '고친이름')
  await page.locator('#dirtyNote', { hasText: '저장 안 한 줄 1개' }).waitFor({ timeout: 5000 })
  await page.locator('#items .row').first().getByRole('button', { name: '저장' }).click()
  await msg('메뉴를 저장했습니다')
  await idle()
  assert.strictEqual((await items())[0].name, '고친이름')
  assert.ok(await page.locator('#dirtyNote').isHidden())
  await send0('PATCH', `/api/collections/sections/records/${(await api('/api/collections/sections/records')).items[0].id}`, { name: '커피' })
  await send0('PATCH', `/api/collections/items/records/${(await items())[0].id}`, { name: '아메리카노' })
  await page.reload()
  console.log('  없는 화면을 띄운 TV 경고, 여러 줄을 고쳐도 한 줄씩 저장(다른 줄 유지)')

  // ── 화면 상한을 넘는 메뉴 안내 (M-38) ──
  const send = async (method, url, body, who) => call(method, url, body, { Authorization: who || token })
  const sid = (await items())[0].store
  const coffee = (await api('/api/collections/sections/records')).items.find((x) => x.name === '커피')
  await send('POST', '/api/collections/screens/records', { store: sid, no: 2, type: 'list', sections: [coffee.id] })
  for (let i = 0; i < 11; i++) {
    await send('POST', '/api/collections/items/records', { store: sid, section: coffee.id, name: '추가메뉴' + i, prices: [{ label: null, amount: 3000 }], sort_order: 100 + i })
  }
  await page.reload()
  await page.locator('#items .over', { hasText: '2번 화면에 안 나옵니다(목록은 10줄까지)' }).first().waitFor({ timeout: 10000 })

  // ── 화면 구성 저장 전 확인과 되돌리기 (M-37) ──
  // 번호가 TV에 안 나오는 구성은 확인 창 [확인]만으로는 안 되고 체크 상자를 따로 받는다(M-52)
  const allow = page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' })
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('그래도 저장하려면 [번호가 TV에 안 나와도 저장]에 표시하세요')
  assert.strictEqual((await api('/api/collections/screens/records')).items.length, 2)
  await allow.locator('input').check()
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('화면 구성을 저장했습니다')
  assert.match(dialogs[dialogs.length - 1], /^번호가 TV에 나오지 않습니다: 번호를 보여 주는 화면\(번호 전용 화면이나 번호 띠\)이 하나도 없습니다/)
  await page.locator('#screens .row').first().getByRole('button', { name: '빼기' }).click()
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('[번호가 TV에 안 나와도 저장]')
  await allow.locator('input').check()
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('화면 구성을 저장했습니다')
  assert.deepStrictEqual((await api('/api/collections/screens/records')).items.map((x) => x.no), [2])
  await page.getByRole('button', { name: '방금 바꾼 화면 구성 되돌리기' }).click()
  await msg('화면 구성을 되돌렸습니다')
  assert.deepStrictEqual((await api('/api/collections/screens/records?sort=no')).items.map((x) => x.no), [1, 2])

  // ── TV 한 대 매장의 넘침 안내(M-38), TV에 띄운 화면 기준 번호 확인(M-48), 홍보로 바꾸면 사라지는 메뉴(M-49), TV 방향 미리보기(B-52) ──
  await call('POST', '/api/menuboard/devices/report', { version: '1', model: 'test', reported: { screen: 2, rotation: 90 } }, { 'X-Device-Token': tv.token })
  await page.reload()
  await page.locator('#screens .row', { hasText: '띄운 TV: 카운터 TV' }).waitFor({ timeout: 10000 })
  const where = await page.evaluate((id) => whereShown({ sectionId: id, order: 999, hasPhoto: false }), coffee.id)
  assert.match(where, /TV가 한 대라 화면을 더 만들어도 나오지 않습니다\. 순서를 앞으로 당기거나, 화면에 넣은 메뉴를 줄여 주세요/)
  assert.doesNotMatch(where, /화면을 하나 더 만들어/)
  await page.locator('#screens .row .over', { hasText: '메뉴 12개 중 10개만 나옴' }).waitFor({ timeout: 5000 })
  const rows = page.locator('#screens .row')
  await rows.nth(0).locator('label', { hasText: '번호 띠' }).locator('input').check()
  await rows.nth(1).locator('select').selectOption('promo')
  await rows.nth(1).locator('.warn', { hasText: '이 화면에 나오던 메뉴 10개가 TV에서 사라집니다' }).waitFor({ timeout: 5000 })
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('번호를 보여 주는 화면(1번)을 띄운 TV가 없습니다')
  await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).locator('input').check()
  answers.push('dismiss')
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('화면 구성을 저장하지 않았습니다')
  assert.match(dialogs[dialogs.length - 1], /^번호가 TV에 나오지 않습니다: 번호를 보여 주는 화면\(1번\)을 띄운 TV가 없습니다/)
  assert.match(dialogs[dialogs.length - 1], /2번 화면을 홍보 화면으로 바꾸면 이 화면에 나오던 메뉴 10개가 TV에서 사라집니다/)
  await rows.nth(1).getByRole('button', { name: '미리보기' }).click()
  await page.locator('#preview').waitFor({ state: 'visible' })
  assert.match(await page.textContent('#pvTitle'), /세로 TV 기준/)
  assert.strictEqual(await page.$eval('#pvFrame iframe', (f) => f.style.width), '1080px')
  await page.click('#pvClose')
  // 저장 전 다시 읽기가 연결 끊김으로 실패하면 "아직 저장하지 않음"으로 알리고 고친 내용을 그대로 둔다(M-55)
  await page.route('**/api/collections/screens/records*', (route) => route.abort())
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('서버와 연결이 끊겨 아직 저장하지 않았습니다. 고친 내용은 그대로 있습니다')
  await page.unroute('**/api/collections/screens/records*')
  assert.strictEqual(await rows.nth(1).locator('select').inputValue(), 'promo')
  // 이 화면을 연 뒤 다른 기기에서 화면 구성을 바꿨으면 덮어쓰지 않는다(M-51)
  const s3 = await send('POST', '/api/collections/screens/records', { store: sid, no: 3, type: 'calls' })
  await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).locator('input').check() // 실패한 저장 뒤에는 풀려 있다(M-54)
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  await msg('이 화면을 연 뒤 다른 기기에서 화면 구성을 바꿨습니다(지금 서버: 1·2·3번 화면)')
  assert.deepStrictEqual((await api('/api/collections/screens/records?sort=no')).items.map((x) => [x.no, x.type]), [[1, 'grid'], [2, 'list'], [3, 'calls']])
  // 막힘 안내 옆 [지금 구성 다시 불러오기](M-56)
  await page.locator('#msg').getByRole('button', { name: '지금 구성 다시 불러오기' }).click()
  await msg('서버의 지금 내용을 다시 불러왔습니다')
  assert.strictEqual(await page.locator('#screens .row').count(), 3)
  await send('DELETE', `/api/collections/screens/records/${s3.id}`)
  // 되돌리기는 "내가 저장한 직후 구성"과 비교한다. 다른 기기가 그 뒤 화면을 더했으면 다시 불러와도 되돌리지 않는다(M-51)
  await page.reload()
  await page.locator('#screens .row').first().waitFor({ timeout: 10000 })
  await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).locator('input').check().catch(() => {})
  await page.getByRole('button', { name: '화면 구성 저장' }).click()
  if (await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).isVisible()) {
    await page.locator('#screens label', { hasText: '번호가 TV에 안 나와도 저장' }).locator('input').check()
    await page.getByRole('button', { name: '화면 구성 저장' }).click()
  }
  await msg('화면 구성을 저장했습니다')
  const s4 = await send('POST', '/api/collections/screens/records', { store: sid, no: 4, type: 'calls' })
  await page.getByRole('button', { name: '방금 바꾼 화면 구성 되돌리기' }).click()
  await msg('내가 저장한 뒤 다른 기기에서 화면 구성을 또 바꿔서 되돌리지 않았습니다')
  await page.locator('#msg').getByRole('button', { name: '지금 구성 다시 불러오기' }).click()
  await msg('서버의 지금 내용을 다시 불러왔습니다')
  assert.strictEqual(await page.getByRole('button', { name: '방금 바꾼 화면 구성 되돌리기' }).count(), 0)
  assert.ok((await api('/api/collections/screens/records')).items.some((x) => x.no === 4))
  await send('DELETE', `/api/collections/screens/records/${s4.id}`)
  // 메뉴 줄도 저장 직전에 다시 읽어 다른 기기가 고쳤으면 덮어쓰지 않는다(M-12)
  await page.reload()
  const firstItem = (await items())[0]
  const itemRow = page.locator('#items .row').first()
  await itemRow.locator('input[placeholder="메뉴 이름"]').fill('내가고친이름')
  await page.locator('#sections .row').first().locator('input[placeholder="구역 이름"]').fill('저장안한구역')
  await send('PATCH', `/api/collections/items/records/${firstItem.id}`, { name: '아내가고친이름' })
  await itemRow.getByRole('button', { name: '저장' }).click()
  await msg('다른 기기에서')
  assert.match(await page.textContent('#msg'), /지금 서버: 아내가고친이름/)
  assert.match(await page.textContent('#msg'), /메뉴의 이름을\(를\) 고쳤습니다/) // 바뀐 칸 이름(9판)
  assert.strictEqual((await items())[0].name, '아내가고친이름')
  // [메뉴 다시 불러오기]는 그 줄만 서버 내용으로 바꾸고 저장 안 한 다른 줄은 둔다(M-12)
  await page.locator('#msg').getByRole('button', { name: '메뉴 다시 불러오기' }).click()
  await msg('서버의 지금 내용을 다시 불러왔습니다')
  assert.strictEqual(await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').inputValue(), '아내가고친이름')
  assert.strictEqual(await page.locator('#sections .row').first().locator('input[placeholder="구역 이름"]').inputValue(), '저장안한구역')
  await send('PATCH', `/api/collections/items/records/${firstItem.id}`, { name: firstItem.name })
  // 새 메뉴를 다시 [추가]하기 전에 같은 이름이 있으면 묻는다(M-60)
  await page.reload()
  const newRow = page.locator('#items .row').last()
  await newRow.locator('input[placeholder="메뉴 이름"]').fill(firstItem.name)
  await newRow.locator('input[placeholder="가격"]').fill('4000')
  const countBefore = (await items()).length
  answers.push('dismiss')
  await newRow.getByRole('button', { name: '추가' }).click()
  await msg('메뉴가 이미 있어 추가하지 않았습니다')
  assert.strictEqual((await items()).length, countBefore)
  // 화면이 가려질 때 저장 안 한 줄을 이 기기에 두었다가 다시 열면 되살린다(M-61)
  await page.evaluate(() => { document.querySelectorAll('[data-dirty]').forEach((r) => r.removeAttribute('data-dirty')) })
  await page.reload()
  await page.evaluate(() => sessionStorage.clear())
  await page.reload()
  await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').fill('되살릴이름')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  await page.reload()
  await page.locator('#restoreNote', { hasText: '저장하지 않고 나갔던 줄 1개' }).waitFor({ timeout: 10000 })
  assert.match(await page.textContent('#restoreNote'), /"되살릴이름".*\(원래 이름 .+\) \(1분 전\)/) // 무엇을 언제 고쳤는지(M-64)
  // 보관 시각은 줄마다, 다시 보관해도 처음 시각 그대로(M-64)
  const at1 = await page.evaluate(() => JSON.parse(sessionStorage.getItem('menuboard_draft')).rows[0].at)
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.strictEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('menuboard_draft')).rows[0].at), at1)
  await page.locator('#restoreNote').getByRole('button', { name: '되살리기' }).click()
  assert.strictEqual(await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').inputValue(), '되살릴이름')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  assert.strictEqual(await page.evaluate(() => JSON.parse(sessionStorage.getItem('menuboard_draft')).rows[0].at), at1)
  await page.locator('#dirtyNote', { hasText: '저장 안 한 줄 1개' }).waitFor({ timeout: 5000 })
  assert.ok(await page.locator('#items .row[data-dirty]').first().isVisible())
  await page.evaluate(() => { document.querySelectorAll('[data-dirty]').forEach((r) => r.removeAttribute('data-dirty')); showDirtyCount(); sessionStorage.clear() })
  // 보관한 뒤 다른 기기가 그 메뉴를 고쳤으면 되살리지 않는다(M-62)
  await page.reload()
  await page.locator('#items .row').first().locator('input[placeholder="메뉴 이름"]').fill('덮어쓸이름')
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')))
  const firstKey = await page.locator('#items .row').first().getAttribute('data-key')
  const first2 = (await items()).find((x) => 'item:' + x.id === firstKey)
  await send('PATCH', `/api/collections/items/records/${first2.id}`, { sort_order: (first2.sort_order || 0) + 100 })
  await page.reload()
  await page.locator('#restoreNote').getByRole('button', { name: '되살리기' }).click()
  await msg('다른 기기에서 고친 1줄은 덮어쓰지 않으려고 되살리지 않았습니다')
  assert.strictEqual(await page.locator('#items .row').filter({ has: page.locator('input[placeholder="메뉴 이름"]') }).locator('input[placeholder="메뉴 이름"]').evaluateAll((l) => l.some((i) => i.value === '덮어쓸이름')), false)
  await send('PATCH', `/api/collections/items/records/${first2.id}`, { sort_order: first2.sort_order })
  await page.evaluate(() => sessionStorage.clear())
  // TV 관리 화면: 없는 화면 번호·번호 화면을 띄운 TV가 없어지는 번호를 보내려 하면 묻는다(M-48)
  await page.goto(BASE + '/devices.html')
  const card = page.locator('section', { hasText: '카운터 TV' })
  await card.locator('label', { hasText: '화면' }).first().locator('input').fill('5')
  answers.push('dismiss')
  await card.getByRole('button', { name: '설정 보내기' }).click()
  await page.waitForFunction(() => document.getElementById('msg').textContent.indexOf('설정을 보내지 않았습니다') >= 0, null, { timeout: 10000 })
  assert.match(dialogs[dialogs.length - 1], /5번 화면이 없습니다\. 이 TV에는 메뉴 대신 매장 이름만 나옵니다/)
  // 1.4 이하 TV는 새 버전을 보고하지 않으므로 화면이 서버에 올라온 판과 견준다(M-72)
  await page.route('**/updates/board-app.json', (r) => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ versionCode: 8, versionName: '1.6', apk: 'menuboard-player-8.apk', sha256: '0'.repeat(64) }) }))
  await page.reload()
  await card.locator('div', { hasText: '새 버전 1.6이 있습니다' }).first().waitFor({ timeout: 10000 })
  await page.unroute('**/updates/board-app.json')
  // A/S 관리자 로그인(B-62): 매장 로그인 없이 TV 목록, 저장하지 않음, 로그아웃하면 끝
  const suPage = await page.context().browser().newPage()
  await suPage.goto(BASE + '/devices.html')
  await suPage.click('#suAuth summary')
  await suPage.fill('#suEmail', 'admin@menu.test')
  await suPage.fill('#suPassword', 'password-1234')
  await suPage.click('#suLogin')
  await suPage.locator('#suBar', { hasText: 'A/S 관리자로 로그인 중' }).waitFor({ timeout: 10000 })
  await suPage.locator('section', { hasText: '카운터 TV' }).first().waitFor({ timeout: 10000 })
  assert.ok(!(await suPage.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).includes('admin@menu.test'), 'A/S 관리자 로그인이 저장됨')
  await suPage.click('#logout')
  await suPage.locator('#suAuth').waitFor({ state: 'visible', timeout: 5000 })
  await suPage.reload()
  await suPage.locator('#suAuth').waitFor({ state: 'visible', timeout: 5000 })
  await suPage.close()
  await page.goto(BASE + '/admin.html')
  await page.locator('#screens .row').first().waitFor({ timeout: 10000 })
  console.log('  TV 한 대 넘침 안내, TV에 띄운 화면 기준 번호 확인, 홍보로 바꿀 때 사라지는 메뉴, TV 방향 미리보기, TV 관리 화면의 없는 화면 확인')

  // ── 끊긴 TV 안내 (B-37) ──
  const su = (await call('POST', '/api/collections/_superusers/auth-with-password', { identity: 'admin@menu.test', password: 'password-1234' })).token
  await send('PATCH', `/api/collections/devices/records/${tv.id}`, { last_seen: Math.floor(Date.now() / 1000) - 300 }, su)
  await page.reload()
  await page.locator('#tvDown', { hasText: '카운터 TV가' }).waitFor({ timeout: 10000 })
  assert.match(await page.textContent('#tvDown'), /부터 끊겼습니다: 먼저 TV 리모컨의 전원 버튼을 눌러 보세요\. 그래도 안 나오면 보드 전원 플러그를 뽑았다가 10초 뒤/)
  // 리모컨 전원으로 끈 TV(화면이 꺼지며 보낸 마지막 보고)는 끊김이 아니라 "꺼 둠"으로(B-73)
  await send('PATCH', `/api/collections/devices/records/${tv.id}`, { reported: { screen: 1, screenOff: true, remoteOff: true } }, su)
  await page.reload()
  await page.locator('#tvDown', { hasText: '꺼 둠(리모컨)' }).waitFor({ timeout: 10000 })
  assert.match(await page.textContent('#tvDown'), /리모컨의 전원 버튼을 누르세요\. 그래도 안 나오면 보드 전원 플러그/)
  assert.doesNotMatch(await page.textContent('#tvDown'), /끊겼습니다/)
  // TV 관리 카드도 같은 기준: 한나절 안이면 '꺼 둠(리모컨)', 넘으면 '끊김(마지막: 꺼 둠)'(B-75)
  await page.goto(BASE + '/devices.html')
  await page.locator('section', { hasText: '카운터 TV' }).locator('h2', { hasText: '꺼 둠(리모컨)' }).waitFor({ timeout: 10000 })
  await send('PATCH', `/api/collections/devices/records/${tv.id}`, { last_seen: Math.floor(Date.now() / 1000) - 13 * 3600 }, su)
  await page.reload()
  await page.locator('section', { hasText: '카운터 TV' }).locator('h2', { hasText: '마지막: 꺼 둠' }).waitFor({ timeout: 10000 })
  await page.goto(BASE + '/admin.html')

  // ── POS기에서 비밀번호를 바꾸면 다음 로그인 때 알림 (R-13), 로그인 화면의 "이 서버" (M-41) ──
  await call('POST', '/api/menuboard/local-reset', { email: EMAIL, password: 'changed-pass-1' })
  token = null
  await page.reload()
  await msg('로그인이 끝났습니다(다른 기기에서')
  await page.locator('#serverName', { hasText: '이 서버: 검사카페' }).waitFor({ timeout: 10000 })
  await page.fill('#email', EMAIL)
  await page.fill('#password', 'changed-pass-1')
  await page.click('#login')
  await page.locator('#notice', { hasText: 'POS기에서 비밀번호가 바뀌었습니다' }).waitFor({ timeout: 10000 })
  await shot('6-password-notice')
  await page.locator('#notice').getByRole('button', { name: '괜찮습니다' }).click()
  await page.locator('#notice').waitFor({ state: 'hidden' })
  await call('POST', '/api/menuboard/local-reset', { email: EMAIL, password: PASSWORD })
  token = null
  await page.reload()
  await page.fill('#email', EMAIL)
  await page.fill('#password', PASSWORD)
  await page.click('#login')
  await page.waitForSelector('#items .row')
  await page.locator('#notice').getByRole('button', { name: '괜찮습니다' }).click()
  // ── 로그인한 기기와 다른 기기 모두 로그아웃 (M-11) ──
  await page.locator('#sessions li', { hasText: '지금 이 기기' }).waitFor({ timeout: 10000 })
  await page.locator('#sessions').getByRole('button', { name: '다른 기기 모두 로그아웃' }).click()
  await msg('다른 기기를 모두 로그아웃했습니다.')
  token = null // 이 검사가 따로 쓰던 로그인도 끊겼다
  await page.reload()
  await page.waitForSelector('#items .row') // 이 기기는 새 로그인으로 그대로
  console.log('  화면 상한 넘는 메뉴 안내, 화면 구성 확인·되돌리기, 끊긴 TV 안내, 비밀번호 바뀜 알림, 이 서버 이름, 다른 기기 모두 로그아웃')

  // ── 폰 크기: 옆으로 넘치지 않음 ──
  await page.setViewportSize({ width: 390, height: 844 })
  await page.reload()
  await page.waitForSelector('#items .row')
  const wide = await page.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(wide <= 390, `폰 화면에서 옆으로 넘침: ${wide}px`)
  await shot('4-phone-390')

  // ── 서버 꺼짐 (B-11·M-24): 큰 빨간 안내, 저장 중 끊기면 연결이 돌아온 뒤 다시 읽기 ──
  await page.setViewportSize({ width: 1366, height: 768 })
  await page.reload()
  await page.waitForSelector('#items .row')
  const storeInput = page.locator('#store input').first()
  const storeName = await storeInput.inputValue()
  await storeInput.fill('끊김중이름')
  await page.route('**/api/**', (r) => r.abort('connectionrefused'))
  await page.locator('#store').getByRole('button', { name: '저장' }).click()
  await msg('저장됐는지 알 수 없습니다')
  assert.ok(await page.locator('#dirtyNote').isHidden(), '결과를 모르는 줄이 "저장 안 한 줄"로 남음(M-60)')
  assert.ok(await page.isVisible('#down'), '연결이 끊겼는데 "서버가 꺼져 있습니다"가 안 보임')
  await shot('5-server-down')
  await page.unroute('**/api/**')
  await page.waitForSelector('#down', { state: 'hidden', timeout: 20000 })
  await msg('연결이 돌아와 목록을 다시 읽었습니다')
  // 결과를 모르는 줄은 서버 값으로 보여 주고, 친 값은 알림에 남긴다(M-60)
  assert.strictEqual(await storeInput.inputValue(), storeName)
  assert.match(await page.textContent('#msg'), /내가 넣은 값: 끊김중이름/)
  // POS기 시계가 과거로 가 있으면(B-13) 주황 안내
  await page.route('**/api/menuboard/health', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"ok":true,"behindSeconds":7300}' }))
  await page.reload()
  await page.waitForSelector('#clock', { state: 'visible', timeout: 10000 })
  assert.match(await page.textContent('#clockText'), /2시간 과거/)
  await page.unroute('**/api/menuboard/health')
  // 로그인이 끝났으면(B-12) 로그인 화면과 안내
  await page.evaluate(() => localStorage.setItem('menuboard_auth', JSON.stringify({ token: 'expired', kind: 'independent', storeId: 'x' })))
  await page.reload()
  await msg('로그인이 끝났습니다(다른 기기에서')
  assert.ok(await page.isVisible('#auth'), '로그인이 끝났는데 로그인 화면이 아님')
  console.log('  서버 꺼짐 안내와 다시 읽기, 시계 경고, 끝난 로그인 안내')

  // ── 다시 로그인, 로그아웃 후 다시 로그인 ──
  await page.fill('#email', EMAIL)
  await page.fill('#password', PASSWORD)
  await page.click('#login')
  await page.waitForSelector('#items .row')
  await page.click('#logout')
  await page.fill('#email', EMAIL)
  await page.fill('#password', PASSWORD)
  await page.click('#login')
  await page.waitForSelector('#items .row')
  assert.deepStrictEqual(errors, [], '화면 스크립트 오류')
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menuboard-admin-'))
  const dirs = ['migrations', 'hooks', 'public'].flatMap((d) => [`--${d}Dir`, path.join(__dirname, `pb_${d}`)])
  const su = spawnSync(PB, ['superuser', 'upsert', 'admin@menu.test', 'password-1234', '--dir', dir, ...dirs], { encoding: 'utf8' })
  assert.strictEqual(su.status, 0, `관리자 계정 만들기 실패 (${PB}): ${su.stderr || su.error}`)
  const pb = spawn(PB, ['serve', '--http', '127.0.0.1:8094', '--dir', dir, ...dirs], { stdio: 'ignore' })
  let browser = null
  let failed = false
  try {
    for (let i = 0; ; i++) {
      if (await fetch(`${BASE}/api/health`).then((x) => x.ok, () => false)) break
      assert.ok(i < 100, '임시 서버가 10초 안에 뜨지 않음')
      await sleep(100)
    }
    browser = await chromium.launch()
    await main(browser)
    console.log('OK: 수정 화면의 가격·사진·저장 잠금·구역 지우기·품절·화면 안내·미리보기·서버 꺼짐 안내·시계 경고·끝난 로그인 안내가 설계대로입니다.')
  } catch (err) {
    failed = true
    console.error(err)
  } finally {
    if (browser) await browser.close()
    pb.kill()
    await new Promise((x) => pb.once('exit', x))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  process.exit(failed ? 1 : 0)
}
run()
