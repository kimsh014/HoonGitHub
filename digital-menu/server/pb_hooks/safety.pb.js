/// <reference path="../pb_data/types.d.ts" />
// 매장 위험 점검표의 서버 쪽 1차 대응. 함수는 safety_lib.js.
// - 자동 백업: 30분마다 확인해 하루 한 번, 7개 보관 (B-3)
// - 부른 번호: 10분 지나면 빼고, 서버가 켜질 때도 지난 번호를 비움 (B-4)
// - 메뉴가 있는 구역은 지우지 못하게 (M-4, 구역을 지우면 메뉴까지 지워지는 사고 막기)
// - POS기 앞(127.0.0.1)에서만 되는 비밀번호 다시 정하기 (M-10), 화면은 pb_public/reset.html

cronAdd("menuboard_backup", "*/30 * * * *", () => {
  const lib = require(`${__hooks}/safety_lib.js`)
  try {
    const name = lib.backupIfDue($app, false)
    if (name) $app.logger().info("메뉴판 자동 백업", "name", name)
  } catch (err) {
    $app.logger().error("메뉴판 자동 백업 실패", "error", String(err))
  }
})

cronAdd("menuboard_old_calls", "* * * * *", () => {
  const lib = require(`${__hooks}/safety_lib.js`)
  lib.clearOldCalls($app, true)
  try { lib.touchClock($app) } catch (err) { $app.logger().error("시계 기록 실패", "error", String(err)) }
})

// 서버가 켜질 때: 꺼져 있던 동안 지난 번호를 비운다(어제 번호가 아침에 뜨지 않게).
onBootstrap((e) => {
  e.next()
  const lib = require(`${__hooks}/safety_lib.js`)
  try { lib.clearOldCalls(e.app) } catch (err) { /* 첫 설치 직후 마이그레이션 전이면 calls가 아직 없을 수 있다 */ }
  try {
    const clock = lib.touchClock(e.app)
    if (clock.behindSeconds) e.app.logger().warn("POS기 시계가 과거로 돌아감(B-13)", "behindSeconds", clock.behindSeconds)
  } catch (err) {}
})

// 수정 화면이 15초마다 부른다. 대답이 없으면 "서버가 꺼져 있습니다"(B-11), behindSeconds가 0이 아니면 시계 경고(B-13).
// 로그인 없이 된다. 매장 정보는 담지 않는다.
routerAdd("GET", "/api/menuboard/health", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  return e.json(200, { ok: true, now: Date.now(), behindSeconds: lib.clockStatus(e.app).behindSeconds })
})

// 시계가 미래로 잘못 가 있다가 바로잡힌 경우, 수정 화면의 "시계가 맞습니다" 버튼이 부른다. 로그인한 매장 계정·관리자만.
routerAdd("POST", "/api/menuboard/clock-ok", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  lib.resetClock(e.app)
  e.app.logger().warn("POS기 시계 경고를 지움")
  return e.json(200, { behindSeconds: 0 })
}, $apis.requireAuth("users", "_superusers"))

// 메뉴가 있는 구역은 지우지 못하게 한다. 관리자(superuser)는 그대로 지울 수 있다.
onRecordDeleteRequest((e) => {
  if (!e.hasSuperuserAuth()) {
    const count = e.app.countRecords("items", $dbx.hashExp({ section: e.record.id }))
    if (count > 0) {
      throw new BadRequestError("이 구역에 메뉴 " + count + "개가 있습니다. 메뉴를 다른 구역으로 옮기거나 지운 뒤 구역을 지워 주세요.")
    }
  }
  e.next()
}, "sections")

// 지금 백업을 하나 만든다(관리자만). A/S 기사가 POS기를 바꾸거나 업데이트하기 전에 쓴다. 최근 3개만 남고 자동 백업과 따로 센다.
routerAdd("POST", "/api/menuboard/backup", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  return e.json(200, { name: lib.backupIfDue(e.app, true) })
}, $apis.requireSuperuserAuth())

// 비밀번호 다시 정하기 화면이 계정 목록을 읽는다. POS기 앞에서만.
routerAdd("GET", "/api/menuboard/local-reset", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  lib.requireLocal(e)
  const users = e.app.findRecordsByFilter("users", "", "created", 50, 0)
  return e.json(200, { accounts: users.map((u) => ({ email: u.email() })) })
})

// 본문: { "email": "...", "password": "새 비밀번호" }. 바꾸면 그 계정으로 로그인해 있던 다른 기기는 모두 로그아웃된다.
routerAdd("POST", "/api/menuboard/local-reset", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  lib.requireLocal(e)
  const body = e.requestInfo().body || {}
  const password = typeof body.password === "string" ? body.password : ""
  if (password.length < 8) throw new BadRequestError("새 비밀번호는 8자 이상이어야 합니다.")
  let user
  try {
    user = e.app.findAuthRecordByEmail("users", String(body.email || ""))
  } catch (err) {
    throw new NotFoundError("그 이메일의 계정이 없습니다.")
  }
  user.setPassword(password) // 토큰 키도 바뀌어 예전 로그인은 모두 끊긴다
  e.app.save(user)
  try { lib.clearSessions(e.app, user.id) } catch (err) {} // 비밀번호가 바뀌면 모든 로그인이 끊기므로 기기 목록도 비운다
  try { lib.notePasswordReset(e.app, user.id) } catch (err) { e.app.logger().error("비밀번호 바뀜 기록 실패", "error", String(err)) }
  e.app.logger().warn("POS기에서 비밀번호를 다시 정함", "email", user.email())
  return e.json(200, { email: user.email() })
})

// 로그인한 계정에 남은 알림(R-13). { passwordResetAt: ms, seen: 봤는지 } — POS기에서 비밀번호가 마지막으로 바뀐 시각. 없으면 {}.
routerAdd("GET", "/api/menuboard/notices", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  return e.json(200, lib.noticesFor(e.app, e.auth.id))
}, $apis.requireAuth("users"))

// 알림을 봤다(seen 표시, 시각은 남긴다).
routerAdd("POST", "/api/menuboard/notices/seen", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  lib.clearNotices(e.app, e.auth.id)
  return e.json(200, {})
}, $apis.requireAuth("users"))

// 매장 안(사설 주소)에서 온 요청만 받는다(B-42). 서버가 실수로 인터넷에 드러나도 메뉴·로그인·관리자 화면을 막는다.
// 가장 먼저 돌도록 우선순위를 높게 둔다. MENUBOARD_ALLOW_PUBLIC=1 이면 끈다.
routerUse(new Middleware((e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  if (!lib.allowPublic() && !lib.isPrivateIP(e.remoteIP())) {
    throw new ForbiddenError("이 메뉴판 서버는 매장 안 와이파이·랜에서만 쓸 수 있습니다.")
  }
  return e.next()
}, -1000, "menuboard_private_only"))

// 로그인한 기기 기록(M-11): 매장 계정으로 들어온 요청마다(같은 기기는 5분에 한 번) 마지막 사용 시각을 적는다.
// 로그인 토큰을 읽은 뒤에 돌아야 e.auth가 있다(기본 우선순위).
routerUse(new Middleware((e) => {
  try {
    if (e.auth && e.auth.collection().name === "users") {
      const lib = require(`${__hooks}/safety_lib.js`)
      lib.touchSession(e.app, e.auth.id, e.request.header.get("User-Agent"), e.realIP())
    }
  } catch (err) {
    e.app.logger().warn("로그인 기기 기록 실패", "error", String(err))
  }
  return e.next()
}, 0, "menuboard_sessions"))

// 로그인한 기기 목록(M-11). [{ device: "안드로이드 · 크롬", ip, lastUsed: ms, current: 지금 이 기기인지 }]
routerAdd("GET", "/api/menuboard/sessions", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  return e.json(200, lib.sessionsFor(e.app, e.auth.id, e.request.header.get("User-Agent"), e.realIP()))
}, $apis.requireAuth("users"))

// 다른 기기 모두 로그아웃(M-11): 계정의 토큰 키를 새로 만들어 지금까지 나간 로그인을 모두 끊고, 이 기기에는 새 토큰을 준다.
// 그만둔 직원 폰이 30일 로그인으로 계속 붙어 있는 것을 끊는다. 비밀번호도 알고 있다면 비밀번호를 바꿔야 한다.
routerAdd("POST", "/api/menuboard/sessions/logout-others", (e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  const user = e.app.findRecordById("users", e.auth.id)
  user.refreshTokenKey()
  e.app.save(user)
  lib.clearSessions(e.app, user.id)
  lib.touchSession(e.app, user.id, e.request.header.get("User-Agent"), e.realIP())
  e.app.logger().warn("다른 기기 모두 로그아웃", "email", user.email())
  return e.json(200, { token: user.newAuthToken() })
}, $apis.requireAuth("users"))
