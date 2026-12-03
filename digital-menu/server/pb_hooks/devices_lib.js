// devices.pb.js 가 쓰는 함수들. 이름이 .pb.js로 끝나지 않아 훅으로 직접 실행되지는 않는다.

const MAX_DEVICES = 50 // 매장 하나에 붙일 수 있는 TV 수(아무나 등록해 목록을 채우지 못하게)
const MAX_SHOT = 3 * 1024 * 1024
const ONLINE_SECONDS = 45 // 이만큼 보고가 없으면 끊긴 TV(devices.html과 같다)
const MAX_ADB_MINUTES = 60 // A/S 연결은 짧게. 더 필요하면 다시 연다(점검표 R-1)

function now() {
  return Math.floor(Date.now() / 1000)
}

// TV 요청 머리글 "X-Device-Token: <토큰>" 으로 TV를 찾는다.
function deviceByToken(app, request) {
  const token = (request.header.get("X-Device-Token") || "").trim()
  if (!token) throw new UnauthorizedError("기기 토큰이 없습니다.")
  try {
    return app.findFirstRecordByData("devices", "token_hash", $security.sha256(token))
  } catch (err) {
    // TV는 이 응답을 받으면 토큰을 버리고 다시 등록한다(관리 화면에서 TV를 지운 경우)
    throw new UnauthorizedError("등록되지 않은 기기입니다.")
  }
}

// 매장 계정이 자기 매장 TV만 다루게 한다. 관리자(A/S 기사, superuser)는 모든 TV를 다룬다.
function ownDevice(app, e) {
  const superuser = e.hasSuperuserAuth()
  const storeId = !superuser && e.auth && e.auth.getString("store")
  if (!superuser && !storeId) throw new ForbiddenError("매장 계정으로 로그인해 주세요.")
  let device
  try {
    device = app.findRecordById("devices", e.request.pathValue("id"))
  } catch (err) {
    throw new NotFoundError("TV가 없습니다.")
  }
  if (!superuser && device.getString("store") !== storeId) throw new NotFoundError("TV가 없습니다.")
  return device
}

// 등록할 매장: 요청에 매장 번호가 있으면 그 매장, 없으면 이 서버의 하나뿐인 (가맹점 아닌) 매장.
function storeForRegister(app, storeId) {
  if (storeId) {
    try {
      return app.findRecordById("stores", String(storeId))
    } catch (err) {
      throw new NotFoundError("매장 번호가 올바르지 않습니다.")
    }
  }
  const stores = app.findRecordsByFilter("stores", "kind != 'franchise'", "", 2, 0)
  if (stores.length !== 1) {
    throw new BadRequestError(stores.length ? "이 서버에 매장이 여럿입니다. 매장 번호를 함께 보내 주세요." : "아직 매장이 없습니다.")
  }
  return stores[0]
}

function str(v, max) {
  return typeof v === "string" ? v.slice(0, max) : ""
}

function int(v, min, max) {
  return typeof v === "number" && v % 1 === 0 && v >= min && v <= max ? v : null
}

const SERVER_RE = /^[A-Za-z0-9.-]+(:[0-9]{1,5})?$/
const ROTATIONS = [0, 90, 180, 270]

// TV가 알려 온 설정 중 아는 칸만 남긴다.
function cleanReported(r) {
  r = r || {}
  return {
    server: str(r.server, 100),
    screen: int(r.screen, 1, 4),
    zoom: int(r.zoom, 25, 400),
    rotation: ROTATIONS.indexOf(r.rotation) >= 0 ? r.rotation : null,
    brightness: int(r.brightness, -1, 100),
    adb: typeof r.adb === "boolean" ? r.adb : null,       // 지금 ADB가 켜져 있는지(권한이 없으면 null)
    canAdb: r.canAdb === true,                             // ADB를 켜고 끌 권한이 있는지
    rev: int(r.rev, 0, 1e9),                               // 마지막으로 적용한 desired 번호
    usb: str(r.usb, 200),                                  // 마지막 USB 설정 파일 적용 결과
    note: str(r.note, 200),                                // 그 밖의 알림(예: 바꾸라는 서버 주소에 붙지 못함)
    width: int(r.width, 0, 10000),
    height: int(r.height, 0, 10000),
    starts: int(r.starts, 0, 1e6),                         // 오늘(TV 시계 기준) 앱이 켜진 횟수(B-37: 자꾸 꺼졌다 켜지는 TV 찾기)
    startedAt: int(r.startedAt, 0, 1e13),                  // 마지막으로 켜진 시각(밀리초, TV 시계)
    upSeconds: int(r.upSeconds, 0, 1e9),                   // 마지막으로 켜진 뒤 지난 초(TV 시계가 틀려도 맞음)
    screenOff: r.screenOff === true,                       // 화면이 꺼지며 보낸 마지막 보고(B-73). 이 뒤로 보고가 멈춤
    remoteOff: r.remoteOff === true,                       // 그중 리모컨 전원으로 끈 것(화면 항상 켬이 켜진 TV, B-74)
    update: str(r.update, 200),                            // 지난 업데이트가 취소·실패한 까닭(M-72). 새 버전이 깔리면 비움
    newVersion: str(r.newVersion, 40),                     // 서버에 올라와 아직 안 깐 새 버전(M-72)
  }
}

// 관리 화면이 보낸 설정을 검사한다. 보낸 칸만 바꾼다. 틀리면 400.
function cleanDesired(body, old) {
  const d = Object.assign({}, old || {})
  const bad = (m) => { throw new BadRequestError(m) }
  if (body.screen !== undefined) d.screen = int(body.screen, 1, 4) || bad("화면 번호는 1~4 입니다.")
  if (body.zoom !== undefined) d.zoom = int(body.zoom, 25, 400) || bad("글자 배율은 25~400% 입니다.")
  if (body.rotation !== undefined) {
    if (ROTATIONS.indexOf(body.rotation) < 0) bad("화면 방향은 0, 90, 180, 270 중 하나입니다.")
    d.rotation = body.rotation
  }
  if (body.brightness !== undefined) {
    // -1 = TV 기본 밝기에 맡김
    const b = int(body.brightness, -1, 100)
    if (b === null || (b >= 0 && b < 10)) bad("밝기는 10~100% 이거나 -1(기본)입니다.")
    d.brightness = b
  }
  if (body.server !== undefined) {
    if (typeof body.server !== "string" || !SERVER_RE.test(body.server.trim())) bad("서버 주소는 192.168.0.10:8090 형식입니다.")
    d.server = body.server.trim()
  }
  return d
}

// TV에 돌려줄 명령: 바뀐 설정, 재시작·캡처 요청 번호, ADB 열림 여부.
function orders(device) {
  const until = device.getInt("adb_until")
  return {
    id: device.id,
    rev: device.getInt("rev"),
    desired: JSON.parse(device.getString("desired") || "null") || {},
    restartRev: device.getInt("restart_rev"),
    shotRev: device.getInt("shot_rev"),
    adbSeconds: Math.max(0, until - now()),
  }
}

// TV가 설정을 따로 받지 않았을 때 쓰는 값. 되돌릴 때 직전 설정에 없던 칸을 이 값으로 채운다.
const DESIRED_DEFAULTS = { screen: 1, zoom: 100, rotation: 0, brightness: -1 }

// 되돌릴 설정: 직전 설정 + 지금 설정에만 있는 칸은 기본값. 서버 주소는 되돌리지 않는다
// (TV는 새 서버에 실제로 붙어 본 뒤에만 옮기고, A/S가 POS기를 바꾼 뒤 옛 주소로 돌리는 실수를 막는다).
// 직전 설정에 없던 칸은 바꾸기 전에 TV가 알려 온 실제 값(TV 설정 화면·USB로 맞춘 값), 그것도 없으면 기본값으로 채운다.
function restoreDesired(prev, current, reported) {
  const d = Object.assign({}, prev || {})
  const cur = current || {}
  const rep = reported || {}
  for (const k in DESIRED_DEFAULTS) {
    if (d[k] !== undefined || cur[k] === undefined) continue
    d[k] = rep[k] !== undefined && rep[k] !== null ? rep[k] : DESIRED_DEFAULTS[k]
  }
  if (cur.server !== undefined) d.server = cur.server
  else delete d.server
  return d
}

function who(e) {
  const safety = require(`${__hooks}/safety_lib.js`)
  return {
    at: now(),
    by: safety.deviceName(e.request.header.get("User-Agent")), // 보내는 쪽이 꾸밀 수 있음: 단서일 뿐 증거가 아님
    ip: String(e.realIP() || ""),
    admin: e.hasSuperuserAuth(), // A/S 관리자 로그인으로 바꿈
  }
}

// TV 설정을 바꾼 때·기기와 바꾸기 전 설정을 남긴다(B-58). before = { name, desired }
function logConfig(e, device, before, undo) {
  const old = JSON.parse(device.getString("config_log") || "null") || {}
  // 바꾸기 전에 TV가 알려 온 실제 값도 함께 남긴다(되돌릴 때 직전 설정에 없던 칸을 이 값으로)
  const rep = JSON.parse(device.getString("reported") || "null") || {}
  const seen = {}
  for (const k in DESIRED_DEFAULTS) if (rep[k] !== undefined && rep[k] !== null) seen[k] = rep[k]
  const log = Object.assign(who(e), { undo: !!undo, prev: { name: before.name, desired: before.desired, reported: seen } })
  if (old.restart) log.restart = old.restart
  if (old.confirmed) log.confirmed = old.confirmed
  device.set("config_log", log)
}

// [설정 확정](B-59): 되돌릴 직전 설정을 지우고, 누가 언제 확정했는지 남긴다. 마지막 변경·다시 켜기 기록은 둔다.
function logConfirm(e, device) {
  const log = JSON.parse(device.getString("config_log") || "null") || {}
  delete log.prev
  log.confirmed = who(e)
  device.set("config_log", log)
}

// 다시 켜기도 언제·어느 기기에서 눌렀는지 남긴다(B-58). 설정 기록은 그대로 둔다.
function logRestart(e, device) {
  const log = JSON.parse(device.getString("config_log") || "null") || {}
  log.restart = who(e)
  device.set("config_log", log)
}

module.exports = {
  MAX_DEVICES, MAX_SHOT, MAX_ADB_MINUTES, now, deviceByToken, ownDevice, storeForRegister, str, cleanReported, cleanDesired, orders,
  logConfig, logRestart, logConfirm, restoreDesired, DESIRED_DEFAULTS, ONLINE_SECONDS,
}
