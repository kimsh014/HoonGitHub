// 오래된 셋톱박스(안드로이드 5~10)의 내장 브라우저(WebView)에서도 메뉴판이 그려지게 하는 보조 스크립트.
// index.html의 <style> 바로 뒤에서 가장 먼저 읽는다. 요즘 브라우저에서는 아무것도 바꾸지 않는다.
//
// 안드로이드 5 기본 WebView는 크롬 37 정도이고, 구글 플레이가 없는 셋톱박스는 업데이트도 안 된다. 그래서
//   - CSS 변수(크롬 49+)가 없으면: <style>과 테마 파일의 :root 변수 값을 읽어 var(...)를 실제 값으로 바꾼
//     스타일을 하나 더 붙인다(아래 cssVars). 테마 파일은 지금처럼 :root 변수만 바꾸면 된다.
//   - CSS 격자(크롬 57+)가 없으면 <html class="no-grid">: index.html이 격자 대신 줄(flex)로 그린다.
//   - flex 간격 gap(크롬 84+)이 없으면 <html class="no-flexgap">: index.html의 여백 규칙이 대신한다.
//   - fetch(크롬 42+)가 없으면 XMLHttpRequest로 api.js가 쓰는 만큼만 흉내 낸다.
// 주소에 &legacy=1 을 붙이면 요즘 브라우저에서도 옛 방식(변수 바꾸기·줄 배치·여백)으로 그려 시험할 수 있다.
(function () {
  var html = document.documentElement
  var force = /[?&]legacy=1(&|$)/.test(location.search)
  function supports(prop, value) {
    try { return !!(window.CSS && CSS.supports && CSS.supports(prop, value)) } catch (e) { return false }
  }

  var hasVars = !force && supports('--a', '0')
  var hasGrid = !force && supports('display', 'grid')
  var hasFlexGap = !force && (function () {
    var box = document.createElement('div')
    box.style.cssText = 'display:flex;flex-direction:column;row-gap:1px;gap:1px;position:absolute;visibility:hidden'
    box.appendChild(document.createElement('div'))
    box.appendChild(document.createElement('div'))
    html.appendChild(box)
    var ok = box.scrollHeight === 1
    html.removeChild(box)
    return ok
  })()
  if (!hasGrid) html.className += ' no-grid'
  if (!hasFlexGap) html.className += ' no-flexgap'
  if (force) { // 시험: 요즘 브라우저에서도 gap이 없는 것처럼 (안 그러면 gap과 대신 넣은 여백이 겹친다)
    var off = document.createElement('style')
    off.setAttribute('data-legacy', '')
    off.textContent = '*{gap:0!important;grid-gap:0!important}'
    document.head.appendChild(off)
  }
  window.LEGACY = { vars: hasVars, grid: hasGrid, flexGap: hasFlexGap }

  // ── fetch 흉내 (api.js가 쓰는 method·headers·body, res.ok·status·text()만) ──
  if (!window.fetch && window.Promise) {
    window.fetch = function (url, opt) {
      opt = opt || {}
      return new Promise(function (resolve, reject) {
        var x = new XMLHttpRequest()
        x.open(opt.method || 'GET', url, true)
        var h = opt.headers || {}
        for (var k in h) x.setRequestHeader(k, h[k])
        x.onload = function () {
          var text = x.responseText
          resolve({ ok: x.status >= 200 && x.status < 300, status: x.status,
            text: function () { return Promise.resolve(text) },
            json: function () { return Promise.resolve(JSON.parse(text)) } })
        }
        x.onerror = x.ontimeout = function () { reject(new TypeError('Network request failed')) }
        x.send(opt.body == null ? null : opt.body)
      })
    }
  }

  // ── CSS 변수 바꾸기 ──
  // cssVars.set(이름, 값): <html>에 변수를 넣는다(브랜드 색, 글자 배율). 요즘 브라우저는 style.setProperty 그대로.
  // cssVars.refresh(): 테마 파일이 새로 뜨거나 바뀐 뒤 다시 바꾼다. index.html의 setTheme이 부른다.
  var overrides = {}  // set으로 넣은 값
  var sheetText = {}  // 테마 파일 주소 → 내용 (한 번만 받는다)
  var out = null      // 바꾼 결과를 담는 <style id="legacy-vars">
  var loading = 0     // 받는 중인 테마 파일 수 (검사 스크립트가 다 뜰 때까지 기다리는 데 쓴다)

  function set(name, value) {
    html.style.setProperty(name, value)
    if (hasVars) return
    overrides[name] = String(value)
    refresh()
  }

  // 글 안의 var(--이름, 대체값)을 찾아 값으로 바꾼다. 값 안에 또 var가 있으면 다시 바꾼다(10번까지).
  function resolve(text, vars) {
    for (var round = 0; round < 10 && text.indexOf('var(') >= 0; round++) {
      var res = ''
      var i = 0
      for (;;) {
        var at = text.indexOf('var(', i)
        if (at < 0) { res += text.slice(i); break }
        res += text.slice(i, at)
        var depth = 1
        var j = at + 4
        while (j < text.length && depth) { var ch = text.charAt(j++); if (ch === '(') depth++; else if (ch === ')') depth-- }
        var inner = text.slice(at + 4, j - 1)
        var comma = inner.indexOf(',')
        var name = (comma < 0 ? inner : inner.slice(0, comma)).trim()
        var fallback = comma < 0 ? '' : inner.slice(comma + 1).trim()
        res += name in vars ? vars[name] : fallback
        i = j
      }
      text = res
    }
    return text
  }

  function collect(text, vars) {
    var re = /:root[^{]*\{([^}]*)\}/g
    var m
    while ((m = re.exec(text))) {
      m[1].split(';').forEach(function (decl) {
        var c = decl.indexOf(':')
        if (c < 0) return
        var name = decl.slice(0, c).trim()
        if (name.indexOf('--') === 0) vars[name] = decl.slice(c + 1).trim()
      })
    }
  }

  function refresh() {
    if (hasVars) return
    var parts = []
    var waiting = false
    var nodes = document.querySelectorAll('style, link[rel="stylesheet"]')
    for (var n = 0; n < nodes.length; n++) {
      var node = nodes[n]
      if (node.hasAttribute('data-legacy')) continue // 바꾼 결과와 시험용 스타일은 빼고
      if (node.tagName === 'STYLE') { parts.push(node.textContent); continue }
      var href = node.href
      if (href in sheetText) { parts.push(sheetText[href]); continue }
      waiting = true
      load(href)
    }
    if (waiting) return // 테마 파일을 받으면 다시 부른다
    var css = parts.join('\n').replace(/\/\*[\s\S]*?\*\//g, '')
    var vars = {}
    collect(css, vars)
    for (var k in overrides) vars[k] = overrides[k]
    // <html>의 글자 크기: calc(1.5vmax * var(--zoom)) 대신 픽셀로 바로 넣는다(옛 브라우저의 calc·vmax 문제를 피함)
    var zoom = parseFloat(vars['--zoom']) || 1
    html.style.fontSize = (Math.max(window.innerWidth, window.innerHeight) * 0.015 * zoom) + 'px'
    if (!out) {
      out = document.createElement('style')
      out.id = 'legacy-vars'
      out.setAttribute('data-legacy', '')
    }
    out.textContent = resolve(css, vars)
    document.head.appendChild(out) // 늘 맨 뒤에 둔다 (테마 <link>보다 뒤)
  }

  function load(href) {
    if (load[href]) return // 이미 받는 중
    load[href] = true
    loading++
    var x = new XMLHttpRequest()
    x.open('GET', href, true)
    x.onload = function () { done(x.status === 200 || x.status === 0 ? x.responseText : '') }
    x.onerror = function () { done('') }
    x.send()
    function done(text) {
      sheetText[href] = absoluteUrls(text, href)
      loading--
      refresh()
      if (window.refit) window.refit()
    }
  }

  // 테마 파일 안의 url(무늬.png)는 그 파일(themes/) 기준 주소다. 내용을 페이지의 <style>로 옮기면 페이지 기준이 되므로
  // 옮기기 전에 테마 파일 기준의 전체 주소로 바꿔 둔다. data:·http·/ 로 시작하는 것은 그대로.
  function absoluteUrls(text, base) {
    var dir = base.replace(/[?#].*$/, '').replace(/[^\/]*$/, '')
    return text.replace(/url\(\s*(['"]?)([^'")]+)\1\s*\)/g, function (all, q, u) {
      if (/^(data:|[a-z][a-z0-9+.-]*:|\/|#)/i.test(u)) return all
      return 'url(' + q + dir + u + q + ')'
    })
  }

  window.cssVars = { set: set, refresh: refresh, loading: function () { return loading } }
  if (!hasVars) {
    refresh()
    window.addEventListener('resize', function () { refresh(); if (window.refit) window.refit() })
  }
})()
