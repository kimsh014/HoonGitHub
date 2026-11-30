@echo off
rem 보드를 USB(또는 adb 네트워크)로 연결한 PC에서 더블클릭: 보드 앱을 설치하고 켠다.
rem adb가 없으면 APK를 USB 메모리로 옮겨 보드의 파일 관리자에서 설치해도 된다.
chcp 65001 >nul
cd /d "%~dp0"
set "ADB=adb"
where adb >nul 2>nul || set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
"%ADB%" devices
rem 안드로이드 버전(SDK)에 맞는 줄만 실행한다. 버전마다 없는 명령을 돌려 오류 글이 섞이면 진짜 실패를 놓치기 쉽다(점검표 B-15).
set "SDK=0"
for /f "usebackq tokens=1" %%s in (`"%ADB%" shell getprop ro.build.version.sdk`) do set "SDK=%%s"
set "SDK=%SDK:~0,2%"
echo %SDK%| findstr /r "^[0-9][0-9]*$" >nul || set "SDK=0"
if %SDK% LSS 21 (
  echo [실패] TV에 연결되지 않았거나 안드로이드 5 미만입니다. 아무것도 설치하지 않았습니다.
  echo        USB 선, TV 화면의 'USB 디버깅 허용', 연결된 기기가 하나뿐인지 확인한 뒤 다시 실행하세요.
  echo        RK3288 보드(IOT-3288A 등)는 보드 설정 - USB - '컴퓨터에 연결'로 바꿔야 USB로 연결됩니다.
  pause
  exit /b 1
)
echo 안드로이드 SDK %SDK%
"%ADB%" install -r menuboard-player.apk
rem 부팅 때 자동 실행: 안드로이드 10+ 는 '다른 앱 위에 표시' 허용이 필요하다
if %SDK% GEQ 29 "%ADB%" shell appops set com.menuboard.player SYSTEM_ALERT_WINDOW allow
rem 매장 서버에서 받은 업데이트 설치 허용: 8+ 는 앱별, 7 이하는 시스템 전체 '알 수 없는 출처'
if %SDK% GEQ 26 "%ADB%" shell appops set com.menuboard.player REQUEST_INSTALL_PACKAGES allow
if %SDK% LSS 26 "%ADB%" shell settings put secure install_non_market_apps 1
rem USB 메모리의 설정 파일(menuboard.txt) 읽기: 11+ 는 모든 파일 접근, 6~10 은 저장공간 읽기, 5 는 설치 때 허용됨
if %SDK% GEQ 30 "%ADB%" shell appops set com.menuboard.player MANAGE_EXTERNAL_STORAGE allow
if %SDK% GEQ 23 if %SDK% LSS 30 "%ADB%" shell pm grant com.menuboard.player android.permission.READ_EXTERNAL_STORAGE
rem A/S 연결 잠금: 앱이 ADB를 평소 꺼 두고, 관리 화면(TV 관리)이나 USB 설정 파일로 연 시간에만 켠다.
rem 주의: 이 줄 다음부터는 관리 화면에서 'A/S 연결 열기'를 해야 이 PC에서 adb로 붙을 수 있다.
"%ADB%" shell pm grant com.menuboard.player android.permission.WRITE_SECURE_SETTINGS
rem 안드로이드 5~6의 adb는 TV 쪽 실패를 PC에 알려 주지 않아서, 권한이 실제로 들어갔는지 앱 정보로 확인한다
rem (6+ 는 'granted=true' 줄, 5 는 요청 목록과 허용 목록에 한 번씩, 모두 두 번 나와야 허용된 것)
"%ADB%" shell dumpsys package com.menuboard.player > "%TEMP%\menuboard-pkg.txt"
set "WSS=0"
if %SDK% GEQ 23 findstr /c:"WRITE_SECURE_SETTINGS: granted=true" "%TEMP%\menuboard-pkg.txt" >nul && set "WSS=1"
if %SDK% LSS 23 for /f %%n in ('find /c "WRITE_SECURE_SETTINGS" ^< "%TEMP%\menuboard-pkg.txt"') do if %%n GEQ 2 set "WSS=1"
if "%WSS%"=="0" echo [실패] A/S 연결 잠금 권한을 주지 못했습니다. 이 TV는 ADB가 잠기지 않습니다. 출고하지 말고 담당자에게 알리세요.
rem 홈 앱 지정: 안드로이드 7+ 만 명령이 있다(구글 TV 등은 실패해도 부팅 수신기로 뜬다)
if %SDK% GEQ 24 "%ADB%" shell cmd package set-home-activity com.menuboard.player/.MainActivity
"%ADB%" shell am start -n com.menuboard.player/.MainActivity
echo.
echo 보드가 같은 망의 매장 서버를 스스로 찾습니다. 못 찾으면 설정 화면이 뜹니다.
echo 설정 화면: 리모컨 확인 버튼 2초 누르기. 서버 주소, 화면 번호, 글자 크기 배율을 넣고 저장하세요.
if %SDK% LSS 24 echo [손으로] 안드로이드 6 이하: 리모컨 홈 버튼을 누르고 메뉴판을 고른 뒤 '항상'을 누르세요. 안 하면 켤 때 원래 홈 화면이 먼저 뜹니다.
echo 설치가 끝나면 이 TV의 adb는 잠깁니다. 다시 붙으려면 POS기 관리 화면 http://서버주소:8090/devices.html 에서 'A/S 연결 열기'.
pause
