/// <reference path="../pb_data/types.d.ts" />
// 매장 계정 로그인 유지 기간을 7일(PocketBase 기본)에서 30일로 늘린다(점검표 B-12).
// 수정 화면은 쓰는 동안 1시간마다 로그인을 연장하므로(api.js), 휴가로 2~3주 닫은 매장도 다시 로그인하지 않아도 된다.
// 비밀번호를 바꾸면(POS기 앞 reset.html 포함) 예전 로그인은 기간과 상관없이 모두 끊긴다.
migrate((app) => {
  const users = app.findCollectionByNameOrId("users")
  users.authToken.duration = 30 * 24 * 60 * 60
  app.save(users)
}, (app) => {
  const users = app.findCollectionByNameOrId("users")
  users.authToken.duration = 7 * 24 * 60 * 60
  app.save(users)
})
