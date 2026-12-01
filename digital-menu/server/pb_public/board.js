// 메뉴판 화면을 서버에 잇는다. 주소의 화면 번호를 읽고, 서버에서 변경 알림이 오면 바로(0.3초 모아서),
// 알림이 없어도 주기적으로 다시 받아 renderBoard(board, screenNo)를 부른다. renderBoard는 index.html(UI 담당)이 정의한다.
// 주소: /?screen=화면번호   (선택: &zoom=글자배율%, 기본 100 / &refresh=초, 기본 300 / &store=매장번호, 서버에 매장이 여럿일 때만)
(function () {
  function param(name) { // URLSearchParams는 크롬 49+ 라서 안드로이드 5 WebView에 없다
    var m = new RegExp('[?&]' + name + '=([^&#]*)').exec(location.search)
    return m ? decodeURIComponent(m[1].replace(/\+/g, ' ')) : null
  }
  var storeId = param('store') // 없으면 api.getBoard가 서버의 하나뿐인 매장을 찾는다
  var screenNo = Number(param('screen')) || 1
  var zoom = Number(param('zoom'))
  var refreshMs = (Number(param('refresh')) || 300) * 1000 // 실시간 알림을 놓쳤을 때의 안전망
  var RETRY_MS = 15000 // 아직 한 번도 못 받았으면 5분을 기다리지 않고 다시 시도한다
  var CHANGE_DELAY_MS = 300 // 저장 한 번에 알림이 여러 개 오므로 잠깐 모았다가 한 번만 받는다
  var shown = null // 지금 화면에 떠 있는 데이터 (JSON 문자열)
  var status = null // 메뉴를 한 번도 못 받았을 때만 띄우는 안내 글
  var timer = null // 다음 다시 받기 예약
  var latest = 0 // 가장 최근에 보낸 요청 번호. 늦게 도착한 옛 응답은 버린다
  var lastBoard = null // 마지막으로 받은 메뉴판 데이터
  var failingSince = 0 // 서버에 연결이 안 되기 시작한 시각(0 = 잘 붙어 있음)
  var STALE_CALLS_MS = 60000 // 서버와 이만큼 끊기면 떠 있는 호출 번호를 숨긴다(점검표 B-4: 지난 번호를 보고 손님이 받으러 옴)

  // 화면 크기(35~66인치)마다 설치자가 조절하는 글자 배율. index.html이 글자 크기에 var(--zoom, 1)을 곱한다
  if (zoom > 0) {
    if (window.cssVars) cssVars.set('--zoom', zoom / 100) // legacy.js: CSS 변수가 없는 옛 브라우저면 값을 바꿔 넣는다
    else document.documentElement.style.setProperty('--zoom', zoom / 100)
  }

  function say(text) {
    if (!status) {
      status = document.createElement('div')
      status.style.cssText = 'position:fixed;left:0;right:0;bottom:0;padding:1em;text-align:center;font-size:2vw;color:#fff;background:#000'
      document.body.appendChild(status)
    }
    status.textContent = text
  }

  // 화면의 img가 모두 뜨거나 실패한 뒤 done()을 부른다. 사진이 없으면 바로, 오래 걸려도 10초 뒤에는 부른다.
  // ponytail: CSS 배경 이미지(background-image)는 기다리지 않는다. 배경이 늦게 떠 저장 화면에서 빠지면
  // index.html이 배경도 img로 그리게 하거나 여기서 new Image()로 배경 주소를 미리 받아 기다릴 것.
  function afterImages(done) {
    var waiting = [].filter.call(document.images, function (img) { return !img.complete })
    var left = waiting.length
    if (!left) return done()
    var limit = setTimeout(finish, 10000)
    function finish() { clearTimeout(limit); left = -1; done() }
    function one() { if (--left === 0) finish() }
    waiting.forEach(function (img) { img.addEventListener('load', one); img.addEventListener('error', one) })
  }

  function schedule(ms) {
    clearTimeout(timer)
    timer = setTimeout(refresh, ms)
  }

  function refresh() {
    clearTimeout(timer)
    timer = null
    var mine = ++latest
    api.getBoard(storeId).then(function (board) {
      if (mine !== latest) return
      failingSince = 0
      lastBoard = board
      var json = JSON.stringify(board)
      if (json === shown) return // 바뀐 것이 없으면 다시 그리지 않는다 (깜빡임 방지)
      renderBoard(board, screenNo)
      shown = json
      if (status) { status.remove(); status = null }
      if (window.MenuBoardHost) afterImages(function () { window.MenuBoardHost.rendered() }) // 보드 앱이 이때 마지막 화면을 저장한다
    }).catch(function (err) {
      // 서버가 꺼졌거나 연결이 끊기면 떠 있는 마지막 메뉴를 그대로 둔다.
      if (window.console) console.error(err)
      if (!shown) {
        say(err.status === 404 ? (storeId ? '매장 번호가 올바르지 않습니다: ' + storeId : err.message) : '서버에 연결하는 중입니다…')
        return
      }
      if (!failingSince) failingSince = Date.now()
      // 메뉴는 그대로 두되, 오래 끊기면 호출 번호는 지운다. 다시 붙으면 데이터가 달라 새로 그린다.
      if (Date.now() - failingSince >= STALE_CALLS_MS && lastBoard && lastBoard.calls && lastBoard.calls.length) {
        var noCalls = JSON.parse(JSON.stringify(lastBoard))
        noCalls.calls = []
        noCalls.staleCalls = true // 끊겨서 지운 것. 다시 붙을 때 옛 번호를 새 번호처럼 깜빡이지 않게(index.html)
        renderBoard(noCalls, screenNo)
        lastBoard = noCalls
        shown = JSON.stringify(noCalls)
      }
    }).then(function () {
      // 그사이 변경 알림으로 예약된 것이 있으면 그것을 둔다. 끊긴 동안에는 자주 다시 시도한다.
      if (!timer) schedule(shown && !failingSince ? refreshMs : RETRY_MS)
    })
  }

  // B-53: 보드 앱이 방향만 바꾸면 WebView 크기만 바뀐다. 세로/가로가 뒤집히면 받은 데이터로 다시 그린다.
  var wasPortrait = window.innerHeight > window.innerWidth
  var flipTimer = null
  if (window.addEventListener) window.addEventListener('resize', function () {
    clearTimeout(flipTimer)
    flipTimer = setTimeout(function () {
      var now = window.innerHeight > window.innerWidth
      if (now === wasPortrait) return
      wasPortrait = now
      if (!lastBoard || !shown) return
      renderBoard(lastBoard, screenNo)
      if (window.MenuBoardHost) afterImages(function () { window.MenuBoardHost.rendered() })
    }, 300)
  })

  // 서버(POS기) 시계와 TV 시계 차이(B-55). 첫 화면 깜빡임을 "부른 지 30초"로 재는데, 부른 시각은 서버 시계라서
  // 정전 복구 직후처럼 TV 시계가 틀린 때도 맞게 잰다. index.html이 window.serverClockGapMs를 더해 쓴다.
  var clockAt = 0
  function measureClock() {
    if (!api.health) return Promise.resolve()
    clockAt = Date.now()
    // TV 시계는 정전 복구 뒤 인터넷 시간을 받으며 뛸 수 있어 performance.now()(켜진 뒤 흐른 시간)에 묶어 둔다(B-57)
    var perf = window.performance && performance.now ? function () { return performance.now() } : null
    var asked = perf ? perf() : Date.now()
    return api.health().then(function (h) {
      if (typeof h.now !== 'number') return
      var mid = (asked + (perf ? perf() : Date.now())) / 2
      var base = h.now - mid
      window.serverNowMs = perf ? function () { return perf() + base } : function () { return Date.now() + base }
    }, function () {})
  }
  var realRefresh = refresh
  refresh = function () {
    if (clockAt && Date.now() - clockAt > 30 * 60 * 1000) measureClock() // 30분마다 다시 잰다(기다리지 않음)
    realRefresh()
  }

  api.onBoardChange(function () { schedule(CHANGE_DELAY_MS) })
  // 처음에는 시계 차이를 재고(최대 3초) 그린다
  var first = false
  function go() { if (!first) { first = true; refresh() } }
  measureClock().then(go)
  if (api.health) setTimeout(go, 3000)
})()
