/// <reference path="../pb_data/types.d.ts" />
// 부른 번호의 순서(seq)를 서버가 매긴다(점검표 B-13). 지금까지 가장 큰 seq + 1.
// "만든 시각"은 POS기 시계를 따르므로 시계가 과거로 돌아가면 순서가 뒤집힌다. seq는 시계와 상관없다.
// 수정 화면(api.js callNumber)과 키패드 앱(pos_lib.js applyCall) 둘 다 여기를 지난다. 보낸 seq는 무시한다.
onRecordCreate((e) => {
  const lib = require(`${__hooks}/safety_lib.js`)
  e.record.set("seq", lib.nextCallSeq(e.app))
  e.next()
}, "calls")

// 부른 번호는 매장마다 최근 30개만 남긴다. 직원이 지우지 않아도 쌓이지 않게.
// 시간이 지난 번호(10분)와 서버가 켜질 때의 지난 번호는 safety.pb.js가 지운다.
onRecordAfterCreateSuccess((e) => {
  const old = e.app.findRecordsByFilter("calls", "store = {:store}", "-seq", 1000, 30, { store: e.record.get("store") })
  old.forEach((r) => e.app.delete(r))
  e.next()
}, "calls")
