package com.menuboard.player;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Settings;
import android.util.Log;

/**
 * 부팅이 끝났을 때와 새 버전으로 바뀌었을 때 메뉴판 화면을 다시 띄운다.
 * 안드로이드 10+ 는 '다른 앱 위에 표시'가 허용된 앱만 이렇게 화면을 띄울 수 있다(install-board-app.bat 이 허용해 둔다).
 * 홈 앱으로 지정된 보드에서는 이 수신기가 없어도 부팅 때 뜬다.
 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        // 켜질 때마다 A/S 연결을 잠근다(점검표 R-2: 시계 배터리 없는 보드에서 정전 뒤 다시 열리지 않게)
        if (Intent.ACTION_BOOT_COMPLETED.equals(i.getAction())) {
            Remote.clearAdbWindow(c);
            // 전원을 다시 넣었으면 켜는 것이 맞다(정전 복구, B-71). 리모컨으로 꺼 둔 기억은 지운다(B-74)
            c.getSharedPreferences("board", Context.MODE_PRIVATE).edit().remove("remoteOff").remove("screenOff").apply();
        } else {
            // 새 버전으로 바뀜: 지난 업데이트 실패·취소 기록은 지운다(M-72)
            c.getSharedPreferences("board", Context.MODE_PRIVATE).edit().remove("lastUpdateResult").apply();
        }
        Watchdog.schedule(c); // 업데이트(MY_PACKAGE_REPLACED)되면 알람이 지워지므로 다시 건다
        // 백그라운드에서 화면 띄우기는 '다른 앱 위에 표시' 권한이 있어야 한다(안드로이드 10+ 제한)
        if (!Settings.canDrawOverlays(c)) {
            Log.w("MenuBoard", "다른 앱 위에 표시 권한이 없어 자동 실행을 못 합니다: " + i.getAction());
            return;
        }
        c.startActivity(new Intent(c, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }
}
