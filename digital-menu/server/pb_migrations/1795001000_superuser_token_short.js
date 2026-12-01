/// <reference path="../pb_data/types.d.ts" />
// A/S 관리자(_superusers) 로그인은 1시간만 유효하게 한다(점검표 B-62). TV 관리 화면에서 기사가 A/S 관리자로 로그인할 수 있게 되면서,
// 기사 폰에 남은 로그인으로 나중에 매장 서버 전체를 만지지 못하게 짧게 둔다. 화면도 1시간이 지나면 스스로 로그아웃한다.
migrate((app) => {
  const su = app.findCollectionByNameOrId("_superusers")
  su.authToken.duration = 60 * 60
  app.save(su)
}, (app) => {
  const su = app.findCollectionByNameOrId("_superusers")
  su.authToken.duration = 24 * 60 * 60
  app.save(su)
})
