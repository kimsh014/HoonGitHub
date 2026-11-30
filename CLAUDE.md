# 저장소 안내 (Claude Code)

- 사용자와는 한국어로 이야기한다.
- 디지털 메뉴판 코드는 `digital-menu/`에 있다. 구조와 실행 방법은 `digital-menu/README.md`.
- 프로젝트 에이전트는 `.claude/agents/`, 명령은 `.claude/commands/`에 있다.
  - `/menu-review [계약|보안|설치|화면|전체]`: 분야별 검토단(3명씩).
  - `/menu-risk [PR 번호|브랜치]`: 위험 점검단(4명)이 `digital-menu/docs/risk-register.md`를 갱신.
  - `/menu-simulate [시나리오 수]`: 사장님·환경·사건 조합으로 매장의 하루를 시뮬레이션해 위험 점검표에 더한다. 사용자가 그만두라고 할 때까지 정기적으로 돈다.
  - `/menu-ui-handoff [PR 번호|커밋 범위]`: UI 담당자에게 넘길 작업 안내와 Claude·GPT용 작업 지시를 `digital-menu/docs/ui-handoff/`에 만든다.
- `digital-menu/`의 코드를 바꾼 PR은 병합 전에 `/menu-risk <PR 번호>`를 돌려 위험 점검표를 갱신하고, 그 결과를 같은 PR에 커밋한다.
- `digital-menu/server/pb_public/`, `pb_migrations`, `pb_hooks`, `digital-menu/ui-prompt.md`를 바꾼 PR은 병합 전에 `/menu-ui-handoff <PR 번호>`도 돌려 같은 PR에 커밋한다.

## 장비·화면 기준 (2026-11-30 사용자 결정, 모든 에이전트 공통)

- TV 쪽 기기는 셋톱박스가 아니라 **자체 보드**다.
  - 1차 주력: **CTF3568**(RK3568, 안드로이드 11, 4GB/32GB). 제조사 표기 WKCC3568과 같은 모델인지 확인 대기.
  - 추가: **IOT-3288A**(RK3288, 안드로이드 5.1.1, 2GB/8GB, 100Mbps 랜, USB가 기본 호스트 모드). 단종 여부 확인 대기.
- TV 앱과 화면은 **안드로이드 5(API 21) 이상**을 지원한다(PR #20). 옛 WebView(크롬 37급)는 `pb_public/legacy.js`가 대신 그리고, 앱이 꺼지면 감시 프로세스(Watchdog)가 다시 띄운다. 화면 확인은 `&legacy=1`도 함께 본다.
- 화면 기준은 **4K(3840×2160)**. RK3288은 1080p를 권장하고, LVDS 패널로는 4K가 안 된다. 배경·홍보 이미지는 긴 변 3840px로 줄여 저장한다(메뉴 사진 줄이기 기준과 따로).
- 납품 POS기는 Windows 10 Pro(i3-6006U). 1차는 번호 호출 방식이다: 주문 완료 → 판매 프로그램·키오스크가 번호표 출력 → 키패드·POS 화면으로 완료 → TV에 번호. 메뉴판에서 주문은 받지 않는다.
- 사용자 PC의 원본 폴더는 `D:\AI-Workspace\10_프로젝트\Digital_Menu`이고, `Z:\Digital Menu`(NAS)는 사본이다.
- 제조사 확인 대기 항목: CTF3568의 4K 실제 렌더링, 원격 지원 기능, 예약 전원·정전 복구 자동 켜짐, 모델명(CTF3568/WKCC3568), IOT-3288A 단종 여부. 이 항목들은 "확인 필요"로 다루고 된다고 가정하지 않는다.
