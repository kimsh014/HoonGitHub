package com.menuboard.player;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

/** 업데이트 설치 결과. 사용자 확인이 필요하면 안드로이드의 설치 확인 화면을 띄운다. */
public class InstallReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context c, Intent i) {
        int status = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = i.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                c.startActivity(confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                watchConfirm(c.getApplicationContext(), i.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1));
            }
            return;
        }
        WAIT.removeCallbacksAndMessages(null); // 결과가 왔으니(취소·실패 포함) 기다림을 멈춘다
        if (status == PackageInstaller.STATUS_SUCCESS) return; // 새 앱이 MY_PACKAGE_REPLACED 로 스스로 다시 뜬다
        String msg = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        Log.w("MenuBoard", "업데이트 설치 실패(" + status + "): " + msg); // 안드로이드의 영어 문구는 기록에만 남긴다(M-72)
        tell(c, status == PackageInstaller.STATUS_FAILURE_ABORTED
                ? "업데이트 설치를 취소했습니다. 지금 버전으로 계속 동작합니다"
                : "업데이트를 설치하지 못했습니다. 지금 버전으로 계속 동작합니다. 계속되면 A/S에 알려 주세요");
    }

    /** 업데이트가 끝나지 않은 까닭을 남긴다: 설정 화면(한 번), TV 관리 카드(새 버전이 깔릴 때까지), 메뉴판 위 10초 안내(M-72). */
    static void tell(Context c, String why) {
        c.getSharedPreferences("board", Context.MODE_PRIVATE).edit().putString("updateResult", why)
                .putString("lastUpdateResult", why).putString("boardNotice", why).apply();
        c.startActivity(new Intent(c, MainActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP));
    }

    /** 설치 확인 창을 아무도 안 누르고 두면 메뉴판이 멈춘 채 남는다(B-72). 3분 안에 설치가 끝나지 않으면
     *  (끝나면 이 프로세스가 바뀌어 아래가 돌지 않음) 메뉴판을 다시 앞으로 가져오고 설정 화면에 사유를 남긴다. */
    static final long CONFIRM_WAIT_MS = 3 * 60_000;
    private static final Handler WAIT = new Handler(Looper.getMainLooper());

    private static void watchConfirm(Context c, int sessionId) {
        WAIT.removeCallbacksAndMessages(null);
        WAIT.postDelayed(() -> {
            Log.w("MenuBoard", "업데이트 설치 확인이 3분 동안 없어 설치를 멈추고 메뉴판으로 돌아갑니다");
            // 설치 작업을 실제로 버려, 남은 확인 창이 나중에 눌려 영업 중에 앱이 바뀌는 일이 없게 한다
            if (sessionId >= 0) {
                try {
                    c.getPackageManager().getPackageInstaller().abandonSession(sessionId);
                } catch (RuntimeException e) {
                    Log.w("MenuBoard", "설치 작업 정리 실패", e);
                }
            }
            tell(c, "업데이트 설치가 취소됐습니다(3분 동안 '설치'를 누르지 않음). 영업이 끝난 뒤 다시 설치하세요");
        }, CONFIRM_WAIT_MS);
    }
}
