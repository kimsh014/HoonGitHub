/// <reference path="../pb_data/types.d.ts" />
// TV 설정을 마지막으로 바꾼 때·기기와 그 직전 설정 한 벌(점검표 B-58). 누가 언제 화면 번호·방향을 바꿨는지 TV 관리 화면에
// 보여 주고, [직전 설정으로 되돌리기]로 한 번 되돌린다. { at: 유닉스 초, by: "기기 종류", ip, undo: true|false,
// prev: { name, desired, reported }, restart: { at, by, ip, admin } }. TV에는 보내지 않는다(TV는 desired만 받는다).
migrate((app) => {
  const devices = app.findCollectionByNameOrId("devices")
  devices.fields.add(new JSONField({ name: "config_log", maxSize: 6000 }))
  app.save(devices)
}, (app) => {
  const devices = app.findCollectionByNameOrId("devices")
  devices.fields.removeByName("config_log")
  app.save(devices)
})
