package com.menuboard.player;

import android.app.ActivityManager;
import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.SystemClock;
import android.util.Log;

import java.util.List;

/**
 * 감시: 화면 엔진(WebView)만 죽으면 MainActivity.onRenderProcessGone 이 화면을 새로 만들지만, 메모리 부족 등으로
 * 메뉴판 앱 프로세스 자체가 꺼지면 홈 앱이 아닌 보드(구글 TV 등)에서는 아무도 다시 띄우지 않는다.
 * 그래서 1분마다 깨어나서 메뉴판 프로세스가 없으면 메뉴판을 다시 띄운다(점검표 B-30).
 * 기기가 잠들어도 깨워서 확인하고(_WAKEUP, B-71), 다시 띄운 메뉴판은 스스로 화면을 켠다(MainActivity).
 * 백그라운드에서 화면을 띄우므로 '다른 앱 위에 표시' 허용이 있어야 한다(설치 bat이 허용).
 *
 * 감시는 따로 떨어진 ":watch" 프로세스에서 돈다(매니페스트). 메뉴판 프로세스가 1분 안에 두 번 죽으면
 * 안드로이드가 그 프로세스를 '나쁜 프로세스'로 막아 알람으로는 다시 띄우지 못하는데, 감시 프로세스는
 * 이름이 달라 막히지 않고, 화면(액티비티)을 여는 것은 그 막힘을 풀어 준다.
 * 메뉴판 프로세스가 살아 있으면(설정 화면, 안드로이드 설정으로 나간 중 포함) 아무것도 하지 않는다.
 * 남는 구멍: 안드로이드 설정의 '강제 종료'는 알람까지 지운다. 재부팅하면 BootReceiver 가 다시 건다.
 */
public class Watchdog extends BroadcastReceiver {
    private static final long EVERY_MS = 60_000;

    static void schedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        PendingIntent pi = PendingIntent.getBroadcast(c, 0, new Intent(c, Watchdog.class), PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.setInexactRepeating(AlarmManager.ELAPSED_REALTIME_WAKEUP, SystemClock.elapsedRealtime() + EVERY_MS, EVERY_MS, pi);
    }

    @Override
    public void onReceive(Context c, Intent i) {
        if (mainAlive(c)) return;
        Log.w("MenuBoard", "메뉴판 앱이 꺼져 있어 다시 띄웁니다");
        c.startActivity(new Intent(c, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }

    /** 이 앱의 기본 프로세스(이름 = 패키지 이름)가 떠 있는지. 안드로이드는 자기 앱의 프로세스는 보여 준다. */
    private static boolean mainAlive(Context c) {
        ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
        List<ActivityManager.RunningAppProcessInfo> list = am == null ? null : am.getRunningAppProcesses();
        if (list == null) return false;
        for (ActivityManager.RunningAppProcessInfo p : list) if (c.getPackageName().equals(p.processName)) return true;
        return false;
    }
}
