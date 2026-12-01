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
  if ($os.getenv("MENUBOARD_ADMIN_REMOTE") !== "1" && !lib.isLocal(e)) {
    throw new ForbiddenError("A/S 관리자 로그인은 POS기에서 http://127.0.0.1:8090 으로 열어야 합니다(폰·다른 PC에서는 비밀번호를 보내지 않습니다).")
  }
  return e.next()
}, -900, "menuboard_superuser_guard"))
