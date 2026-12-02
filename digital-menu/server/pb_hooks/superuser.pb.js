/// <reference path="../pb_data/types.d.ts" />
// A/S 관리자(_superusers) 로그인 지키기(점검표 B-64, B-65).
// A/S 관리자는 이 서버 전체 권한이다. TV 관리 화면에서도 로그인할 수 있게 되면서(B-62) 다음을 막는다.
// ① 로그인은 POS기 자신(127.0.0.1)에서만. 기사 폰에서 매장 와이파이로 비밀번호를 보내지 않게. /_/ 관리 화면도 POS기에서만 열린다.
// ② 로그인 연장(auth-refresh) 거절. 로그인은 1시간(1795001000)이 지나면 반드시 끝나고, 토큰을 꺼낸 사람이 계속 늘리지 못한다.
// ③ 대리 로그인(impersonate) 거절. A/S 관리자 토큰으로 사장님 계정의 긴 토큰을 만들지 못하게.
// 원격 관리가 꼭 필요한 서버(본사 등)는 환경 변수 MENUBOARD_ADMIN_REMOTE=1 로 ①만 끈다.
routerUse(new Middleware((e) => {
  const path = e.request.url.path
  if (e.request.method !== "POST" || path.indexOf("/api/collections/") !== 0) return e.next()
  if (/^\/api\/collections\/[^/]+\/impersonate\//.test(path)) {
    throw new ForbiddenError("대리 로그인은 쓰지 않습니다.")
  }
  const m = path.match(/^\/api\/collections\/([^/]+)\/(auth-with-password|auth-with-otp|auth-with-oauth2|request-otp|auth-refresh)$/)
  if (!m) return e.next()
  let name = m[1]
  try { name = e.app.findCollectionByNameOrId(m[1]).name } catch (err) { return e.next() }
  if (name !== "_superusers") return e.next()
  if (m[2] === "auth-refresh") {
    throw new ForbiddenError("A/S 관리자 로그인은 연장하지 않습니다. 1시간이 지나면 다시 로그인해 주세요.")
  }
  const lib = require(`${__hooks}/safety_lib.js`)
  // 보낸 주소만이 아니라 주소 이름(Host·Origin)까지 이 컴퓨터인지 본다(R-16: 포트 중계·원격 지원 프로그램으로 들어온 요청 걸러 내기)
  if ($os.getenv("MENUBOARD_ADMIN_REMOTE") !== "1") {
    lib.requireLocal(e, "A/S 관리자 로그인은 POS기에서 http://127.0.0.1:8090 으로 열어야 합니다(폰·다른 PC에서는 비밀번호를 보내지 않습니다).")
  }
  return e.next()
}, -900, "menuboard_superuser_guard"))

// ④ A/S 관리자 계정 만들기·바꾸기·지우기는 설치 프로그램(install-server.bat)만 한다(B-67).
// 1시간 로그인 안에 계정을 하나 더 만들어 두거나 비밀번호를 바꿔 --reset 뒤에도 남지 못하게. 사장님 계정의 비밀번호·이메일도 A/S 관리자가 바꾸지 못한다(reset.html로만).
// 컬렉션(접근 규칙)·서버 설정도 API로 바꾸지 못한다(업데이트의 마이그레이션으로만). 백업 되돌리기(/_/ Backups)는 그대로 된다.
// 훅 함수는 따로 돌아 바깥 함수를 못 쓰므로 하나씩 적는다.
onRecordCreateRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("A/S 관리자 계정은 POS기에서 install-server.bat(--reset)으로만 만들고 바꿉니다.") }, "_superusers")
onRecordUpdateRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("A/S 관리자 계정은 POS기에서 install-server.bat(--reset)으로만 만들고 바꿉니다.") }, "_superusers")
onRecordDeleteRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("A/S 관리자 계정은 POS기에서 install-server.bat(--reset)으로만 만들고 바꿉니다.") }, "_superusers")
onCollectionCreateRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("컬렉션은 업데이트(마이그레이션)로만 바꿉니다.") })
onCollectionUpdateRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("컬렉션은 업데이트(마이그레이션)로만 바꿉니다.") })
onCollectionDeleteRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("컬렉션은 업데이트(마이그레이션)로만 바꿉니다.") })
onCollectionsImportRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("컬렉션은 업데이트(마이그레이션)로만 바꿉니다.") })
onSettingsUpdateRequest((e) => { if ($os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") === "1") return e.next(); throw new ForbiddenError("서버 설정은 업데이트(마이그레이션)로만 바꿉니다.") })
onRecordUpdateRequest((e) => {
  if (e.hasSuperuserAuth() && $os.getenv("MENUBOARD_ALLOW_ADMIN_EDIT") !== "1") {
    const body = e.requestInfo().body || {}
    if (body.password !== undefined || body.email !== undefined || body.tokenKey !== undefined || body.passwordConfirm !== undefined) {
      throw new ForbiddenError("사장님 계정의 비밀번호·이메일은 A/S 관리자가 바꿀 수 없습니다. POS기 reset.html로 사장님이 바꿉니다.")
    }
  }
  return e.next()
}, "users")

// ⑤ --reset 뒤 처음 켜질 때: install-server.ps1이 남긴 표시 파일에 적힌 계정(as@) 말고 다른 A/S 관리자 계정을 지운다(B-67).
onBootstrap((e) => {
  e.next()
  const mark = e.app.dataDir() + "/menuboard_reset_admins.txt"
  let keep = ""
  try { keep = toString($os.readFile(mark)).trim() } catch (err) { return }
  try {
    if (keep) {
      const all = e.app.findAllRecords("_superusers")
      let removed = 0
      all.forEach((r) => { if (r.getString("email") !== keep) { e.app.delete(r); removed++ } })
      if (removed) e.app.logger().warn("--reset: 다른 A/S 관리자 계정을 지움(B-67)", "removed", removed)
    }
  } catch (err) {
    e.app.logger().error("--reset: A/S 관리자 계정 정리 실패", "error", String(err))
  }
  try { $os.remove(mark) } catch (err) {}
})

// TV 관리 화면이 보여 주는 A/S 관리자 계정 수(B-67). 하나보다 많으면 누군가 더 만든 것이다.
routerAdd("GET", "/api/menuboard/admins", (e) => {
  return e.json(200, { count: e.app.countRecords("_superusers") })
}, $apis.requireAuth("users", "_superusers"))
