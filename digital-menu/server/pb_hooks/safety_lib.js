// safety.pb.js 가 쓰는 함수들. 이름이 .pb.js로 끝나지 않아 훅으로 직접 실행되지는 않는다.
// 매장 위험 점검표의 서버 쪽 1차 대응: 자동 백업(B-3), 지난 번호 정리(B-4), POS기 앞 비밀번호 다시 정하기(M-10).

// ── 자동 백업 (B-3) ──
// PocketBase 기본 자동 백업은 정해진 시각(cron)에만 돈다. 매장을 닫으며 POS기를 끄는 가게는 그 시각에 꺼져 있어
// 영영 백업이 안 되므로, 30분마다 "마지막 백업이 하루 넘었으면" 백업한다(켜고 30분 안에 하루 한 번).
// 이름이 @auto_pb_backup_ 로 시작해야 관리자 화면(/_/ Settings > Backups)에 자동 백업으로 보이고 거기서 되돌릴 수 있다.
const BACKUP_PREFIX = "@auto_pb_backup_menuboard_"
const BACKUP_KEEP = 7
const BACKUP_EVERY_SECONDS = 20 * 60 * 60 // 하루 영업 중 한 번은 잡히게 24시간보다 조금 짧게

function backupNames(app) {
  const fsys = app.newBackupsFilesystem()
  try {
    return fsys.list("").map((f) => ({ key: f.key, at: Math.floor(f.modTime.unix()) }))
      .filter((f) => f.key.indexOf(BACKUP_PREFIX) === 0 && f.key.slice(-4) === ".zip")
      .sort((a, b) => b.at - a.at)
  } finally {
    fsys.close()
  }
}

function stamp(d) {
  const p = (n, w) => ("000" + n).slice(-(w || 2))
  return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()) + p(d.getMilliseconds(), 3)
}

// A/S 기사가 누른 백업은 이름을 따로 두고 따로 센다. 여러 번 눌러도 매일 자동 백업이 밀려 지워지지 않게.
const MANUAL_PREFIX = BACKUP_PREFIX + "manual_"
const MANUAL_KEEP = 3

// 백업할 때가 되었으면 백업하고 7개(손으로 만든 것은 3개) 넘는 옛 백업을 지운다. 만든 백업 이름(안 만들었으면 "")을 돌려준다.
function backupIfDue(app, manual) {
  const isManual = (f) => f.key.indexOf(MANUAL_PREFIX) === 0
  const list = backupNames(app).filter((f) => !isManual(f))
  const nowSec = Math.floor(Date.now() / 1000)
  // 시계가 뒤로 간 경우(CMOS 배터리)도 "미래의 백업"을 믿지 않고 새로 만든다
  if (!manual && list.length && list[0].at <= nowSec && nowSec - list[0].at < BACKUP_EVERY_SECONDS) return ""
  const name = (manual ? MANUAL_PREFIX : BACKUP_PREFIX) + stamp(new Date()) + ".zip"
  app.createBackup(new Context(), name)
  const fsys = app.newBackupsFilesystem()
  try {
    const all = backupNames(app)
    const auto = all.filter((f) => !isManual(f)).slice(BACKUP_KEEP)
    const hand = all.filter(isManual).slice(MANUAL_KEEP)
    auto.concat(hand).forEach((f) => {
      fsys.delete(f.key)
      try { fsys.delete(f.key + ".attrs") } catch (err) {}
    })
  } finally {
    fsys.close()
  }
  return name
}

// ── 지난 번호 정리 (B-4) ──
// 부른 번호는 이 시간이 지나면 화면에서 빠진다. 손님이 받아 가기에 충분하고, 어제 번호가 아침에 남지 않게.
// 검사할 때만 환경 변수 MENUBOARD_CALL_KEEP_SECONDS 로 바꾼다.
const CALL_KEEP_MINUTES = 10

function callKeepSeconds() {
  const env = Number($os.getenv("MENUBOARD_CALL_KEEP_SECONDS"))
  return env > 0 ? env : CALL_KEEP_MINUTES * 60
}

// 시계가 과거로 돌아간 뒤(CMOS 배터리 + 차단기)에는 어제 부른 번호의 "만든 시각"이 지금보다 미래다.
// 그런 번호도 지난 번호로 보고 지운다(1분 넘게 미래인 것). 서버가 켜질 때도 같은 함수가 돈다.
const FUTURE_SLACK_SECONDS = 60

function sqlTime(ms) {
  return new Date(ms).toISOString().replace("T", " ")
}

// 시계가 앞으로 뛰면(CMOS 배터리가 나간 POS기를 Windows가 나중에 바로잡음) 틀린 과거 시각으로 만든 오늘 번호가
// 한꺼번에 "10분 지남"이 되어 피크 중에 사라진다. 1분마다 도는 정리가 3분 넘게 건너뛴 것을 보면(시계가 뜀 또는 절전)
// 그 뒤 10분 동안은 "10분 지남"으로 지우지 않는다(미래 시각 번호만 지운다). 서버가 켜질 때(bootstrap)는 그대로 지운다.
const JUMP_SECONDS = 3 * 60

function clearOldCalls(app, tick) {
  const now = Date.now()
  const keep = callKeepSeconds() * 1000
  let hold = false
  if (tick) {
    const store = app.store()
    const last = store.get("menuboard_lastTick")
    if (last && now - last > JUMP_SECONDS * 1000) store.set("menuboard_holdUntil", now + keep)
    store.set("menuboard_lastTick", now)
    hold = now < (store.get("menuboard_holdUntil") || 0)
  }
  const filter = hold ? "created > {:after}" : "created < {:before} || created > {:after}"
  const old = app.findRecordsByFilter("calls", filter, "", 1000, 0,
    { before: sqlTime(now - keep), after: sqlTime(now + FUTURE_SLACK_SECONDS * 1000) })
  old.forEach((r) => app.delete(r))
  return old.length
}

// ── 번호 순서 (B-13) ──
// 다음 번호의 일련번호: 지금 남아 있는 번호 중 가장 큰 seq + 1(모든 매장 통틀어). 시계와 상관없다.
// 번호가 모두 지워지면 1부터 다시 시작해도 된다. 순서는 남아 있는 번호끼리만 비교한다.
function nextCallSeq(app) {
  const top = app.findRecordsByFilter("calls", "seq > 0", "-seq", 1, 0)
  return top.length ? top[0].getInt("seq") + 1 : 1
}

// ── POS기 시계 확인 (B-13) ──
// 서버가 본 가장 늦은 시각을 pb_data/menuboard_clock.json에 1분마다 적어 둔다.
// 지금 시각이 그보다 5분 넘게 과거면 시계가 뒤로 간 것: 수정 화면이 "POS기 시계를 맞춰 주세요"를 띄운다.
// 시계를 맞추면(지금 ≥ 적어 둔 시각) 경고가 저절로 사라진다. 시계가 미래였다가 바로잡힌 경우는 수정 화면의
// "시계 맞음" 버튼(POST /api/menuboard/clock-ok)으로 적어 둔 시각을 지금으로 되돌린다.
const CLOCK_BEHIND_SECONDS = 5 * 60

function clockFile(app) {
  return app.dataDir() + "/menuboard_clock.json"
}

function readLastSeen(app) {
  try {
    const v = JSON.parse(toString($os.readFile(clockFile(app))))
    return typeof v.lastSeen === "number" ? v.lastSeen : 0
  } catch (err) {
    return 0
  }
}

function writeLastSeen(app, ms) {
  $os.writeFile(clockFile(app), JSON.stringify({ lastSeen: ms }), 0o644)
}

// 1분마다·켜질 때 부른다. 지금이 더 늦으면 적고, { behindSeconds } 를 돌려준다(뒤로 가지 않았으면 0).
function touchClock(app) {
  const now = Date.now()
  const last = readLastSeen(app)
  if (now > last) writeLastSeen(app, now)
  return clockStatus(app, now)
}

function clockStatus(app, now) {
  now = now || Date.now()
  const behind = Math.floor((readLastSeen(app) - now) / 1000)
  return { behindSeconds: behind > CLOCK_BEHIND_SECONDS ? behind : 0 }
}

function resetClock(app) {
  writeLastSeen(app, Date.now())
}

// ── POS기 앞에서만 되는 비밀번호 다시 정하기 (M-10) ──
// 매장 서버는 메일을 못 보내므로, POS기 자체(127.0.0.1)에서 연 화면만 비밀번호를 다시 정할 수 있게 한다.
// 같은 와이파이의 폰·TV·손님은 주소가 127.0.0.1이 아니라 막힌다. 프록시 머리글(X-Forwarded-For)은 보지 않는다.
function isLocal(e) {
  const ip = e.remoteIP()
  return ip === "127.0.0.1" || ip === "::1"
}

// 주소(Host·Origin)의 이름이 이 컴퓨터 자신인지. 포트는 보지 않는다.
function loopbackName(hostPort) {
  const m = String(hostPort || "").toLowerCase().match(/^(\[[^\]]*\]|[^:]*)/)
  const name = m ? m[1] : ""
  return name === "127.0.0.1" || name === "localhost" || name === "[::1]"
}

// POS기 브라우저에서 연 다른 사이트가 몰래 이 경로를 부르지 못하게(점검표 B-11) 주소 이름도 본다:
// - Host가 127.0.0.1·localhost가 아니면 거절(주소 이름 바꿔치기, DNS 리바인딩)
// - Origin이 있으면 그것도 127.0.0.1·localhost여야 함(다른 사이트의 fetch·양식 보내기)
function requireLocal(e, message) {
  const origin = e.request.header.get("Origin")
  if (!isLocal(e) || !loopbackName(e.request.host) || (origin && !loopbackName(origin.replace(/^[a-z]+:\/\//i, "")))) {
    throw new ForbiddenError(message || "비밀번호 다시 정하기는 POS기에서 http://127.0.0.1:8090/reset.html 로 열어야 합니다.")
  }
}

// ── 매장 안에서 온 요청만 받기 (B-42) ──
// 공유기 포트 포워딩·DMZ·공인 IP 회선으로 서버가 인터넷에 드러나도, 사설 주소(매장 LAN)가 아닌 곳에서 온 요청은 거절한다.
// 사설 주소: 127/8, 10/8, 172.16/12, 192.168/16, 169.254/16(공유기 없이 직결), 100.64/10(LTE 공유기), IPv6 ::1, fc00::/7, fe80::/10.
// 나중에 인터넷에 여는 서버(프랜차이즈 본사)는 환경 변수 MENUBOARD_ALLOW_PUBLIC=1 로 끈다.
function isPrivateIP(ip) {
  ip = String(ip || "").toLowerCase().replace(/^\[|\]$/g, "").replace(/%.*$/, "")
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/)
  if (mapped) ip = mapped[1]
  const v4 = ip.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/)
  if (v4) {
    const a = Number(v4[1]), b = Number(v4[2])
    return a === 127 || a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
      (a === 169 && b === 254) || (a === 100 && b >= 64 && b <= 127)
  }
  if (ip === "::1") return true
  return /^f[cd][0-9a-f]{0,2}:/.test(ip) || /^fe[89ab][0-9a-f]?:/.test(ip)
}

function allowPublic() {
  return $os.getenv("MENUBOARD_ALLOW_PUBLIC") === "1"
}

// ── POS기에서 비밀번호를 바꾼 기록 (R-13) ──
// reset.html로 비밀번호를 바꾸면 그 계정 id와 시각을 pb_data/menuboard_notices.json에 남긴다.
// 수정 화면은 로그인한 뒤 이 기록을 읽어 "○월 ○일 ○시 POS기에서 비밀번호가 바뀌었습니다"를 띄우고, 확인하면 seen 표시를 한다.
function noticeFile(app) {
  return app.dataDir() + "/menuboard_notices.json"
}
function readNotices(app) {
  try {
    const v = JSON.parse(toString($os.readFile(noticeFile(app))))
    return v && typeof v === "object" ? v : {}
  } catch (err) {
    return {}
  }
}
function writeNotices(app, notices) {
  $os.writeFile(noticeFile(app), JSON.stringify(notices), 0o600)
}
function notePasswordReset(app, userId) {
  const n = readNotices(app)
  n[userId] = { passwordResetAt: Date.now() }
  writeNotices(app, n)
}
function noticesFor(app, userId) {
  return readNotices(app)[userId] || {}
}
// 봤다고 표시한다. 시각은 지우지 않는다: 수정 화면이 "마지막으로 POS기에서 비밀번호를 바꾼 때"를 계속 보여 준다.
// (바꾼 사람이 먼저 로그인해 알림을 지워도 사장님이 나중에 볼 수 있게)
function clearNotices(app, userId) {
  const n = readNotices(app)
  if (n[userId] && !n[userId].seen) { n[userId].seen = true; writeNotices(app, n) }
}

// ── 로그인한 기기 (M-11) ──
// 로그인이 30일 유지·자동 연장이라 그만둔 직원 폰이 계속 붙어 있을 수 있다. 계정마다 어떤 기기가 언제 마지막으로 썼는지
// pb_data/menuboard_sessions.json 에 남기고(기기 = 브라우저 종류 + 주소), 수정 화면에서 "다른 기기 모두 로그아웃"을 한다.
const SESSION_WRITE_MS = 5 * 60 * 1000 // 같은 기기는 5분에 한 번만 적는다
const SESSION_KEEP = 20
function sessionFile(app) {
  return app.dataDir() + "/menuboard_sessions.json"
}
function readSessions(app) {
  try {
    const v = JSON.parse(toString($os.readFile(sessionFile(app))))
    return v && typeof v === "object" ? v : {}
  } catch (err) {
    return {}
  }
}
function deviceName(ua) {
  ua = String(ua || "")
  const os = /iPhone|iPad/.test(ua) ? "아이폰·아이패드" : /Android/.test(ua) ? "안드로이드" : /Windows/.test(ua) ? "Windows PC"
    : /Mac OS X/.test(ua) ? "맥" : "기타 기기"
  const br = /SamsungBrowser/.test(ua) ? "삼성 인터넷" : /Edg\//.test(ua) ? "엣지" : /CriOS|Chrome\//.test(ua) ? "크롬"
    : /Safari\//.test(ua) ? "사파리" : /Firefox\//.test(ua) ? "파이어폭스" : ""
  return br ? os + " · " + br : os
}
function touchSession(app, userId, ua, ip) {
  const key = $security.sha256(String(ua || "") + "|" + ip).slice(0, 16)
  const memo = "menuboard_sess_" + userId + "_" + (app.store().get("menuboard_sessgen_" + userId) || 0) + "_" + key
  const now = Date.now()
  const last = app.store().get(memo)
  if (last && now - last < SESSION_WRITE_MS) return
  app.store().set(memo, now)
  const all = readSessions(app)
  const mine = all[userId] || {}
  mine[key] = { device: deviceName(ua), ip: String(ip || ""), lastUsed: now }
  const keys = Object.keys(mine).sort((a, b) => mine[b].lastUsed - mine[a].lastUsed)
  keys.slice(SESSION_KEEP).forEach((k) => { delete mine[k] })
  // 30일(로그인 유지 기간) 넘게 안 쓴 기록은 지운다: 이미 끊긴 로그인이고, 주소를 오래 들고 있지 않게
  Object.keys(mine).forEach((k) => { if (now - mine[k].lastUsed > 30 * 24 * 3600 * 1000) delete mine[k] })
  all[userId] = mine
  $os.writeFile(sessionFile(app), JSON.stringify(all), 0o600)
}
// 최근에 쓴 순서. [{ device, ip, lastUsed(ms), current }]
function sessionsFor(app, userId, ua, ip) {
  const cur = $security.sha256(String(ua || "") + "|" + ip).slice(0, 16)
  const mine = readSessions(app)[userId] || {}
  return Object.keys(mine).sort((a, b) => mine[b].lastUsed - mine[a].lastUsed)
    .map((k) => ({ device: mine[k].device, ip: mine[k].ip, lastUsed: mine[k].lastUsed, current: k === cur }))
}
function clearSessions(app, userId) {
  const all = readSessions(app)
  delete all[userId]
  app.store().set("menuboard_sessgen_" + userId, Date.now()) // 5분 메모를 무효로 해 바로 다시 적게
  $os.writeFile(sessionFile(app), JSON.stringify(all), 0o600)
}

module.exports = {
  touchSession, sessionsFor, clearSessions, deviceName,
  BACKUP_PREFIX, BACKUP_KEEP, MANUAL_PREFIX, MANUAL_KEEP, CALL_KEEP_MINUTES,
  backupNames, backupIfDue, clearOldCalls, isLocal, requireLocal,
  nextCallSeq, touchClock, clockStatus, resetClock, CLOCK_BEHIND_SECONDS,
  isPrivateIP, allowPublic, notePasswordReset, noticesFor, clearNotices,
}
