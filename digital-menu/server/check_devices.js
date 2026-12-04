// TV 원격 관리(pb_hooks/devices.pb.js)를 검사한다. 사용: node check_devices.js
// 임시 폴더로 빈 서버(127.0.0.1:8093)를 잠깐 띄워 검사하므로 켜 둔 서버(8090)는 건드리지 않는다.
// 확인하는 것: TV 등록·보고, 토큰 없이/틀린 토큰으로 막힘, 설정 바꾸기와 검사, 재시작·캡처·A/S 연결 요청,
// 캡처 사진 올리기, 이상한 보고 값(꺾쇠·줄바꿈·긴 글)은 글자 그대로 잘라 저장, 매장 계정 직접 수정 거절(H-69 ⑥),
// 남의 매장 TV는 못 봄, TV를 지우면 그 토큰은 못 씀, A/S 연결은 A/S 관리자만 엶.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')

const BASE = 'http://127.0.0.1:8093'
const PB = process.env.POCKETBASE || path.join(__dirname, 'pocketbase.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function call(method, url, body, headers = {}) {
  const raw = body instanceof Uint8Array
  const res = await fetch(BASE + url, {
    method,
    headers: { ...headers, ...(body && { 'Content-Type': raw ? 'image/jpeg' : 'application/json' }) },
    body: body && (raw ? body : JSON.stringify(body)),
  })
  const text = await res.text()
  return { status: res.status, data: text ? JSON.parse(text) : {} }
}
async function ok(what, ...args) {
  const r = await call(...args)
  assert.ok(r.status < 300, `${what}: ${r.status} ${JSON.stringify(r.data)}`)
  return r.data
}
async function fails(what, status, ...args) {
  const r = await call(...args)
  assert.strictEqual(r.status, status, `${what}: ${status}이어야 하는데 ${r.status} ${JSON.stringify(r.data)}`)
  return r.data
}
const auth = (token) => ({ Authorization: token })
const dev = (token) => ({ 'X-Device-Token': token })

async function main() {
  await fails('매장이 없을 때 등록', 400, 'POST', '/api/menuboard/devices/register', {})
  await ok('첫 설치', 'POST', '/api/menuboard/setup', { email: 'owner@menu.test', password: 'password-1234', storeName: '천장가게' })
  const login = await ok('로그인', 'POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'password-1234' })
  assert.strictEqual((await ok('TV 없는 서버 정보', 'GET', '/api/menuboard/server-info')).devices, 0)
  const owner = auth(login.token)
  const sid = login.record.store

  // ── TV 등록과 보고 ──
  const reg = await ok('등록', 'POST', '/api/menuboard/devices/register', { model: 'RK3568', version: '1.2' })
  const infoNow = await ok('TV 있는 서버 정보', 'GET', '/api/menuboard/server-info')
  assert.strictEqual(infoNow.devices, 1) // 옆 가게처럼 TV가 있는 서버는 새 POS기로 제안하지 않는다(B-51)
  assert.strictEqual(infoNow.settledDevices, 0, '방금 등록한 TV는 1시간 동안 settled가 아님(B-48: 나머지 TV에도 제안)')
  assert.strictEqual(typeof infoNow.items, 'number')
  assert.strictEqual(reg.store, sid)
  assert.match(reg.token, /^mbdev_/)
  const tv = dev(reg.token)
  await fails('토큰 없이 보고', 401, 'POST', '/api/menuboard/devices/report', {})
  await fails('틀린 토큰으로 보고', 401, 'POST', '/api/menuboard/devices/report', {}, dev('mbdev_wrong'))
  let o = await ok('보고', 'POST', '/api/menuboard/devices/report',
    { version: '1.2', model: 'RK3568', reported: { server: '192.168.0.10:8090', screen: 1, zoom: 100, rotation: 0, brightness: -1, rev: 0, junk: 'x'.repeat(9000) } }, tv)
  assert.deepStrictEqual(o, { id: reg.id, rev: 0, desired: {}, restartRev: 0, shotRev: 0, adbSeconds: 0 })

  // ── 서버가 이 TV를 아는지 증명 (R-7②): 토큰을 보내지 않고, 서버가 토큰 해시를 아는지만 확인한다 ──
  const crypto = require('crypto')
  const sha = (x) => crypto.createHash('sha256').update(x).digest('hex')
  const tokenHash = sha(reg.token)
  const nonce = crypto.randomBytes(24).toString('hex')
  const proof = (await ok('증명', 'POST', '/api/menuboard/devices/challenge', { nonce, hint: sha(tokenHash).slice(0, 16) })).proof
  assert.strictEqual(proof, crypto.createHmac('sha256', tokenHash).update(nonce).digest('hex'), '증명이 TV가 계산한 값과 다름')
  await fails('모르는 TV', 404, 'POST', '/api/menuboard/devices/challenge', { nonce, hint: sha(sha('mbdev_other')).slice(0, 16) })
  await fails('틀린 형식', 400, 'POST', '/api/menuboard/devices/challenge', { nonce: 'short', hint: 'x' })
  // 켜진 횟수 보고 (B-37)
  await ok('켜진 횟수 보고', 'POST', '/api/menuboard/devices/report', { version: '1.2', model: 'RK3568', reported: { server: '192.168.0.10:8090', screen: 1, zoom: 100, rotation: 0, brightness: -1, rev: 0, starts: 3, startedAt: 1796000000000, upSeconds: 120, screenOff: true, remoteOff: 'yes', update: '설치가 취소됐습니다', newVersion: '1.6 (8)' } }, tv)

  const list = await ok('관리 화면 목록', 'GET', '/api/collections/devices/records', null, owner)
  assert.strictEqual(list.items.length, 1)
  assert.strictEqual(list.items[0].reported.starts, 3, '켜진 횟수가 저장되지 않음')
  // 화면 꺼짐·업데이트 결과 보고(B-73, M-72). true가 아닌 값은 false로
  assert.strictEqual(list.items[0].reported.screenOff, true)
  assert.strictEqual(list.items[0].reported.remoteOff, false)
  assert.strictEqual(list.items[0].reported.update, '설치가 취소됐습니다')
  assert.strictEqual(list.items[0].reported.newVersion, '1.6 (8)')
  const row = list.items[0]
  assert.strictEqual(row.name, 'TV 1')
  assert.ok(!('token_hash' in row), '토큰 해시가 응답에 보임')
  assert.ok(!('junk' in row.reported), '모르는 보고 칸이 저장됨')
  assert.strictEqual(row.reported.server, '192.168.0.10:8090')
  await fails('로그인 없이 목록은 비어 있음', 200, 'GET', '/api/collections/devices/records').then((d) => assert.strictEqual(d.items.length, 0))
  await fails('관리 화면에서 직접 고치기 막힘', 403, 'PATCH', `/api/collections/devices/records/${reg.id}`, { adb_until: 9999999999 }, owner)

  // ── 이상한 보고 값(H-69 ⑥, M-72): 꺾쇠·따옴표·줄바꿈은 글자 그대로 저장하고, 업데이트 결과 200자·새 버전 40자에서 자른다 ──
  const weird = '<img src=x onerror="alert(1)">\'"&amp;</div>\n둘째 줄\r\n<script>x</script>'
  const longUpdate = weird + '가'.repeat(300)
  const longVersion = weird + '1.6 (8)'.repeat(10)
  await ok('이상한 보고', 'POST', '/api/menuboard/devices/report',
    { reported: { rev: 0, screen: 1, update: longUpdate, newVersion: longVersion, usb: 5, note: ['x'], server: '<b>' } }, tv)
  let w = (await ok('이상한 보고 확인', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)).reported
  assert.strictEqual(w.update, longUpdate.slice(0, 200), '업데이트 결과가 글자 그대로 200자에서 잘리지 않음')
  assert.strictEqual(w.newVersion, longVersion.slice(0, 40), '새 버전이 글자 그대로 40자에서 잘리지 않음')
  assert.ok(w.update.includes('<img src=x onerror="alert(1)">') && w.update.includes('\n둘째 줄'), '꺾쇠·따옴표·줄바꿈이 바뀌어 저장됨')
  assert.deepStrictEqual([w.usb, w.note], ['', ''], '글이 아닌 값은 빈 글로')
  assert.strictEqual(w.server, '<b>') // 서버 주소 칸도 글자 그대로(카드는 textContent로만 그림)
  // 자르는 자리에 이모지가 걸려도(반쪽 글자) 저장·목록이 깨지지 않는다
  await ok('이모지 경계 보고', 'POST', '/api/menuboard/devices/report', { reported: { rev: 0, update: 'a'.repeat(199) + '😀끝', newVersion: 'b'.repeat(39) + '😀' } }, tv)
  w = (await ok('이모지 경계 확인', 'GET', '/api/collections/devices/records', null, owner)).items[0].reported
  assert.ok(w.update.startsWith('a'.repeat(199)) && w.update.length <= 200, `update ${JSON.stringify(w.update.slice(195))}`)
  assert.ok(w.newVersion.startsWith('b'.repeat(39)) && w.newVersion.length <= 40, `newVersion ${JSON.stringify(w.newVersion.slice(35))}`)
  // TV 관리 카드는 보고 값을 textContent로만 넣는다(HTML로 해석하지 않음, 글자 그대로 보임)
  const devHtml = fs.readFileSync(path.join(__dirname, 'pb_public', 'devices.html'), 'utf8')
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(devHtml), 'devices.html이 HTML 문자열로 화면을 그림(보고 값이 HTML로 해석될 수 있음)')
  assert.match(devHtml, /el\('div', '지난 업데이트: ' \+ r\.update/, '카드의 업데이트 결과 줄을 찾지 못함')
  assert.match(devHtml, /function el\(tag, text, cls\) \{[^}]*textContent = text/, 'el()이 textContent를 쓰지 않음')
  // 매장 계정은 devices 기록을 직접 만들거나 고치지 못한다(보고·설정은 정해진 경로로만)
  for (const [what, body] of [['보고 값', { reported: { update: '사장님이 고침' } }], ['이름', { name: '직접' }], ['설정', { desired: { screen: 3 } }],
    ['토큰 해시', { token_hash: 'x' }], ['매장', { store: 'x' }], ['마지막 보고 시각', { last_seen: 1 }]]) {
    await fails(`매장 계정이 ${what} 직접 고치기`, 403, 'PATCH', `/api/collections/devices/records/${reg.id}`, body, owner)
  }
  await fails('매장 계정이 TV 기록 직접 만들기', 403, 'POST', '/api/collections/devices/records', { store: sid, name: '가짜 TV', token_hash: 'x' }, owner)
  await fails('로그인 없이 TV 기록 고치기', 403, 'PATCH', `/api/collections/devices/records/${reg.id}`, { name: '익명' })
  await fails('TV 토큰으로 TV 기록 고치기', 403, 'PATCH', `/api/collections/devices/records/${reg.id}`, { name: 'TV가' }, tv)
  w = (await ok('직접 고치기 뒤 확인', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner))
  assert.ok(w.reported.update !== '사장님이 고침' && w.name !== '직접', '거절됐는데 바뀜')

  // ── 설정 바꾸기 ──
  await fails('로그인 없이 설정', 401, 'POST', `/api/menuboard/devices/${reg.id}/config`, { screen: 2 })
  await fails('틀린 화면 번호', 400, 'POST', `/api/menuboard/devices/${reg.id}/config`, { screen: 9 }, owner)
  await fails('틀린 방향', 400, 'POST', `/api/menuboard/devices/${reg.id}/config`, { rotation: 45 }, owner)
  await fails('너무 어두운 밝기', 400, 'POST', `/api/menuboard/devices/${reg.id}/config`, { brightness: 3 }, owner)
  await fails('틀린 서버 주소', 400, 'POST', `/api/menuboard/devices/${reg.id}/config`, { server: 'http://x/y' }, owner)
  // 처음 바꾼 설정을 되돌리면 TV가 실제로 기본값으로 돌아오게 칸을 채워 보낸다(B-58)
  // TV 설정 화면에서 방향을 90°로 맞춘 TV(서버에는 아직 설정 없음)
  await ok('보고(손으로 맞춘 방향)', 'POST', '/api/menuboard/devices/report', { reported: { rev: 0, rotation: 90 } }, tv)
  await ok('처음 설정', 'POST', `/api/menuboard/devices/${reg.id}/config`, { name: '잘못 바꾼 이름', rotation: 180 }, owner)
  let r0 = await ok('처음 설정 되돌리기', 'POST', `/api/menuboard/devices/${reg.id}/config/undo`, null, owner)
  assert.deepStrictEqual(r0.desired, { rotation: 90 }) // TV가 알려 온 값으로 돌아감
  let rec = await ok('TV 목록', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.notStrictEqual(rec.name, '잘못 바꾼 이름') // 이름도 되돌아감
  await ok('설정', 'POST', `/api/menuboard/devices/${reg.id}/config`, { name: '카운터 위', screen: 2, rotation: 90, brightness: 70 }, owner)
  await ok('설정 한 칸 더', 'POST', `/api/menuboard/devices/${reg.id}/config`, { zoom: 150 }, owner)
  // 아무것도 안 바뀐 요청은 기록과 되돌릴 설정을 덮지 않는다
  const same = await ok('같은 설정 다시', 'POST', `/api/menuboard/devices/${reg.id}/config`, { zoom: 150, name: '카운터 위' }, owner)
  assert.strictEqual(same.unchanged, true)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', { reported: { rev: 0 } }, tv)
  assert.strictEqual(o.rev, 4)
  assert.deepStrictEqual(o.desired, { screen: 2, rotation: 90, brightness: 70, zoom: 150 })
  // 마지막 변경 기록과 직전 설정으로 되돌리기(B-58). TV에는 기록을 보내지 않는다
  assert.strictEqual(o.config_log, undefined)
  rec = await ok('TV 목록', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.ok(rec.config_log.at > 0 && rec.config_log.by && !rec.config_log.undo, JSON.stringify(rec.config_log))
  assert.deepStrictEqual(rec.config_log.prev.desired, { screen: 2, rotation: 90, brightness: 70 })
  await ok('되돌리기', 'POST', `/api/menuboard/devices/${reg.id}/config/undo`, null, owner)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', { reported: { rev: 4 } }, tv)
  assert.deepStrictEqual([o.rev, o.desired], [5, { screen: 2, rotation: 90, brightness: 70, zoom: 100 }])
  rec = await ok('TV 목록', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.strictEqual(rec.config_log.undo, true)
  await fails('옛 기록으로 되돌리기(두 번 누름)', 409, 'POST', `/api/menuboard/devices/${reg.id}/config/undo`, { at: 1 }, owner)
  await ok('되돌리기를 되돌리기', 'POST', `/api/menuboard/devices/${reg.id}/config/undo`, null, owner)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', {}, tv)
  assert.deepStrictEqual(o.desired, { screen: 2, rotation: 90, brightness: 70, zoom: 150 })

  // ── 재시작·캡처·A/S 연결 ──
  await ok('재시작', 'POST', `/api/menuboard/devices/${reg.id}/restart`, null, owner)
  await fails('재시작 연달아(1분에 한 번)', 429, 'POST', `/api/menuboard/devices/${reg.id}/restart`, null, owner)
  rec = await ok('TV 목록', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.ok(rec.config_log.restart && rec.config_log.restart.at > 0 && rec.config_log.prev, JSON.stringify(rec.config_log))
  // A/S 설정 확정(B-59): 되돌릴 직전 설정을 지운다
  await fails('오래된 화면에서 설정 확정', 409, 'POST', `/api/menuboard/devices/${reg.id}/config/confirm`, { at: 1 }, owner)
  await ok('설정 확정', 'POST', `/api/menuboard/devices/${reg.id}/config/confirm`, null, owner)
  rec = await ok('TV 목록', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.ok(!rec.config_log.prev && rec.config_log.confirmed.at > 0 && rec.config_log.restart, JSON.stringify(rec.config_log))
  await fails('확정 뒤 되돌리기', 400, 'POST', `/api/menuboard/devices/${reg.id}/config/undo`, null, owner)
  const shotReq = await ok('캡처 요청', 'POST', `/api/menuboard/devices/${reg.id}/shot`, null, owner)
  // A/S 연결은 A/S 관리자(superuser)만 열고(최대 60분), 사장님 계정은 잠그기만 한다(점검표 R-1)
  const asAdmin = auth((await ok('A/S 관리자 로그인', 'POST', '/api/collections/_superusers/auth-with-password', { identity: 'admin@menu.test', password: 'password-1234' })).token)
  // A/S 관리자 로그인은 연장되지 않고(B-65), 대리 로그인도 안 됨
  await fails('A/S 관리자 로그인 연장', 403, 'POST', '/api/collections/_superusers/auth-refresh', null, asAdmin)
  await fails('대리 로그인', 403, 'POST', `/api/collections/users/impersonate/${(await ok('내 계정', 'GET', '/api/collections/users/records', null, owner)).items[0].id}`, { duration: 99999 }, asAdmin)
  // A/S 관리자 로그인은 1시간만(B-62)
  const suTok = asAdmin.Authorization
  const claims = JSON.parse(Buffer.from(String(suTok).replace(/^Bearer /, '').split('.')[1], 'base64url').toString())
  assert.ok(claims.exp - Math.floor(Date.now() / 1000) <= 3600, 'A/S 관리자 로그인 유효 시간 ' + (claims.exp - Math.floor(Date.now() / 1000)))
  await fails('사장님 계정으로 A/S 열기', 403, 'POST', `/api/menuboard/devices/${reg.id}/adb`, { minutes: 30 }, owner)
  await fails('A/S 너무 길게', 400, 'POST', `/api/menuboard/devices/${reg.id}/adb`, { minutes: 61 }, asAdmin)
  await ok('A/S 열기', 'POST', `/api/menuboard/devices/${reg.id}/adb`, { minutes: 60 }, asAdmin)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', {}, tv)
  assert.strictEqual(o.restartRev, 1)
  assert.strictEqual(o.shotRev, 1)
  assert.ok(o.adbSeconds > 3500 && o.adbSeconds <= 3600, `adbSeconds ${o.adbSeconds}`)
  await ok('A/S 닫기', 'POST', `/api/menuboard/devices/${reg.id}/adb`, { minutes: 0 }, owner)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', {}, tv)
  assert.strictEqual(o.adbSeconds, 0)
  // 끊긴 TV에는 다시 켜기를 보내지 않는다(B-60): 쌓였다가 다음 날 켜지자마자 꺼졌다 켜지지 않게
  await ok('끊긴 TV 만들기', 'PATCH', `/api/collections/devices/records/${reg.id}`, { last_seen: Math.floor(Date.now() / 1000) - 300 }, asAdmin)
  await fails('끊긴 TV 다시 켜기', 409, 'POST', `/api/menuboard/devices/${reg.id}/restart`, null, owner)
  o = await ok('보고', 'POST', '/api/menuboard/devices/report', {}, tv)
  assert.strictEqual(o.restartRev, 1)

  // ── 캡처 사진 ──
  await fails('JPEG가 아닌 사진', 400, 'POST', '/api/menuboard/devices/shot', new Uint8Array([1, 2, 3, 4, 5]), tv)
  await fails('토큰 없이 사진', 401, 'POST', '/api/menuboard/devices/shot', new Uint8Array([0xff, 0xd8, 0xff, 0xd9]))
  const jpeg = new Uint8Array(fs.readFileSync(path.join(__dirname, '..', 'board-app', 'testpage', 'test-shot.jpg')))
  await ok('사진 올리기', 'POST', '/api/menuboard/devices/shot', jpeg, tv)
  const got = await ok('사진 확인', 'GET', `/api/collections/devices/records/${reg.id}`, null, owner)
  assert.ok(got.shot && got.shot_at >= shotReq.shotAt, '사진이 저장되지 않음')
  const file = await fetch(`${BASE}/api/files/devices/${reg.id}/${got.shot}`)
  assert.strictEqual(file.status, 200)
  assert.strictEqual(Buffer.from(await file.arrayBuffer()).length, jpeg.length)

  // ── 다른 매장 계정은 못 봄 ──
  const su = await ok('관리자 로그인', 'POST', '/api/collections/_superusers/auth-with-password', { identity: 'admin@menu.test', password: 'password-1234' })
  const other = await ok('다른 매장', 'POST', '/api/collections/stores/records', { kind: 'independent', name: '남의가게' }, auth(su.token))
  await ok('다른 매장 계정', 'POST', '/api/collections/users/records',
    { email: 'other@menu.test', password: 'password-1234', passwordConfirm: 'password-1234', store: other.id }, auth(su.token))
  const otherLogin = await ok('다른 매장 로그인', 'POST', '/api/collections/users/auth-with-password', { identity: 'other@menu.test', password: 'password-1234' })
  const stranger = auth(otherLogin.token)
  assert.strictEqual((await ok('남의 목록', 'GET', '/api/collections/devices/records', null, stranger)).items.length, 0)
  await fails('남의 TV 설정', 404, 'POST', `/api/menuboard/devices/${reg.id}/config`, { screen: 1 }, stranger)
  await fails('남의 TV A/S 잠그기', 404, 'POST', `/api/menuboard/devices/${reg.id}/adb`, { minutes: 0 }, stranger)
  await fails('매장이 둘일 때 번호 없이 등록', 400, 'POST', '/api/menuboard/devices/register', {})
  const reg2 = await ok('매장 번호로 등록', 'POST', '/api/menuboard/devices/register', { store: other.id, name: '입구' })
  assert.strictEqual(reg2.store, other.id)

  // ── TV를 지우면 그 토큰은 못 씀 ──
  await ok('TV 지우기', 'DELETE', `/api/collections/devices/records/${reg.id}`, null, owner)
  await fails('지운 TV 보고', 401, 'POST', '/api/menuboard/devices/report', {}, tv)
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menuboard-dev-'))
  const dirs = ['migrations', 'hooks', 'public'].flatMap((d) => [`--${d}Dir`, path.join(__dirname, `pb_${d}`)])
  const su = spawnSync(PB, ['superuser', 'upsert', 'admin@menu.test', 'password-1234', '--dir', dir, ...dirs], { encoding: 'utf8' })
  assert.strictEqual(su.status, 0, `관리자 계정 만들기 실패 (${PB}): ${su.stderr || su.error}`)
  const pb = spawn(PB, ['serve', '--http', '127.0.0.1:8093', '--dir', dir, ...dirs], { stdio: 'ignore' })
  let failed = false
  try {
    for (let i = 0; ; i++) {
      if (await fetch(`${BASE}/api/health`).then((x) => x.ok, () => false)) break
      assert.ok(i < 100, '임시 서버가 10초 안에 뜨지 않음')
      await sleep(100)
    }
    await main()
    console.log('OK: TV 등록·보고, 설정 바꾸기, 재시작·캡처·A/S 연결 요청, 캡처 사진, 매장 구분, TV 지우기, 서버가 TV를 아는지 증명(R-7②), 켜진 횟수·화면 꺼짐·업데이트 결과 보고(B-37·B-73·M-72), 이상한 보고 값 글자 그대로·자르기와 매장 계정 직접 수정 거절(H-69 ⑥) 모두 설계대로입니다.')
  } catch (err) {
    failed = true
    console.error(err)
  } finally {
    pb.kill()
    await new Promise((x) => pb.once('exit', x))
    fs.rmSync(dir, { recursive: true, force: true })
  }
  process.exit(failed ? 1 : 0)
}
run()
