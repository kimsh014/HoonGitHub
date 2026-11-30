// 매장 위험 점검표의 서버 쪽 1차 대응(pb_hooks/safety.pb.js, 로그인 횟수 제한 마이그레이션)을 검사한다. 사용: node check_safety.js
// 임시 폴더로 빈 서버(8095)를 잠깐 띄워 검사하므로 켜 둔 서버(8090)는 건드리지 않는다.
// 확인하는 것: 자동 백업(손 백업은 따로 3개), 서버가 켜질 때 지난 번호 비우기(시계가 과거로 간 번호 포함), 번호 일련번호 순서, 시계 경고와 지우기, 메뉴가 있는 구역은 지우기 막기,
// POS기 앞(127.0.0.1)에서만 비밀번호 다시 정하기(다른 사이트·주소 이름 바꿔치기 막기)와 바뀜 알림(R-13), 첫 설치도 POS기에서만(R-14),
// 서버 정보(M-41), 사설 주소 판정(B-42), 로그인 횟수 제한.
const assert = require('assert')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { spawn, spawnSync } = require('child_process')

const PORT = 8095
const BASE = `http://127.0.0.1:${PORT}`
const PB = process.env.POCKETBASE || path.join(__dirname, 'pocketbase.exe')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const dirs = ['migrations', 'hooks', 'public'].flatMap((d) => [`--${d}Dir`, path.join(__dirname, `pb_${d}`)])

// 이 컴퓨터의 127.0.0.1이 아닌 주소(같은 와이파이의 폰처럼 들어오는 길). 없으면 그 검사는 건너뛴다.
const lanIP = Object.values(os.networkInterfaces()).flat().find((a) => a && a.family === 'IPv4' && !a.internal)?.address

async function call(method, url, body, headers = {}, base = BASE) {
  const res = await fetch(base + url, {
    method, headers: { ...headers, ...(body && { 'Content-Type': 'application/json' }) }, body: body && JSON.stringify(body),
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

// Host 머리글을 바꿔 보내기(fetch는 Host를 못 바꾼다). 응답 상태만 돌려준다.
function rawStatus(method, url, host, form) {
  return new Promise((resolve, reject) => {
    const req = require('http').request({ host: '127.0.0.1', port: PORT, method, path: url,
      headers: { Host: host, ...(form && { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(form) }) } },
    (res) => { res.resume(); res.on('end', () => resolve(res.statusCode)) })
    req.on('error', reject)
    req.end(form)
  })
}

let pb = null
async function startServer(dir, env = {}) {
  pb = spawn(PB, ['serve', '--http', `0.0.0.0:${PORT}`, '--dir', dir, ...dirs], { stdio: 'ignore', env: { ...process.env, ...env } })
  for (let i = 0; ; i++) {
    if (await fetch(`${BASE}/api/health`).then((x) => x.ok, () => false)) return
    assert.ok(i < 100, '임시 서버가 10초 안에 뜨지 않음')
    await sleep(100)
  }
}
async function stopServer() {
  if (!pb) return
  pb.kill()
  await new Promise((x) => pb.once('exit', x))
  pb = null
}

// 매장 안(사설 주소)만 받기(B-42)의 주소 판정. 서버 없이 함수만 검사한다.
function checkPrivateIP() {
  global.$os = { getenv: () => '' }
  const { isPrivateIP } = require('./pb_hooks/safety_lib.js')
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.1', '192.168.0.10', '169.254.1.1', '100.64.0.1', '::1', '::ffff:192.168.0.5', 'fd12::1', 'fe80::1%eth0']) {
    assert.ok(isPrivateIP(ip), `매장 안 주소인데 막음: ${ip}`)
  }
  for (const ip of ['8.8.8.8', '172.32.0.1', '172.15.0.1', '192.169.0.1', '100.128.0.1', '2001:4860::8888', '::ffff:8.8.8.8', '']) {
    assert.ok(!isPrivateIP(ip), `인터넷 주소인데 받음: ${ip}`)
  }
  delete global.$os
}

async function main(dir) {
  checkPrivateIP()
  // ── 첫 설치는 POS기 앞에서만 (R-14), 로그인 화면의 "이 서버: ○○" (M-41) ──
  assert.deepStrictEqual(await ok('설치 전 서버 정보', 'GET', '/api/menuboard/server-info'), { storeName: null, stores: 0, devices: 0, settledDevices: 0, items: 0 })
  if (lanIP) await fails('매장 와이파이에서 첫 설치', 403, 'POST', '/api/menuboard/setup', { email: 'guest@menu.test', password: 'password-1234', storeName: '손님가게' }, {}, `http://${lanIP}:${PORT}`)
  await fails('다른 사이트에서 첫 설치', 403, 'POST', '/api/menuboard/setup', { email: 'guest@menu.test', password: 'password-1234', storeName: '손님가게' }, { Origin: 'http://evil.example' })
  await ok('첫 설치', 'POST', '/api/menuboard/setup', { email: 'owner@menu.test', password: 'password-1234', storeName: '안전가게' })
  assert.deepStrictEqual(await ok('서버 정보', 'GET', '/api/menuboard/server-info'), { storeName: '안전가게', stores: 1, devices: 0, settledDevices: 0, items: 0 })
  const login = await ok('로그인', 'POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'password-1234' })
  const owner = auth(login.token)
  const sid = login.record.store
  const su = auth((await ok('관리자 로그인', 'POST', '/api/collections/_superusers/auth-with-password', { identity: 'admin@menu.test', password: 'password-1234' })).token)

  // ── 자동 백업: 관리자만 지금 만들 수 있고, 7개만 남는다 ──
  await fails('사장님 계정으로 백업', 403, 'POST', '/api/menuboard/backup', null, owner)
  for (let i = 0; i < 5; i++) await ok('손으로 백업 ' + (i + 1), 'POST', '/api/menuboard/backup', null, su)
  const backups = (await ok('백업 목록', 'GET', '/api/backups', null, su)).map((b) => b.key)
  const manual = backups.filter((k) => k.startsWith('@auto_pb_backup_menuboard_manual_'))
  const daily = backups.filter((k) => k.startsWith('@auto_pb_backup_menuboard_') && !manual.includes(k))
  assert.strictEqual(manual.length, 3, `손으로 만든 백업은 3개만 남아야 함: ${manual}`)
  // 서버가 켜질 때는 아직 하루 백업이 없으니 30분 안에(검사에서는 다음 실행 때) 만든다. 손 백업이 자동 백업을 밀어내지 않는다
  assert.ok(daily.length <= 1, `자동 백업: ${daily}`)

  // ── 메뉴가 있는 구역은 지우지 못한다 ──
  const section = await ok('구역', 'POST', '/api/collections/sections/records', { store: sid, name: '커피', sort_order: 1 }, owner)
  const item = await ok('메뉴', 'POST', '/api/collections/items/records', { store: sid, section: section.id, name: '라떼', prices: [{ label: null, amount: 4500 }] }, owner)
  const blocked = await fails('메뉴가 있는 구역 지우기', 400, 'DELETE', `/api/collections/sections/records/${section.id}`, null, owner)
  assert.match(blocked.message, /메뉴 1개/)
  await ok('메뉴 지우기', 'DELETE', `/api/collections/items/records/${item.id}`, null, owner)
  await ok('빈 구역 지우기', 'DELETE', `/api/collections/sections/records/${section.id}`, null, owner)

  // ── 비밀번호 다시 정하기: POS기 앞에서만 ──
  const accounts = await ok('계정 목록', 'GET', '/api/menuboard/local-reset')
  assert.deepStrictEqual(accounts.accounts, [{ email: 'owner@menu.test' }])
  await fails('짧은 비밀번호', 400, 'POST', '/api/menuboard/local-reset', { email: 'owner@menu.test', password: 'short' })
  await fails('없는 계정', 404, 'POST', '/api/menuboard/local-reset', { email: 'nobody@menu.test', password: 'new-password-1' })
  if (lanIP) {
    const lan = `http://${lanIP}:${PORT}`
    await fails('매장 와이파이에서 계정 목록', 403, 'GET', '/api/menuboard/local-reset', null, {}, lan)
    await fails('매장 와이파이에서 다시 정하기', 403, 'POST', '/api/menuboard/local-reset', { email: 'owner@menu.test', password: 'hacked-password' }, { 'X-Forwarded-For': '127.0.0.1' }, lan)
  } else console.log('  (127.0.0.1 말고 다른 주소가 없어 와이파이에서 막히는지는 건너뜀)')
  // POS기 브라우저로 연 다른 사이트가 몰래 부르는 것(CSRF)과 주소 이름 바꿔치기(DNS 리바인딩)는 막는다
  await fails('다른 사이트에서 다시 정하기', 403, 'POST', '/api/menuboard/local-reset', { email: 'owner@menu.test', password: 'hacked-password' }, { Origin: 'http://evil.example' })
  await fails('다른 사이트에서 계정 목록', 403, 'GET', '/api/menuboard/local-reset', null, { Origin: 'https://evil.example' })
  assert.strictEqual(await rawStatus('POST', '/api/menuboard/local-reset', 'evil.example:8095', 'email=owner%40menu.test&password=hacked-password'), 403, '주소 이름 바꿔치기는 403')
  assert.strictEqual(await rawStatus('GET', '/api/menuboard/local-reset', 'localhost:8095'), 200, 'localhost 이름은 된다')
  await ok('POS기 화면(같은 주소)에서', 'GET', '/api/menuboard/local-reset', null, { Origin: BASE })
  await ok('POS기에서 다시 정하기', 'POST', '/api/menuboard/local-reset', { email: 'owner@menu.test', password: 'new-password-1' })
  await fails('예전 로그인은 끊김', 401, 'POST', '/api/menuboard/pos/key', null, owner)
  await fails('예전 비밀번호', 400, 'POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'password-1234' })
  const relogin = await ok('새 비밀번호로 로그인', 'POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'new-password-1' })
  // POS기에서 비밀번호가 바뀐 것을 다음 로그인 때 알려 준다 (R-13)
  const notices = await ok('알림', 'GET', '/api/menuboard/notices', null, auth(relogin.token))
  assert.ok(notices.passwordResetAt > Date.now() - 60000, `비밀번호 바뀜 알림이 없음: ${JSON.stringify(notices)}`)
  await fails('로그인 없이 알림', 401, 'GET', '/api/menuboard/notices')
  await ok('알림 확인', 'POST', '/api/menuboard/notices/seen', null, auth(relogin.token))
  const after = await ok('알림', 'GET', '/api/menuboard/notices', null, auth(relogin.token))
  assert.ok(after.seen === true && after.passwordResetAt === notices.passwordResetAt, `확인한 뒤에도 바뀐 시각은 남아야 함: ${JSON.stringify(after)}`)

  // ── 로그인한 기기와 다른 기기 모두 로그아웃 (M-11) ──
  const phoneUA = { 'User-Agent': 'Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120.0 Mobile Safari/537.36' }
  const phone = await ok('폰 로그인', 'POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'new-password-1' }, phoneUA)
  await ok('폰으로 알림 읽기', 'GET', '/api/menuboard/notices', null, { ...auth(phone.token), ...phoneUA })
  const pcUA = { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36' }
  const list = await ok('기기 목록', 'GET', '/api/menuboard/sessions', null, { ...auth(relogin.token), ...pcUA })
  assert.ok(list.some((x) => x.device === '안드로이드 · 크롬') && list.some((x) => x.current && x.device === 'Windows PC · 크롬'), `기기 목록: ${JSON.stringify(list)}`)
  await fails('로그인 없이 기기 목록', 401, 'GET', '/api/menuboard/sessions')
  const fresh = await ok('다른 기기 모두 로그아웃', 'POST', '/api/menuboard/sessions/logout-others', null, { ...auth(relogin.token), ...pcUA })
  await fails('폰 로그인은 끊김', 401, 'GET', '/api/menuboard/notices', null, { ...auth(phone.token), ...phoneUA })
  await fails('예전 토큰도 끊김', 401, 'GET', '/api/menuboard/notices', null, auth(relogin.token))
  const left = await ok('새 토큰으로 기기 목록', 'GET', '/api/menuboard/sessions', null, { ...auth(fresh.token), ...pcUA })
  assert.ok(left.length === 1 && left[0].current, `로그아웃 뒤엔 이 기기만: ${JSON.stringify(left)}`)
  relogin.token = fresh.token

  // ── 번호 순서는 서버 일련번호(seq) (B-13). 보낸 seq는 무시한다 ──
  const me2 = auth(relogin.token)
  const listCalls = async () => (await ok('번호 목록', 'GET', `/api/collections/calls/records?sort=-seq&filter=${encodeURIComponent(`store='${sid}'`)}`)).items
  const c1 = await ok('번호 21', 'POST', '/api/collections/calls/records', { store: sid, number: 21, seq: 999999 }, me2)
  const c2 = await ok('번호 22', 'POST', '/api/collections/calls/records', { store: sid, number: 22 }, me2)
  assert.ok(c1.seq > 0 && c1.seq < 999999, `보낸 seq를 그대로 씀: ${c1.seq}`)
  assert.strictEqual(c2.seq, c1.seq + 1, '일련번호는 1씩 늘어야 함')
  assert.deepStrictEqual((await listCalls()).map((c) => c.number), [22, 21])
  for (const c of [c1, c2]) await ok('번호 지우기', 'DELETE', `/api/collections/calls/records/${c.id}`, null, me2)

  // ── 시계 확인 (B-13): 처음엔 경고 없음, 로그인 없이 읽힘 ──
  assert.strictEqual((await ok('서버 상태', 'GET', '/api/menuboard/health')).behindSeconds, 0)
  await fails('로그인 없이 시계 경고 지우기', 401, 'POST', '/api/menuboard/clock-ok')

  // ── 서버가 켜질 때 지난 번호를 비운다 (검사에서는 "지난"을 2초로) ──
  // 시계가 과거로 돌아간 경우도 흉내 낸다: 번호 14의 '만든 시각'을 미래로, 서버가 본 마지막 시각을 하루 뒤로.
  await ok('번호 부르기', 'POST', '/api/collections/calls/records', { store: sid, number: 12 }, me2)
  const future = await ok('어제 번호(시계가 뒤로 감)', 'POST', '/api/collections/calls/records', { store: sid, number: 14 }, me2)
  await sleep(2500)
  await stopServer()
  const sql = 'import sqlite3,sys; c=sqlite3.connect(sys.argv[1]); c.execute("update calls set created=? where id=?", ("2099-01-01 00:00:00.000Z", sys.argv[2])); c.commit()'
  let py = spawnSync('python3', ['-c', sql, path.join(dir, 'data.db'), future.id], { encoding: 'utf8' })
  if (py.error) py = spawnSync('python', ['-c', sql, path.join(dir, 'data.db'), future.id], { encoding: 'utf8' }) // 윈도
  assert.strictEqual(py.status, 0, `만든 시각 바꾸기 실패(파이썬 필요): ${py.stderr || py.error}`)
  fs.writeFileSync(path.join(dir, 'menuboard_clock.json'), JSON.stringify({ lastSeen: Date.now() + 24 * 3600 * 1000 }))
  await startServer(dir, { MENUBOARD_CALL_KEEP_SECONDS: '2' })
  const calls = await ok('번호 목록', 'GET', `/api/collections/calls/records?filter=${encodeURIComponent(`store='${sid}'`)}`)
  assert.strictEqual(calls.items.length, 0, '켜질 때 지난 번호(미래 시각 포함)가 남아 있음: ' + calls.items.map((c) => c.number))
  const behind = (await ok('서버 상태', 'GET', '/api/menuboard/health')).behindSeconds
  assert.ok(behind > 23 * 3600, `시계가 하루 뒤로 갔는데 경고가 없음: ${behind}`)
  await ok('시계가 맞습니다', 'POST', '/api/menuboard/clock-ok', null, me2)
  assert.strictEqual((await ok('서버 상태', 'GET', '/api/menuboard/health')).behindSeconds, 0, '시계 경고가 지워지지 않음')
  await ok('방금 부른 번호', 'POST', '/api/collections/calls/records', { store: sid, number: 13 }, auth(relogin.token))
  assert.strictEqual((await ok('번호 목록', 'GET', `/api/collections/calls/records?filter=${encodeURIComponent(`store='${sid}'`)}`)).items.length, 1)

  // ── 로그인 횟수 제한: 같은 주소에서 1분에 20번 넘게 로그인하면 막힌다 ──
  let limited = 0
  for (let i = 0; i < 24; i++) {
    const r = await call('POST', '/api/collections/users/auth-with-password', { identity: 'owner@menu.test', password: 'wrong-' + i })
    if (r.status === 429) limited++
  }
  assert.ok(limited >= 2, `틀린 로그인 24번 중 막힌 것이 ${limited}번`)
}

async function run() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menuboard-safety-'))
  const su = spawnSync(PB, ['superuser', 'upsert', 'admin@menu.test', 'password-1234', '--dir', dir, ...dirs], { encoding: 'utf8' })
  assert.strictEqual(su.status, 0, `관리자 계정 만들기 실패 (${PB}): ${su.stderr || su.error}`)
  let failed = false
  try {
    await startServer(dir)
    await main(dir)
    console.log('OK: 손 백업 3개(자동 백업과 따로), 켜질 때 지난 번호 비우기(시계가 과거로 간 번호 포함), 번호 일련번호 순서, 시계 경고와 지우기, 메뉴 있는 구역 지우기 막기, POS기 앞에서만 비밀번호 다시 정하기와 바뀜 알림, 로그인한 기기와 다른 기기 모두 로그아웃(M-11), 첫 설치도 POS기에서만, 서버 정보, 사설 주소 판정, 로그인 횟수 제한 모두 설계대로입니다.')
  } catch (err) {
    failed = true
    console.error(err)
  } finally {
    await stopServer()
    fs.rmSync(dir, { recursive: true, force: true })
  }
  process.exit(failed ? 1 : 0)
}
run()
