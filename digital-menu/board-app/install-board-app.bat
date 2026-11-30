@echo off
rem 보드를 USB(또는 adb 네트워크)로 연결한 PC에서 더블클릭: 보드 앱을 설치하고 켠다.
rem adb가 없으면 APK를 USB 메모리로 옮겨 보드의 파일 관리자에서 설치해도 된다(그 경우 부팅 자동 실행·A/S 잠금 설정은 빠진다).
rem 줄마다 성공했는지 확인하고, 마지막에 성공/실패를 크게 알려 준다(점검표 B-15). 실패하면 종료 코드 1.
chcp 65001 >nul
setlocal EnableDelayedExpansion
cd /d "%~dp0"
set "FAILS=0"
set "WARNS=0"

rem ── 1. adb 찾기 ──
set "ADB=adb"
where adb >nul 2>nul || set "ADB=%LOCALAPPDATA%\Android\Sdk\platform-tools\adb.exe"
if exist "%~dp0adb.exe" set "ADB=%~dp0adb.exe"
"%ADB%" version >nul 2>nul
if errorlevel 1 goto no_adb

if not exist "menuboard-player.apk" goto no_apk

rem ── 2. 보드 연결 확인: 천장 TV에 뜨는 "USB 디버깅 허용"을 눌러야 device가 된다 ──
rem adb 출력은 여러 줄이라(unauthorized면 4줄) 파일로 받아 통째로 본다. 경로에 띄어쓰기·괄호가 있어도 되게 for /f를 쓰지 않는다.
set "TRIES=0"
set "STATEFILE=%TEMP%\menuboard-adb-state.txt"
:wait_device
"%ADB%" get-state >"%STATEFILE%" 2>&1
set "STATE="
set /p STATE=<"%STATEFILE%"
echo 보드 상태: !STATE!
findstr /i /c:"unauthorized" "%STATEFILE%" >nul && goto unauthorized
findstr /i /c:"more than one" "%STATEFILE%" >nul && goto many_devices
findstr /x /c:"device" "%STATEFILE%" >nul && goto connected
set /a TRIES+=1
if !TRIES! GEQ 3 goto no_device
echo 보드를 찾는 중... USB 선과 보드 전원을 확인하세요.
timeout /t 5 /nobreak >nul
goto wait_device

:unauthorized
set /a TRIES+=1
if !TRIES! GEQ 12 goto no_auth
echo.
echo [멈춤] TV 화면에 "USB 디버깅을 허용하시겠습니까?" 창이 떠 있습니다.
echo        리모컨으로 "이 컴퓨터에서 항상 허용"에 체크하고 [허용]을 누르세요. 5초 뒤 다시 확인합니다.
timeout /t 5 /nobreak >nul
goto wait_device

:connected
rem ── 3. 설치 ──
echo.
echo [1/6] 앱 설치
"%ADB%" install -r menuboard-player.apk
if errorlevel 1 goto install_failed

rem 부팅 때 자동 실행(다른 앱 위에 표시)과 매장 서버에서 받은 업데이트 설치를 허용한다.
rem 리모컨만 있는 TV는 이 설정 화면이 숨겨져 있는 경우가 많아 여기서 해 둔다.
echo [2/6] 부팅 때 자동 실행 허용
call :step "부팅 때 자동 실행(다른 앱 위에 표시)" fail shell appops set com.menuboard.player SYSTEM_ALERT_WINDOW allow
echo [3/6] 업데이트 설치 허용
call :step "매장 서버에서 받은 업데이트 설치" warn shell appops set com.menuboard.player REQUEST_INSTALL_PACKAGES allow
rem USB 메모리의 설정 파일(menuboard.txt) 읽기 허용. 안드로이드 10 이하 보드에는 이 권한이 없어 실패해도 된다.
echo [4/6] USB 설정 파일 읽기 허용
call :step "USB 설정 파일 읽기(안드로이드 11 이상만)" warn shell appops set com.menuboard.player MANAGE_EXTERNAL_STORAGE allow
rem A/S 연결 잠금: 앱이 ADB를 평소 꺼 두고, 관리 화면(TV 관리)이나 USB 설정 파일로 연 시간에만 켠다.
rem 주의: 이 줄 다음부터는 관리 화면에서 'A/S 연결 열기'를 해야 이 PC에서 adb로 붙을 수 있다.
rem 앞에서 꼭 필요한 항목이 실패했으면 잠금과 켜기를 하지 않는다(B-46). 잠그면 다시 실행해도 adb가 붙지 않는다.
if !FAILS! GTR 0 goto result_failed
echo [5/6] A/S 연결 잠금 권한
call :step "A/S 연결 잠금(ADB 평소 끄기)" fail shell pm grant com.menuboard.player android.permission.WRITE_SECURE_SETTINGS
rem 홈 앱을 바꿀 수 있는 보드면 메뉴판을 홈 앱으로 둔다(구글 TV 등은 실패해도 괜찮다. 부팅 수신기로 뜬다).
"%ADB%" shell cmd package set-home-activity com.menuboard.player/.MainActivity >nul 2>nul
echo [6/6] 메뉴판 켜기
call :step "메뉴판 켜기" fail shell am start -n com.menuboard.player/.MainActivity

echo.
echo ============================================================
if !FAILS! GTR 0 goto result_failed
if !WARNS! GTR 0 (
  echo   설치 성공. 다만 선택 항목 !WARNS!개가 안 됐습니다. 위의 [주의] 줄을 보세요.
) else (
  echo   설치 성공: 모든 항목이 됐습니다.
)
echo ============================================================
echo 보드가 같은 망의 매장 서버를 스스로 찾습니다. 못 찾으면 설정 화면이 뜹니다.
echo 설정 화면: 리모컨 확인 버튼 2초 누르기. 서버 주소, 화면 번호, 글자 크기 배율을 넣고 저장하세요.
echo 설치가 끝나면 이 TV의 adb는 잠깁니다. 다시 붙으려면 POS기 관리 화면 http://서버주소:8090/devices.html 에서 'A/S 연결 열기'.
pause
exit /b 0

:result_failed
echo   설치 실패: 꼭 필요한 항목 !FAILS!개가 안 됐습니다. 위의 [실패] 줄을 보세요.
echo   이대로 두면 TV를 껐다 켤 때 메뉴판이 안 뜨거나 A/S 잠금이 빠집니다.
echo   보드를 다시 연결하고 이 파일을 한 번 더 실행하세요. 계속 실패하면 A/S에 연락하세요.
echo   메뉴판이 이미 켜져 있으면 adb가 잠겨 있을 수 있습니다: POS기 devices.html 에서 'A/S 연결 열기' 뒤 다시 실행하세요.
echo ============================================================
pause
exit /b 1

rem ── 한 줄 실행: call :step "설명" fail^|warn adb 인자... ──
rem adb shell은 안드로이드 명령이 실패해도 종료 코드가 0인 보드가 있어, 출력에 오류 글자가 있는지도 본다.
:step
set "DESC=%~1"
set "LEVEL=%~2"
shift
shift
set "ARGS="
:step_args
if "%~1"=="" goto step_run
set "ARGS=!ARGS! %1"
shift
goto step_args
:step_run
set "OUT=%TEMP%\menuboard-adb-%RANDOM%.txt"
"%ADB%" !ARGS! >"!OUT!" 2>&1
set "RC=!errorlevel!"
findstr /i /c:"error" /c:"exception" /c:"denied" /c:"unknown" /c:"not found" "!OUT!" >nul && set "RC=1"
if "!RC!"=="0" (
  echo        완료
) else (
  type "!OUT!"
  if /i "!LEVEL!"=="fail" (
    echo   [실패] !DESC!
    set /a FAILS+=1
  ) else (
    echo   [주의] !DESC! - 이 보드에서는 안 될 수 있습니다
    set /a WARNS+=1
  )
)
del "!OUT!" >nul 2>nul
exit /b 0

:no_adb
echo.
echo [실패] adb를 찾지 못했습니다. 이 파일과 같은 폴더에 adb.exe(platform-tools)를 넣고 다시 실행하세요.
echo        adb 없이 APK만 깔면 부팅 자동 실행과 A/S 잠금이 빠져 다음 날 안드로이드 홈 화면이 뜰 수 있습니다.
pause
exit /b 1

:no_apk
echo.
echo [실패] 이 폴더에 menuboard-player.apk가 없습니다.
pause
exit /b 1

:no_device
echo.
echo [실패] 보드가 연결되지 않았습니다(상태: !STATE!).
echo        USB 선(데이터용), 보드 전원, 보드 설정의 USB 디버깅을 확인하고 다시 실행하세요.
echo        IOT-3288A(RK3288): 보드 설정에서 USB를 '컴퓨터에 연결'로 바꿔야 합니다. 또는 adb connect 보드주소:5555 뒤 다시 실행.
echo        메뉴판이 이미 설치·실행된 보드면 adb가 잠겨 있습니다: POS기 devices.html 에서 'A/S 연결 열기' 뒤 다시 실행하세요.
pause
exit /b 1

:many_devices
echo.
echo [실패] 기기가 둘 이상 연결돼 있습니다. 충전 중인 휴대폰 등 보드가 아닌 기기를 빼고 다시 실행하세요.
pause
exit /b 1

:no_auth
echo.
echo [실패] 1분 동안 "USB 디버깅 허용"이 눌리지 않았습니다. TV 화면을 보며 다시 실행하세요.
pause
exit /b 1

:install_failed
echo.
echo [실패] 앱 설치가 안 됐습니다. 위의 오류 문장을 A/S에 알려 주세요.
echo        INSTALL_FAILED_UPDATE_INCOMPATIBLE 이면 다른 키로 서명된 옛 앱이 있는 것입니다: 보드 설정에서 옛 메뉴판 앱을 지우고 다시 실행하세요.
pause
exit /b 1
