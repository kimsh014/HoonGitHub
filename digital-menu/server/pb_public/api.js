// 화면이 서버를 부르는 유일한 곳. 계약(설계도 문서의 "역할 분담과 계약")에 적힌 함수만 내보낸다.
// 사용: <script src="api.js"></script> 뒤에 api.getBoard(storeId).then(function (board) { ... })
// 안드로이드 7의 오래된 브라우저에서도 돌도록 async/await, 전개 연산자, 화살표 함수, 모듈을 쓰지 않는다.
(function () {
  var BASE = window.MENU_API_BASE || '' // 화면을 서버와 다른 주소에서 띄워 시험할 때만 지정한다
  var AUTH_KEY = 'menuboard_auth'

  function loadAuth() {
    try { return JSON.parse(localStorage.getItem(AUTH_KEY)) } catch (e) { return null }
  }

  // ── 오류 문장 (M-24) ──
  // 서버·브라우저의 영어 문장 대신 사장님이 다음에 할 일을 한국어로 알려 준다.
  // 서버 훅이 이미 한국어로 보낸 문장(예: "이 구역에 메뉴 3개가 있습니다…")은 그대로 쓴다. 원래 문장은 err.serverMessage.
  var FIELD_NAMES = {
    name: '이름', prices: '가격', photo: '사진', section: '구역', sections: '구역', sort_order: '순서',
    number: '번호', no: '화면 번호', type: '화면 종류', background: '배경 사진', promo_image: '홍보 사진',
    promo_lines: '홍보 문구', brand_color: '브랜드 색', email: '이메일', password: '비밀번호',
    passwordConfirm: '비밀번호 확인', store: '매장', badge: '표시', pos_code: 'POS 코드', item: '메뉴',
  }
  function hasHangul(text) { return /[가-힣]/.test(String(text || '')) }
  function fieldProblem(f) {
    var code = String((f && f.code) || '')
    if (hasHangul(f && f.message)) return f.message
    if (/required|blank/.test(code)) return '비어 있으면 안 됩니다'
    if (/unique/.test(code)) return '이미 같은 값이 있습니다'
    if (/size|too_large/.test(code)) return '파일이 너무 큽니다'
    if (/mime|type/.test(code)) return '이 형식의 파일은 올릴 수 없습니다'
    if (/too_long|max/.test(code)) return '너무 길거나 큽니다'
    if (/too_short|min/.test(code)) return '너무 짧거나 작습니다'
    return '값이 올바르지 않습니다'
  }
  function koreanError(status, data) {
    data = data || {}
    var fields = data.data && typeof data.data === 'object' ? Object.keys(data.data) : []
    if (status === 400 && fields.length) {
      return fields.map(function (k) { return (FIELD_NAMES[k] || k) + ': ' + fieldProblem(data.data[k]) }).join(', ')
    }
    if (hasHangul(data.message)) return data.message
    if (status === 401) return '로그인이 끝났습니다(다른 기기에서 "다른 기기 모두 로그아웃"을 눌렀거나 비밀번호가 바뀌었거나 오래 안 썼습니다). 다시 로그인해 주세요.'
    if (status === 403) return '이 작업을 할 권한이 없습니다. 이 매장 계정으로 로그인했는지 확인해 주세요.'
    if (status === 404) return '찾는 항목이 없습니다. 다른 기기에서 지웠을 수 있으니 화면을 새로 고쳐 주세요.'
    if (status === 413) return '파일이 너무 큽니다. 더 작은 사진을 골라 주세요.'
    if (status === 429) return '요청이 너무 많습니다. 1분 뒤에 다시 해 주세요.'
    if (status >= 500) return '서버에서 오류가 났습니다. 잠시 뒤 다시 해 주세요. 계속되면 A/S에 연락해 주세요.'
    if (status === 400) return '입력한 값이 올바르지 않습니다. 다시 확인해 주세요.'
    return '요청이 실패했습니다(' + status + '). 다시 해 주세요.'
  }
  // 서버에 닿지 못함(서버 꺼짐·와이파이 끊김). err.network가 true이고 status는 0.
  // 저장 중이었다면 서버가 받았는지 알 수 없다: 화면이 다시 읽어 확인한다(admin.html).
  var NETWORK_MESSAGE = '서버에 연결하지 못했습니다. POS기와 메뉴판 서버가 켜져 있는지, 같은 와이파이인지 확인해 주세요.'

  // ── 로그인 연장 (B-12) ──
  // 로그인 토큰은 서버에서 30일 동안 유효하다(1795000800 마이그레이션). 화면을 쓰는 동안 1시간마다 새 토큰으로 바꿔
  // 매일 쓰는 매장은 다시 로그인할 일이 없다. 연장이 401이면 로그인이 끝난 것, 연결 실패면 그대로 둔다(나중에 다시).
  var REFRESH_EVERY_MS = 60 * 60 * 1000
  var refreshing = null
  var refreshTimer = null
  function refreshLogin() {
    var auth = loadAuth()
    if (!auth || !auth.token) return Promise.resolve(null)
    if (refreshing) return refreshing
    refreshing = fetch(BASE + '/api/collections/users/auth-refresh', { method: 'POST', headers: { Authorization: auth.token } })
      .then(function (res) {
        if (res.status === 401 || res.status === 403 || res.status === 404) { localStorage.removeItem(AUTH_KEY); return null }
        if (!res.ok) return auth
        return res.json().then(function (data) {
          var now = loadAuth()
          if (!now || now.token !== auth.token) return now // 그사이 로그아웃하거나 다른 계정으로 로그인
          now.token = data.token
          now.refreshedAt = Date.now()
          localStorage.setItem(AUTH_KEY, JSON.stringify(now))
          return now
        })
      }, function () { return auth }) // 서버에 닿지 못함: 로그인은 그대로 둔다
      .then(function (r) { refreshing = null; return r }, function () { refreshing = null; return auth })
    return refreshing
  }
  // 수정 화면이 열려 있는 동안 1시간마다 연장한다(login·session을 부른 화면만. TV 화면은 부르지 않는다).
  function keepLoginFresh() {
    if (refreshTimer) return
    refreshTimer = setInterval(function () { if (loadAuth()) refreshLogin() }, REFRESH_EVERY_MS)
  }

  // body가 FormData면 파일과 함께 multipart로, 아니면 JSON으로 보낸다. guest면 로그인 정보를 싣지 않는다.
  // 실패하면 Error(한국어 문장)를 던진다. err.status는 HTTP 상태(서버에 닿지 못했으면 0, err.network = true).
  var REQUEST_MS = 20000, REQUEST_FORM_MS = 90000
  function request(method, path, body, guest) {
    var headers = {}
    var auth = guest ? null : loadAuth()
    var isForm = typeof FormData !== 'undefined' && body instanceof FormData
    if (auth) headers.Authorization = auth.token
    if (body && !isForm) headers['Content-Type'] = 'application/json'
    // 약한 와이파이에서 요청이 실패도 없이 멈추면 "저장 중…"이 끝나지 않으므로 시간 제한을 둔다(M-57).
    // 사진을 올리는 요청은 길게. 시간이 지나면 끊김(err.network)으로 다룬다(보낸 요청은 서버에 닿았을 수도 있다)
    var sent = fetch(BASE + path, { method: method, headers: headers, body: body ? (isForm ? body : JSON.stringify(body)) : undefined })
    var limit = new Promise(function (resolve, reject) {
      setTimeout(function () { reject(new Error('timeout')) }, isForm ? REQUEST_FORM_MS : REQUEST_MS)
    })
    return Promise.race([sent, limit])
      .then(function (res) {
        return res.text().then(function (text) {
          var data = {}
          try { data = text ? JSON.parse(text) : {} } catch (e) { data = { message: text.slice(0, 200) } }
          if (!res.ok) {
            var err = new Error(koreanError(res.status, data))
            err.status = res.status
            err.serverMessage = data.message || ''
            err.fields = data.data || {}
            throw err
          }
          if (auth && auth.token && Date.now() - (auth.refreshedAt || 0) > REFRESH_EVERY_MS) refreshLogin()
          return data
        })
      }, function (cause) {
        var err = new Error(NETWORK_MESSAGE)
        err.status = 0
        err.network = true
        err.serverMessage = String((cause && cause.message) || cause)
        throw err
      })
  }

  function records(collection) { return '/api/collections/' + collection + '/records' }

  function list(collection, filter, sort) {
    // ponytail: 한 번에 500줄까지만 읽는다. 한 매장의 메뉴가 500개를 넘으면 페이지를 나눠 읽게 고칠 것.
    return request('GET', records(collection) + '?perPage=500&skipTotal=1' +
      '&filter=' + encodeURIComponent(filter) + (sort ? '&sort=' + sort : ''))
      .then(function (res) { return res.items })
  }

  // 추가(id 없음) 또는 수정(id 있음). 수정할 때는 store를 보내지 않는다(접근 규칙이 막는다).
  function save(collection, id, storeId, fields) {
    if (!id) fields.store = storeId
    var form = new FormData()
    for (var k in fields) {
      var v = fields[k]
      if (v === undefined) continue // 넘기지 않은 칸은 그대로 둔다
      if (v === null) v = '' // 파일·선택 칸을 비운다
      else if (typeof v === 'object' && !(v instanceof Blob)) v = JSON.stringify(v) // prices, sections 같은 칸
      form.append(k, v)
    }
    return id ? request('PATCH', records(collection) + '/' + id, form) : request('POST', records(collection), form)
  }

  function remove(collection, id) {
    return request('DELETE', records(collection) + '/' + encodeURIComponent(id)).then(function () {})
  }

  // 새 파일이 있으면 그 파일, 주소(…Url)가 null이면 지우기, 둘 다 없으면 손대지 않기(undefined)
  function fileField(file, url) {
    return file || (url === null ? null : undefined)
  }

  function fileUrl(record, name) {
    return name ? BASE + '/api/files/' + record.collectionId + '/' + record.id + '/' + name : null
  }

  function getStore(id) {
    return request('GET', records('stores') + '/' + encodeURIComponent(id))
  }

  // ── 바로 반영 (실시간) ──
  var live = null // { es, clientId, callback, heard: 이미 귀 기울이는 주제 }
  var watchedStores = [] // getBoard가 마지막으로 읽은 매장(가맹점이면 본사도)

  // 매장(stores)은 목록 규칙이 로그인을 요구해서 로그인 없이는 "stores/*"를 구독할 수 없다.
  // 그래서 getBoard가 읽은 매장 번호마다 "stores/번호"(한 줄 규칙 = 누구나)를 구독한다.
  // ponytail: 메뉴 쪽은 서버의 모든 매장 변경을 받는다. 매장 하나인 POS 서버에선 문제없고,
  // 매장이 많은 서버로 가면 주제에 ?options={"query":{"filter":"store='…'"}} 를 붙여 거를 것.
  function subscribe() {
    if (!live || !live.clientId) return
    var topics = ['sections/*', 'items/*', 'screens/*', 'sold_out/*', 'calls/*'].concat(watchedStores.map(function (id) { return 'stores/' + id }))
    topics.forEach(function (t) {
      if (!live.heard[t]) { live.heard[t] = true; live.es.addEventListener(t, function () { live.callback() }) }
    })
    // 구독은 늘 로그인 없이 한다. 메뉴판 내용은 공개이고, 연결 도중 로그인이 바뀌면 서버가 403으로 막기 때문이다.
    request('POST', '/api/realtime', { clientId: live.clientId, subscriptions: topics }, true)
      .catch(function (err) { if (window.console) console.error(err) })
  }

  // stores·sections·items·screens·sold_out·calls 중 하나라도 바뀌면 callback()을 부른다. 로그인 없이 된다.
  // 끊겼다 다시 이어지면 다시 구독하고, 끊긴 사이의 변경을 놓쳤을 수 있으니 callback()도 한 번 부른다.
  function onBoardChange(callback) {
    var connectedOnce = false
    function connect() {
      var es = new EventSource(BASE + '/api/realtime')
      live = { es: es, clientId: null, callback: callback, heard: {} }
      es.addEventListener('PB_CONNECT', function (e) {
        live.clientId = JSON.parse(e.data).clientId
        subscribe()
        if (connectedOnce) callback()
        connectedOnce = true
      })
      // 브라우저는 끊기면 스스로 다시 잇는다. 서버가 이상한 응답을 주어 아주 닫힌 경우만 직접 다시 연다.
      es.onerror = function () {
        if (es.readyState === 2) setTimeout(connect, 5000)
      }
    }
    connect()
  }

  // 메뉴판 전체를 계약의 데이터 모양으로 돌려준다. 로그인 없이 부를 수 있다.
  // storeId가 비어 있으면 서버의 하나뿐인 매장을 쓴다(GET /api/menuboard/store).
  function getBoard(storeId) {
    var id = storeId ? Promise.resolve(storeId)
      : request('GET', '/api/menuboard/store').then(function (res) { return res.id })
    return id.then(getStore).then(function (store) {
      // 가맹점은 본사의 메뉴·화면 구성·브랜드를 받아 쓰고, 품절은 본사 것과 자기 것을 합친다
      return (store.parent ? getStore(store.parent) : Promise.resolve(store)).then(function (owner) {
        var ids = owner.id === store.id ? [store.id] : [store.id, owner.id]
        if (ids.join() !== watchedStores.join()) { watchedStores = ids; subscribe() }
        var ofOwner = "store='" + owner.id + "'"
        return Promise.all([
          list('sections', ofOwner, 'sort_order'),
          list('items', ofOwner, 'sort_order'),
          list('screens', ofOwner, 'no'),
          list('sold_out', ofOwner + "||store='" + store.id + "'"),
          list('calls', "store='" + store.id + "'", '-seq'), // 호출 번호는 가맹점도 자기 것. 순서는 서버 일련번호(B-13)
        ]).then(function (r) {
          var sold = {}
          r[3].forEach(function (s) { sold[s.item] = true })
          return {
            store: { name: store.name, brandColor: owner.brand_color, backgroundUrl: fileUrl(owner, owner.background) },
            sections: r[0].map(function (s) { return { id: s.id, name: s.name, order: s.sort_order } }),
            items: r[1].map(function (m) {
              return {
                id: m.id, sectionId: m.section, name: m.name, prices: m.prices || [],
                photoUrl: fileUrl(m, m.photo), order: m.sort_order, soldOut: !!sold[m.id], badge: m.badge || null,
                posCode: m.pos_code || null,
              }
            }),
            screens: r[2].map(function (s) {
              if (s.type === 'calls') return { no: s.no, type: s.type }
              return s.type === 'promo'
                ? { no: s.no, type: s.type, imageUrl: fileUrl(s, s.promo_image), lines: s.promo_lines || [], callBand: s.call_band }
                : { no: s.no, type: s.type, sectionIds: s.sections, callBand: s.call_band }
            }),
            calls: r[4].map(function (c) { return c.number }), // 최근에 부른 번호부터, 최대 30개
            // 맨 앞 번호를 부른 시각(ms). 같은 번호를 '다시 부르기'해도 값이 바뀌어 화면이 다시 깜빡인다. 없으면 null.
            lastCallAt: r[4].length ? Date.parse(String(r[4][0].created).replace(' ', 'T')) || null : null,
          }
        })
      })
    })
  }

  // ── 로그인 ──
  // 로그인하고 { kind: 'hq' | 'franchise' | 'independent', storeId } 를 돌려준다.
  // 로그인 정보는 이 기기에 저장되어 다음 저장 함수들이 쓴다.
  function login(email, password) {
    localStorage.removeItem(AUTH_KEY)
    return request('POST', '/api/collections/users/auth-with-password', { identity: email, password: password })
      .then(function (res) {
        if (!res.record.store) throw new Error('매장이 연결되지 않은 계정입니다.')
        var token = res.token
        localStorage.setItem(AUTH_KEY, JSON.stringify({ token: token, refreshedAt: Date.now() })) // 매장 종류를 읽는 동안만
        return getStore(res.record.store).then(function (store) {
          var me = { kind: store.kind, storeId: store.id }
          localStorage.setItem(AUTH_KEY, JSON.stringify({ token: token, kind: me.kind, storeId: me.storeId, refreshedAt: Date.now() }))
          keepLoginFresh()
          return me
        })
      })
  }

  // 개인 매장의 첫 계정과 매장을 만들고 바로 로그인한다. 계정이 하나라도 있으면 403.
  function signUp(email, password, storeName) {
    return request('POST', '/api/menuboard/setup', { email: email, password: password, storeName: storeName })
      .then(function () { return login(email, password) })
  }

  // 이 기기에 저장된 로그인 { kind, storeId } 또는 null.
  // 열 때 서버에 로그인 연장을 청해 본다(B-12). 로그인이 끝났으면(401) 지우고 null → 화면이 "다시 로그인해 주세요".
  // 서버에 닿지 못하면 저장된 로그인을 그대로 돌려준다(서버가 돌아오면 저장할 때 다시 확인된다).
  function session() {
    var auth = loadAuth()
    if (!auth || !auth.storeId) return Promise.resolve(null)
    return refreshLogin().then(function (now) {
      if (!now || !now.storeId) return null
      keepLoginFresh()
      return { kind: now.kind, storeId: now.storeId }
    })
  }

  // 서버 상태(B-11·B-13). { ok: true, behindSeconds } — behindSeconds가 0이 아니면 POS기 시계가 그만큼 과거로 가 있다.
  // 서버에 닿지 못하면 err.network로 실패한다. 로그인 없이 된다.
  function health() {
    return request('GET', '/api/menuboard/health', null, true)
  }

  // 이 서버의 매장 이름(M-41). { storeName: '우리카페' | null(설치 전·매장 여럿), stores: 매장 수 }. 로그인 없이 된다.
  function serverInfo() {
    return request('GET', '/api/menuboard/server-info', null, true)
  }

  // 로그인한 계정에 남은 알림(R-13). { passwordResetAt: ms } — POS기(reset.html)에서 비밀번호가 바뀐 시각. 없으면 {}.
  function notices() {
    return request('GET', '/api/menuboard/notices')
  }

  // 이 계정으로 로그인한 기기(M-11). [{ device: '안드로이드 · 크롬', ip, lastUsed: ms, current: 지금 이 기기 }], 최근 순.
  function sessions() {
    return request('GET', '/api/menuboard/sessions')
  }

  // 다른 기기 모두 로그아웃(M-11). 지금 기기는 새 로그인으로 바꿔 계속 쓴다.
  function logoutOthers() {
    return request('POST', '/api/menuboard/sessions/logout-others').then(function (r) {
      var auth = loadAuth()
      if (auth && r && r.token) { auth.token = r.token; auth.refreshedAt = Date.now(); localStorage.setItem(AUTH_KEY, JSON.stringify(auth)) }
    })
  }

  // 알림을 봤다고 서버에 알린다(지운다).
  function noticesSeen() {
    return request('POST', '/api/menuboard/notices/seen').then(function () {})
  }

  // "POS기 시계가 맞습니다": 시계 경고를 지운다(시계가 미래로 잘못 가 있다가 바로잡힌 경우). 로그인 필요.
  function confirmClock() {
    return request('POST', '/api/menuboard/clock-ok').then(function () {})
  }

  function logout() {
    localStorage.removeItem(AUTH_KEY)
    return Promise.resolve()
  }

  // ── 저장 (인자는 getBoard가 돌려주는 모양 그대로) ──
  // 저장한 줄의 id를 돌려준다.
  function saveItem(storeId, item) {
    return save('items', item.id, storeId, {
      section: item.sectionId, name: item.name, prices: item.prices, sort_order: item.order,
      badge: item.badge === undefined ? undefined : item.badge || null,
      photo: fileField(item.photoFile, item.photoUrl),
      pos_code: item.posCode === undefined ? undefined : item.posCode || '', // POS 상품 코드. 넘기지 않으면 그대로 둔다
    }).then(function (r) { return r.id })
  }

  function deleteItem(storeId, itemId) { return remove('items', itemId) }

  function saveSection(storeId, section) {
    return save('sections', section.id, storeId, { name: section.name, sort_order: section.order })
      .then(function (r) { return r.id })
  }

  // 구역에 메뉴가 있으면 서버가 400으로 거절한다(메뉴까지 같이 지워지는 사고 막기)
  function deleteSection(storeId, sectionId) { return remove('sections', sectionId) }

  function setSoldOut(storeId, itemId, soldOut) {
    return list('sold_out', "store='" + storeId + "'&&item='" + itemId + "'").then(function (rows) {
      if (soldOut && !rows.length) return save('sold_out', null, storeId, { item: itemId }).then(function () {})
      if (!soldOut && rows.length) return remove('sold_out', rows[0].id)
    })
  }

  // 화면 구성 전체를 바꾼다. 화면 번호(no)로 맞춰 있던 것은 고치고, 없던 것은 더하고, 빠진 것은 지운다.
  function saveScreens(storeId, screens) {
    return list('screens', "store='" + storeId + "'").then(function (old) {
      var byNo = {}
      old.forEach(function (s) { byNo[s.no] = s })
      var keep = {}
      screens.forEach(function (s) { keep[s.no] = true })
      return Promise.all(old.filter(function (s) { return !keep[s.no] }).map(function (s) { return remove('screens', s.id) }))
        .then(function () {
          return Promise.all(screens.map(function (s) {
            var promo = s.type === 'promo'
            return save('screens', byNo[s.no] && byNo[s.no].id, storeId, {
              no: s.no, type: s.type, call_band: s.type !== 'calls' && !!s.callBand,
              sections: promo ? [] : s.sectionIds || [],
              promo_lines: promo ? (s.lines || []).slice(0, 2) : [],
              promo_image: promo ? fileField(s.imageFile, s.imageUrl) : null,
            })
          }))
        })
        .then(function () {})
    })
  }

  // 가게 이름, 브랜드 색, 배경 이미지(store.backgroundFile, 지우려면 backgroundUrl: null)
  function saveStore(storeId, store) {
    return save('stores', storeId, storeId, {
      name: store.name, brand_color: store.brandColor,
      background: fileField(store.backgroundFile, store.backgroundUrl),
    }).then(function () {})
  }

  // ── 번호 호출 (가맹점 계정도 자기 매장 번호를 부른다) ──
  // 번호(1~9999)를 부른다. 이미 부른 번호면 맨 앞(최근)으로 옮긴다.
  function callNumber(storeId, number) {
    return clearCalls(storeId, number).then(function () {
      return save('calls', null, storeId, { number: number })
    }).then(function () {})
  }

  // 부른 번호 하나를 지운다. number를 빼면 이 매장의 번호를 모두 지운다.
  function clearCalls(storeId, number) {
    var filter = "store='" + storeId + "'" + (number == null ? '' : '&&number=' + Number(number))
    return list('calls', filter).then(function (rows) {
      return Promise.all(rows.map(function (c) { return remove('calls', c.id) }))
    }).then(function () {})
  }

  // ── POS·키오스크 연동 ──
  // 이 매장의 연동 키를 새로 만들어 돌려준다(문자열). 예전 키는 바로 못 쓰게 된다. 키는 이때 한 번만 볼 수 있다.
  function issuePosKey(storeId) {
    return request('POST', '/api/menuboard/pos/key').then(function (res) { return res.key })
  }

  // ── TV 목록 ──
  // 이 매장에 붙은 TV [{ id, name, screen, lastSeen, screenOff }]. screenOff는 TV가 리모컨 전원으로 화면을 끄며 보낸 마지막 보고였는지(B-73). lastSeen은 TV가 마지막으로 보고한 시각(유닉스 초, 서버 시계), 0이면 아직 없음. screen은 TV가 알려 온 지금 화면 번호,
  // 아직 알려 오지 않았으면 관리 화면에서 정한 번호, 둘 다 없으면 null. 로그인한 매장 계정만 읽을 수 있다.
  function listDevices(storeId) {
    return list('devices', "store='" + storeId + "'", 'name').then(function (rows) {
      return rows.map(function (d) {
        // 보낸 설정이 아직 TV에 반영 전이면 보낸 값을 쓴다(TV 관리 화면과 같은 기준, M-48). 방향은 미리보기를 그 TV 방향으로 여는 데 쓴다(B-52)
        var r = d.reported || {}, want = d.desired || {}
        var pending = (d.rev || 0) > (r.rev || 0)
        var screen = (pending && want.screen) || r.screen || want.screen || null
        var rotation = want.rotation != null && (d.rev || 0) > (r.rev || 0) ? want.rotation : (r.rotation != null ? r.rotation : (want.rotation || 0))
        return { id: d.id, name: d.name || '', screen: screen, rotation: +rotation || 0, lastSeen: d.last_seen || 0, screenOff: r.screenOff === true && r.remoteOff === true }
      })
    })
  }

  window.api = {
    getBoard: getBoard, onBoardChange: onBoardChange,
    signUp: signUp, login: login, session: session, logout: logout,
    saveItem: saveItem, deleteItem: deleteItem, saveSection: saveSection, deleteSection: deleteSection,
    setSoldOut: setSoldOut, saveScreens: saveScreens, saveStore: saveStore,
    callNumber: callNumber, clearCalls: clearCalls, issuePosKey: issuePosKey,
    listDevices: listDevices, health: health, confirmClock: confirmClock,
    serverInfo: serverInfo, notices: notices, noticesSeen: noticesSeen, sessions: sessions, logoutOthers: logoutOthers,
  }
})()
