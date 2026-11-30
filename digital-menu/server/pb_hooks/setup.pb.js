/// <reference path="../pb_data/types.d.ts" />
// 개인 매장 첫 설치: 계정이 하나도 없을 때만 매장과 첫 계정을 만든다. api.js의 signUp이 부른다.
// "아직 아무도 없을 때만"은 접근 규칙으로 표현할 수 없어서 이 경로만 서버 코드로 둔다.
// POS기 앞(127.0.0.1)에서 연 화면만 받는다(R-14).
// ponytail: 인터넷에 여는 서버(프랜차이즈)는 열기 전에 본사 계정을 먼저 만들어 이 경로를 닫아 둘 것.
routerAdd("POST", "/api/menuboard/setup", (e) => {
  // 첫 설치는 POS기 앞(127.0.0.1)에서만(R-14). 계정을 만들기 전의 새 서버를 같은 와이파이의 손님이 먼저 차지하지 못하게.
  require(`${__hooks}/safety_lib.js`).requireLocal(e, "첫 설치는 POS기에서 주소창에 http://127.0.0.1:8090/admin.html 을 넣어 열어야 합니다.")
  const body = e.requestInfo().body
  if ($app.countRecords("users") > 0) {
    throw new ForbiddenError("이미 설치가 끝났습니다.")
  }
  $app.runInTransaction((txApp) => {
    // 동시에 두 요청이 들어와도 한 계정만 만들어지게 트랜잭션 안에서 다시 센다
    if (txApp.countRecords("users") > 0) {
      throw new ForbiddenError("이미 설치가 끝났습니다.")
    }
    const store = new Record(txApp.findCollectionByNameOrId("stores"))
    store.set("kind", "independent")
    store.set("name", body.storeName)
    txApp.save(store)

    const user = new Record(txApp.findCollectionByNameOrId("users"))
    user.set("email", body.email)
    user.set("password", body.password)
    user.set("store", store.id)
    txApp.save(user)
  })
  return e.json(200, { ok: true })
})

// 화면 파일(pb_public)은 매번 바뀌었는지 서버에 묻게 한다. 안 그러면 화면 파일을 바꿔도 보드 WebView가 한동안 옛 화면을 띄운다.
routerUse((e) => {
  if (!e.request.url.path.startsWith("/api/")) e.response.header().set("Cache-Control", "no-cache")
  return e.next()
})

// 보드 주소에는 매장 번호가 없다. 이 서버에 가맹점이 아닌 매장이 하나뿐이면 그 매장 번호를 알려 준다.
// ponytail: 한 서버에 매장이 여럿이면(프랜차이즈 서버) 보드 주소에 ?store=매장번호 를 붙여야 한다.
routerAdd("GET", "/api/menuboard/store", (e) => {
  const stores = e.app.findRecordsByFilter("stores", "kind != 'franchise'", "", 2, 0)
  if (stores.length !== 1) {
    throw new NotFoundError(stores.length
      ? "이 서버에 매장이 여러 개입니다. 보드 주소에 ?store=매장번호 를 붙여 주세요."
      : "아직 매장이 없습니다. 수정 화면에서 첫 설치를 해 주세요.")
  }
  return e.json(200, { id: stores[0].id })
})

// 로그인·비밀번호 다시 정하기 화면 맨 위에 "이 서버: ○○점"을 띄운다(M-41). 매장이 여러 곳인 매장 POS기에서 다른 매장 서버에
// 들어간 줄 모르고 고치는 일을 막는다. 로그인 없이 된다(매장 이름은 TV 화면에도 나오는 공개 정보).
// { storeName: "우리카페" | null(아직 설치 전), stores: 가맹점이 아닌 매장 수 }
routerAdd("GET", "/api/menuboard/server-info", (e) => {
  const stores = e.app.findRecordsByFilter("stores", "kind != 'franchise'", "", 2, 0)
  // devices: 이 서버에 등록된 TV 수. TV는 0대인 서버(백업 없이 새로 깐 POS기)만 "새 POS기"로 제안한다(B-48, B-51).
  // settledDevices: 등록한 지 1시간 넘은 TV 수. 새 서버로 한 대가 먼저 옮겨 가도 나머지 TV에 제안이 계속 뜨게(B-48)
  // items: 메뉴 수. 0이면 TV가 "새 POS기에 메뉴가 아직 없습니다"를 함께 알린다(M-45)
  const hourAgo = new Date(Date.now() - 3600 * 1000).toISOString().replace("T", " ")
  return e.json(200, { storeName: stores.length === 1 ? stores[0].getString("name") : null, stores: stores.length,
    devices: e.app.countRecords("devices"),
    settledDevices: e.app.countRecords("devices", $dbx.exp("created < {:t}", { t: hourAgo })),
    items: e.app.countRecords("items") })
})
