/// <reference path="../pb_data/types.d.ts" />
// 부른 번호의 순서를 POS기 시계가 아니라 서버가 매기는 일련번호(seq)로 정한다(점검표 B-13).
// CMOS 배터리가 닳아 시계가 과거로 돌아가도 방금 부른 번호가 맨 앞에 온다. seq는 calls 훅이 넣는다.
migrate((app) => {
  const calls = app.findCollectionByNameOrId("calls")
  calls.fields.add(new NumberField({ name: "seq", min: 0, onlyInt: true }))
  calls.addIndex("idx_calls_store_seq", false, "store, seq", "")
  app.save(calls)
  // 이미 있는 번호는 만든 시각 순으로 1, 2, 3…
  app.findRecordsByFilter("calls", "", "created", 0, 0).forEach((r, i) => {
    r.set("seq", i + 1)
    app.saveNoValidate(r)
  })
}, (app) => {
  const calls = app.findCollectionByNameOrId("calls")
  calls.removeIndex("idx_calls_store_seq")
  calls.fields.removeByName("seq")
  app.save(calls)
})
