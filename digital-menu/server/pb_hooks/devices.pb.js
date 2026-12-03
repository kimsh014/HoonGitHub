/// <reference path="../pb_data/types.d.ts" />
// TV(보드) 원격 관리. 천장에 붙은 TV를 사다리 없이 POS기의 관리 화면(devices.html)에서 손보기 위한 것.
// TV 쪽: 등록 → 15초마다 보고(지금 설정을 알리고 할 일을 받음) → 캡처 요청이 있으면 JPEG를 올림.
// 관리 화면 쪽: 설정 바꾸기, 재시작, 캡처 요청, A/S 연결(네트워크 ADB) 열기·닫기. 목록·삭제는 PocketBase 기본 API.
// 사용법은 ../README.md의 "TV 원격 관리".

// ── TV가 부르는 곳 ──

// 처음 한 번: 기기 토큰을 받는다. 토큰 원문은 이 응답에서만 나간다.
// 본문: { "name": "카운터 위", "model": "...", "version": "1.2", "store": "매장번호(서버에 매장이 여럿일 때만)" }
// ponytail: 같은 망에 있으면 누구나 등록할 수 있다(매장당 50대까지). 등록만으로는 메뉴를 바꿀 수 없고, 모르는 TV는 관리 화면에서 지운다.
routerAdd("POST", "/api/menuboard/devices/register", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const body = e.requestInfo().body || {}
  const store = lib.storeForRegister(e.app, body.store)
  const count = e.app.countRecords("devices", $dbx.hashExp({ store: store.id }))
  if (count >= lib.MAX_DEVICES) throw new BadRequestError("이 매장에 등록된 TV가 너무 많습니다. 관리 화면에서 안 쓰는 TV를 지워 주세요.")
  const token = "mbdev_" + $security.randomString(40)
  const device = new Record(e.app.findCollectionByNameOrId("devices"))
  device.set("store", store.id)
  device.set("name", lib.str(body.name, 50) || "TV " + (count + 1))
  device.set("model", lib.str(body.model, 100))
  device.set("version", lib.str(body.version, 30))
  device.set("token_hash", $security.sha256(token))
  device.set("ip", e.realIP())
  device.set("last_seen", lib.now())
  e.app.save(device)
  return e.json(200, { id: device.id, token: token, store: store.id })
})

// 서버 주소가 바뀔 때(다시 찾기·원격 주소 변경) TV가 "이 서버가 정말 나를 등록한 매장 서버인가"를 묻는다(점검표 R-7②, R-8).
// 서버는 토큰 원문을 모르고 해시(token_hash)만 안다. TV는 토큰을 보내지 않고, 서버가 그 해시를 아는지만 증명받는다:
//   본문 { nonce: TV가 만든 무작위 32~128자(16진수), hint: sha256(sha256(토큰)) 앞 16자 }
//   응답 { proof: HMAC-SHA256(키 = token_hash, 글 = nonce) 16진수 }
// 가짜 서버는 token_hash를 모르므로 proof를 만들 수 없다. 모르는 TV면 404. 로그인 없이 된다(증명은 해시를 드러내지 않는다).
routerAdd("POST", "/api/menuboard/devices/challenge", (e) => {
  const body = e.requestInfo().body || {}
  const nonce = String(body.nonce || ""), hint = String(body.hint || "").toLowerCase()
  if (!/^[0-9a-f]{32,128}$/.test(nonce) || !/^[0-9a-f]{16}$/.test(hint)) throw new BadRequestError("nonce·hint 형식이 틀렸습니다.")
  const rows = e.app.findRecordsByFilter("devices", "token_hash != ''", "", 2000, 0)
  const mine = rows.find((d) => $security.sha256(d.getString("token_hash")).slice(0, 16) === hint)
  if (!mine) throw new NotFoundError("이 서버는 이 TV를 모릅니다.")
  return e.json(200, { proof: $security.hs256(nonce, mine.getString("token_hash")) })
})

// 15초마다: 지금 설정을 알리고, 바뀐 설정·재시작·캡처·ADB 지시를 받는다.
// 본문: { "version": "1.2", "model": "...", "reported": { server, screen, zoom, rotation, brightness, adb, canAdb, rev, usb, width, height, screenOff, remoteOff, update, newVersion … } }
routerAdd("POST", "/api/menuboard/devices/report", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.deviceByToken(e.app, e.request)
  const body = e.requestInfo().body || {}
  device.set("version", lib.str(body.version, 30))
  device.set("model", lib.str(body.model, 100))
  device.set("reported", lib.cleanReported(body.reported))
  device.set("ip", e.realIP())
  device.set("last_seen", lib.now())
  e.app.save(device)
  return e.json(200, lib.orders(device))
})

// 캡처 요청을 받은 TV가 지금 화면을 JPEG 본문 그대로 올린다.
routerAdd("POST", "/api/menuboard/devices/shot", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.deviceByToken(e.app, e.request)
  const bytes = toBytes(e.request.body, lib.MAX_SHOT + 1)
  if (bytes.length > lib.MAX_SHOT) throw new BadRequestError("사진이 너무 큽니다.")
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new BadRequestError("JPEG만 받습니다.")
  device.set("shot", $filesystem.fileFromBytes(bytes, "shot.jpg"))
  device.set("shot_at", lib.now())
  e.app.save(device)
  return e.json(200, { ok: true })
})

// ── 관리 화면이 부르는 곳 (매장 계정 로그인, 자기 매장 TV만) ──

// 설정 바꾸기. 본문에 바꿀 칸만: { name, screen, zoom, rotation, brightness, server }
// TV는 다음 보고 때 받아 적용한다. 서버 주소는 TV가 새 주소에 실제로 붙어 본 뒤에만 바꾼다.
routerAdd("POST", "/api/menuboard/devices/{id}/config", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  const body = e.requestInfo().body || {}
  // 바꾸기 전 설정은 이름을 바꾸기 전에 잡는다(B-58: 이름도 되돌릴 수 있게)
  const before = { name: device.getString("name"), desired: JSON.parse(device.getString("desired") || "null") }
  if (body.name !== undefined) {
    const name = lib.str(body.name, 50).trim()
    if (!name) throw new BadRequestError("TV 이름을 적어 주세요.")
    device.set("name", name)
  }
  const desired = lib.cleanDesired(body, before.desired)
  // 아무것도 안 바뀐 요청은 기록·rev를 건드리지 않는다. 빈 요청으로 앞 기록과 되돌릴 설정을 덮지 못하게(B-58)
  if (device.getString("name") === before.name && JSON.stringify(desired) === JSON.stringify(before.desired || {})) {
    return e.json(200, { rev: device.getInt("rev"), desired: desired, unchanged: true })
  }
  device.set("desired", desired)
  device.set("rev", device.getInt("rev") + 1)
  lib.logConfig(e, device, before, false)
  e.app.save(device)
  return e.json(200, { rev: device.getInt("rev"), desired: desired })
}, $apis.requireAuth("users", "_superusers"))

// 직전 설정으로 되돌리기(B-58). 마지막 변경 한 번만 되돌린다(되돌린 것을 다시 되돌리면 되돌리기 전으로).
routerAdd("POST", "/api/menuboard/devices/{id}/config/undo", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  const log = JSON.parse(device.getString("config_log") || "null")
  if (!log || !log.prev) throw new BadRequestError("되돌릴 설정이 없습니다.")
  // 화면에서 본 기록과 지금 기록이 다르면(그사이 다른 변경·두 번 누름) 거절한다(M-59)
  const seenAt = (e.requestInfo().body || {}).at
  if (seenAt !== undefined && seenAt !== null && Number(seenAt) !== log.at) {
    throw new ApiError(409, "그사이 TV 설정이 다시 바뀌었습니다. 화면을 새로 보고 다시 눌러 주세요.")
  }
  const before = { name: device.getString("name"), desired: JSON.parse(device.getString("desired") || "null") }
  if (log.prev.name) device.set("name", log.prev.name)
  // TV는 받은 칸만 바꾼다. 직전 설정에 없던 칸은 그때 TV 실제 값(없으면 기본값)으로 채워 보내야 TV가 실제로 돌아온다(B-58)
  const desired = lib.restoreDesired(log.prev.desired, before.desired, log.prev.reported)
  device.set("desired", desired)
  device.set("rev", device.getInt("rev") + 1)
  lib.logConfig(e, device, before, true)
  e.app.save(device)
  return e.json(200, { rev: device.getInt("rev"), desired: desired })
}, $apis.requireAuth("users", "_superusers"))

// 지금 설정 확정(B-59). A/S 기사가 일을 마칠 때 누른다. 직전 설정을 지워, 다음 날 [되돌리기]가 기사의 중간 시험값으로 가지 않게 한다.
routerAdd("POST", "/api/menuboard/devices/{id}/config/confirm", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  // 화면에서 본 마지막 변경과 지금 기록이 다르면(오래된 화면, 그사이 다른 변경) 확정하지 않는다
  const log = JSON.parse(device.getString("config_log") || "null") || {}
  const seenAt = (e.requestInfo().body || {}).at
  if (seenAt !== undefined && seenAt !== null && Number(seenAt) !== log.at) {
    throw new ApiError(409, "그사이 TV 설정이 다시 바뀌었습니다. 화면을 새로 보고 다시 눌러 주세요.")
  }
  lib.logConfirm(e, device)
  e.app.save(device)
  return e.json(200, { ok: true })
}, $apis.requireAuth("users", "_superusers"))

// 메뉴판 앱 다시 켜기
routerAdd("POST", "/api/menuboard/devices/{id}/restart", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  // 끊긴 TV에 보내면 요청이 쌓였다가 다음 날 켜지자마자 한 번 더 꺼졌다 켜진다(B-60). 연결된 TV에만 보낸다
  if (lib.now() - device.getInt("last_seen") > lib.ONLINE_SECONDS) {
    throw new ApiError(409, "TV가 꺼져 있거나 연결이 끊겨 다시 켜기를 보내지 않았습니다. TV 전원·랜선을 확인해 주세요.")
  }
  // 다시 켜기를 연달아 누르면 TV가 계속 꺼졌다 켜진다. 같은 TV는 1분에 한 번만(B-58)
  const key = "menuboard_restart_" + device.id
  const last = e.app.store().get(key) || 0
  if (Date.now() - last < 60000) throw new TooManyRequestsError("방금 다시 켜기를 보냈습니다. TV가 다시 켜질 때까지 1분쯤 기다린 뒤 눌러 주세요.")
  e.app.store().set(key, Date.now())
  device.set("restart_rev", device.getInt("restart_rev") + 1)
  lib.logRestart(e, device)
  e.app.save(device)
  return e.json(200, { restartRev: device.getInt("restart_rev") })
}, $apis.requireAuth("users", "_superusers"))

// 지금 TV 화면 캡처 요청. 15초 안팎 뒤 devices.shot 에 사진이 올라온다(shot_at 이 바뀜).
routerAdd("POST", "/api/menuboard/devices/{id}/shot", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  device.set("shot_rev", device.getInt("shot_rev") + 1)
  e.app.save(device)
  return e.json(200, { shotRev: device.getInt("shot_rev"), shotAt: device.getInt("shot_at") })
}, $apis.requireAuth("users", "_superusers"))

// A/S 연결(네트워크 ADB) 열기·닫기. 본문: { "minutes": 30 } (0이면 바로 잠금). 시간이 지나면 TV가 스스로 잠근다.
// 열기는 A/S 관리자(superuser)만, 잠그기는 매장 계정도 된다(점검표 R-1: 사장님 비밀번호는 직원과 공유되기 쉽고
// 매장 와이파이로 암호화 없이 오가므로, 그것만으로 TV를 같은 망의 누구나 쓸 수 있게 열지 못하게).
routerAdd("POST", "/api/menuboard/devices/{id}/adb", (e) => {
  const lib = require(`${__hooks}/devices_lib.js`)
  const device = lib.ownDevice(e.app, e)
  const minutes = (e.requestInfo().body || {}).minutes
  if (typeof minutes !== "number" || minutes % 1 !== 0 || minutes < 0 || minutes > lib.MAX_ADB_MINUTES) {
    throw new BadRequestError("A/S 연결은 0~" + lib.MAX_ADB_MINUTES + "분까지 열 수 있습니다.")
  }
  if (minutes > 0 && !e.hasSuperuserAuth()) {
    throw new ForbiddenError("A/S 연결은 A/S 관리자 계정으로만 열 수 있습니다.")
  }
  device.set("adb_until", minutes ? lib.now() + minutes * 60 : 0)
  e.app.save(device)
  return e.json(200, { adbSeconds: lib.orders(device).adbSeconds })
}, $apis.requireAuth("users", "_superusers"))
