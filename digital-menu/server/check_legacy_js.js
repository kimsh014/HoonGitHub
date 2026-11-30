// TV 메뉴판 화면 파일이 오래된 셋톱박스(안드로이드 5, WebView 크롬 37급)에서도 읽히는지 검사한다. 사용: node check_legacy_js.js
// 필요: acorn (npm i -g acorn). 화면 파일을 고친 뒤, PR을 올리기 전에 돌린다(점검표 B-33).
// 확인하는 것:
//  1. index.html 안의 <script>와 board.js·api.js·legacy.js가 ES5 문법만 쓰는지(화살표 함수, let/const, 템플릿 문자열, ?. 등이 없는지)
//  2. 크롬 37 이후에 생긴 함수 중 자주 쓰는 것을 쓰지 않는지(아래 BANNED). legacy.js가 대신하는 fetch는 괜찮다.
// 한계: 2는 이름으로 찾는 목록이라 빠진 함수도 있다(예: 변수에 담은 NodeList의 forEach). CSS는 node check_screens.js legacy,
// 실제 동작은 실기기 시험(H-35)이 본다.
const fs = require('fs')
const path = require('path')
const candidates = ['acorn', '/opt/node-tools/node_modules/acorn']
try { candidates.push(path.join(require('child_process').execSync('npm root -g', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(), 'acorn')) } catch (e) {}
let acorn
for (const p of candidates) {
  try { acorn = require(p); break } catch (e) {}
}
if (!acorn) { console.log('acorn이 없습니다. npm i -g acorn 후 다시 돌리세요.'); process.exit(1) }

const PUBLIC = path.join(__dirname, 'pb_public')
const files = []
const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8')
let n = 0
// src가 없는 <script ...> 블록 전부 (type="text/javascript" 같은 속성이 있어도). src가 있는 것은 아래에서 파일로 읽는다.
for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
  if (/\bsrc\s*=/i.test(m[1])) continue
  const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(m[1])
  if (type && !/^(text|application)\/javascript$/i.test(type[1])) continue // JSON 등 스크립트가 아닌 블록
  files.push({ name: `index.html <script> ${++n}`, code: m[2] })
}
for (const f of ['board.js', 'api.js', 'legacy.js']) files.push({ name: f, code: fs.readFileSync(path.join(PUBLIC, f), 'utf8') })

const BANNED = [
  ['URLSearchParams (49)', /\bURLSearchParams\b/], ['Object.assign (45)', /\bObject\.assign\b/],
  ['Object.values/entries (54)', /\bObject\.(values|entries|fromEntries)\b/], ['Array.from/of (45)', /\bArray\.(from|of)\b/],
  ['.includes( (47)', /\.includes\(/], ['.find/findIndex( (45)', /\.find(Index)?\(/], ['.fill( (45)', /\.fill\(/],
  ['.startsWith/endsWith( (41)', /\.(startsWith|endsWith)\(/], ['.repeat( (41)', /\.repeat\(/],
  ['.padStart/padEnd( (57)', /\.pad(Start|End)\(/], ['.trimStart/trimEnd( (66)', /\.trim(Start|End)\(/],
  ['.replaceAll/matchAll( (73)', /\.(replaceAll|matchAll)\(/], ['.flat/flatMap( (69)', /\.(flat|flatMap)\(/],
  ['.closest( (41)', /\.closest\(/], ['.append/prepend/before/after( (54)', /\.(append|prepend|before|after)\((?!k, v\))/],
  ['NodeList.forEach (51)', /querySelectorAll\([^)]*\)\.forEach\b/],
  ['new Map/Set/WeakMap/WeakSet (38)', /new (Map|Set|WeakMap|WeakSet)\b/], ['Symbol (38)', /\bSymbol\b/],
  ['Proxy/Reflect (49)', /\bnew Proxy\b|\bReflect\./], ['Number.isNaN/isInteger… (34~)', /\bNumber\.(isNaN|isFinite|isInteger|parseFloat|parseInt|EPSILON)\b/],
  ['Math.trunc/sign/hypot (38)', /\bMath\.(trunc|sign|hypot|log10|log2|cbrt)\b/], ['globalThis (71)', /\bglobalThis\b/],
  ['Promise.finally (63)', /\.finally\(/], ['Promise.allSettled/any', /\bPromise\.(allSettled|any)\b/],
  ['AbortController (66)', /\bAbortController\b/], ['ResizeObserver (64)', /\bResizeObserver\b/],
  ['IntersectionObserver (51)', /\bIntersectionObserver\b/], ['requestIdleCallback (47)', /\brequestIdleCallback\b/],
  ['async/await', /\basync\s+function\b|\bawait\s/],
]
let total = 0
for (const f of files) {
  const comments = []
  try { acorn.parse(f.code, { ecmaVersion: 5, sourceType: 'script', onComment: (block, text, start, end) => comments.push([start, end]) }) } catch (e) {
    total++; console.log('실패', f.name, 'ES5가 아닌 문법:', e.message); continue
  }
  // 주석만 지운다(acorn이 알려 준 위치). 정규식으로 지우면 'http://...' 같은 문자열 뒤가 같이 지워져 금지 기능이 숨는다.
  let code = f.code
  for (const [s, e] of comments.reverse()) code = code.slice(0, s) + ' '.repeat(e - s) + code.slice(e)
  let bad = 0
  for (const [what, re] of BANNED) if (re.test(code)) { bad++; console.log('실패', f.name, '크롬 37에 없는 기능:', what) }
  total += bad
  if (!bad) console.log('통과', f.name)
}
console.log(total ? `실패 ${total}건` : '모두 통과')
process.exit(total ? 1 : 0)
