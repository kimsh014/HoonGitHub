package com.menuboard.player;

import android.Manifest;
import android.content.ContentResolver;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * TV 원격 관리의 TV 쪽 통신. 매장 서버(pb_hooks/devices.pb.js)에 등록하고, 15초마다 지금 설정을 보고하며
 * 할 일(설정 바꾸기·재시작·캡처·A/S 연결)을 받는다. 모두 백그라운드 스레드에서 부른다.
 */
final class Remote {
    /** A/S 연결(네트워크 ADB)을 한 번에 열 수 있는 최대 시간(분). 서버 devices_lib.js의 MAX_ADB_MINUTES와 같다. */
    static final int MAX_ADB_MINUTES = 60;

    private static final String TAG = "MenuBoard";

    private Remote() {}

    /** 서버가 돌려준 할 일. */
    static final class Orders {
        int rev, restartRev, shotRev;
        long adbSeconds;
        JSONObject desired;
    }

    /** 보고하고 할 일을 받는다. 토큰이 없거나 서버가 TV를 모르면(지워짐) 새로 등록한다. 실패하면 null. */
    static Orders report(Context c, String server, JSONObject reported) {
        SharedPreferences p = c.getSharedPreferences("board", Context.MODE_PRIVATE);
        String token = p.getString("deviceToken", null);
        String tokenServer = p.getString("deviceServer", null);
        if (token != null && !server.equals(tokenServer)) {
            // 서버 주소만 바뀐 경우(공유기·POS기 IP 변경): 새 서버가 이 TV를 아는지 증명받고 같은 토큰을 쓴다(R-8).
            // 모르는 서버(새로 설치한 POS기 등)면 새로 등록한다. 사람이 고른 주소라서 여기까지 왔다(자동 이동은 knows()로 미리 막음).
            Boolean k = knows(server, token);
            if (k == null && Net.healthy(server) && !hasChallenge(server)) {
                // 확인 주소가 없는 옛 버전 서버: 기존 토큰으로 보고해 본다. 서버가 모르면 401이 와서 다음 보고 때 새로 등록한다.
                p.edit().putString("deviceServer", server).apply();
            } else if (k == null) {
                // 물어보지 못함(시간 초과·서버 오류): 공유기 교체 직후처럼 잠깐 불안정할 때 새로 등록하면 같은 TV가 둘이 된다.
                // 토큰은 그대로 두고 다음 보고 때 다시 묻는다.
                Log.w(TAG, "새 서버 주소에 이 TV를 아는지 묻지 못했습니다. 다음 보고 때 다시 묻습니다");
                return null;
            } else if (k) {
                p.edit().putString("deviceServer", server).apply();
                Log.i(TAG, "새 서버 주소가 이 TV를 압니다. 같은 TV로 이어서 씁니다");
            } else {
                // 이 서버는 지금 토큰을 모른다. 예전에 이 서버에서 받은 토큰이 있으면 그것으로 이어 쓴다
                // (잘못 옮겼다가 이전 POS기로 되돌릴 때 새 TV로 다시 등록되지 않게, B-51). 지금 토큰은 보관해 둔다.
                stash(p, tokenServer, token);
                String old = stashed(p, server);
                Boolean ko = old == null ? Boolean.FALSE : knows(server, old);
                if (ko == null) return null; // 묻지 못함: 새로 등록하지 않고 다음 보고 때 다시(목록에 TV가 겹치지 않게)
                if (ko) {
                    p.edit().putString("deviceToken", old).putString("deviceServer", server).apply();
                    token = old;
                    Log.i(TAG, "이 서버에서 예전에 받은 토큰으로 같은 TV로 이어서 씁니다");
                } else {
                    token = null;
                }
            }
        }
        if (token == null) {
            token = register(c, server);
            if (token == null) return null;
        }
        try {
            JSONObject body = new JSONObject()
                    .put("version", Updater.installedName(c))
                    .put("model", model())
                    .put("reported", reported);
            Net.Reply r = Net.post("http://" + server + "/api/menuboard/devices/report", token, "application/json",
                    body.toString().getBytes(StandardCharsets.UTF_8), 5000);
            if (r.status == 401) {
                // 관리 화면에서 지운 TV: 토큰을 버리고 다음 보고 때 새로 등록한다
                p.edit().remove("deviceToken").apply();
                return null;
            }
            if (r.status != 200) return null;
            JSONObject j = new JSONObject(r.body);
            Orders o = new Orders();
            o.rev = j.optInt("rev");
            o.restartRev = j.optInt("restartRev");
            o.shotRev = j.optInt("shotRev");
            // 서버가 무엇을 보내든 A/S 연결은 최대 60분만 연다(가짜 서버가 오래 열지 못하게, 점검표 R-7)
            o.adbSeconds = Math.max(0, Math.min(MAX_ADB_MINUTES * 60L, j.optLong("adbSeconds")));
            o.desired = j.optJSONObject("desired");
            if (o.desired == null) o.desired = new JSONObject();
            return o;
        } catch (Exception e) {
            Log.w(TAG, "보고 실패", e);
            return null;
        }
    }

    /** 이 TV의 기기 토큰. 아직 등록 전이면 null. */
    static String token(Context c) {
        return c.getSharedPreferences("board", Context.MODE_PRIVATE).getString("deviceToken", null);
    }

    /**
     * server가 이 TV를 등록한 서버(토큰의 해시를 가진 서버)인지 묻는다(점검표 R-7②). 토큰은 보내지 않는다.
     * TRUE = 안다(증명이 맞음), FALSE = 모르거나 증명이 틀림(가짜 서버·새로 설치한 서버), null = 물어보지 못함(연결 실패).
     * 백그라운드 스레드에서 부른다.
     */
    static Boolean knows(String server, String token) {
        try {
            byte[] r = new byte[24];
            new java.security.SecureRandom().nextBytes(r);
            String nonce = hex(r);
            String tokenHash = sha256Hex(token);
            JSONObject body = new JSONObject().put("nonce", nonce).put("hint", sha256Hex(tokenHash).substring(0, 16));
            Net.Reply reply = Net.post("http://" + server + "/api/menuboard/devices/challenge", null, "application/json",
                    body.toString().getBytes(StandardCharsets.UTF_8), 5000);
            // 우리 서버가 "모른다"고 답한 404와, 이 주소가 아예 없는 옛 버전 서버의 404를 가른다(B-49).
            // 옛 서버는 증명을 못 하므로 자동 이동은 막고(null), 사람이 고른 주소면 report()가 기존 토큰으로 붙어 본다.
            if (reply.status == 404) return reply.body != null && reply.body.contains("이 TV를 모릅니다") ? Boolean.FALSE : null;
            if (reply.status == 400) return Boolean.FALSE;
            if (reply.status != 200) return null;
            String proof = new JSONObject(reply.body).optString("proof", "");
            javax.crypto.Mac mac = javax.crypto.Mac.getInstance("HmacSHA256");
            mac.init(new javax.crypto.spec.SecretKeySpec(tokenHash.getBytes(StandardCharsets.UTF_8), "HmacSHA256"));
            String want = hex(mac.doFinal(nonce.getBytes(StandardCharsets.UTF_8)));
            return java.security.MessageDigest.isEqual(want.getBytes(StandardCharsets.UTF_8),
                    proof.toLowerCase().getBytes(StandardCharsets.UTF_8));
        } catch (Exception e) {
            Log.w(TAG, "서버 확인 실패", e);
            return null;
        }
    }

    /** 서버에 확인 주소(/devices/challenge)가 있는지. 형식이 틀린 요청에 400이면 있다, 404면 옛 버전이다. */
    private static boolean hasChallenge(String server) {
        try {
            return Net.post("http://" + server + "/api/menuboard/devices/challenge", null, "application/json",
                    "{}".getBytes(StandardCharsets.UTF_8), 5000).status != 404;
        } catch (Exception e) {
            return true;
        }
    }

    /** 서버마다 받은 기기 토큰을 몇 개 보관한다(최근 4개). 키는 서버 주소. */
    private static void stash(SharedPreferences p, String server, String token) {
        if (server == null || token == null) return;
        try {
            JSONObject all = new JSONObject(p.getString("tokenStash", "{}"));
            all.put(server, token);
            while (all.length() > 4) all.remove(all.keys().next());
            p.edit().putString("tokenStash", all.toString()).apply();
        } catch (Exception ignored) {
        }
    }

    private static String stashed(SharedPreferences p, String server) {
        try {
            String t = new JSONObject(p.getString("tokenStash", "{}")).optString(server, "");
            return t.isEmpty() ? null : t;
        } catch (Exception e) {
            return null;
        }
    }

    static String sha256Hex(String s) throws Exception {
        return hex(java.security.MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
    }

    private static String hex(byte[] b) {
        StringBuilder sb = new StringBuilder(b.length * 2);
        for (byte x : b) sb.append(String.format("%02x", x & 0xff));
        return sb.toString();
    }

    // ponytail: 서버에 매장이 여럿이면(프랜차이즈 서버) 매장 번호를 함께 보내야 한다. 지금은 매장 하나인 서버만.
    private static String register(Context c, String server) {
        try {
            JSONObject body = new JSONObject().put("model", model()).put("version", Updater.installedName(c));
            Net.Reply r = Net.post("http://" + server + "/api/menuboard/devices/register", null, "application/json",
                    body.toString().getBytes(StandardCharsets.UTF_8), 5000);
            if (r.status != 200) return null;
            String token = new JSONObject(r.body).getString("token");
            // 등록 전에 쌓인 재시작·캡처 요청은 따르지 않도록 기준 번호를 지운다(-1 = 다음 보고 값을 기준으로)
            c.getSharedPreferences("board", Context.MODE_PRIVATE).edit()
                    .putString("deviceToken", token).putString("deviceServer", server)
                    .putInt("appliedRev", 0).putInt("restartRev", -1).putInt("shotRev", -1)
                    .putString("note", "").apply(); // 옛 서버에서 남은 안내는 새 등록 뒤 지운다(B-50)
            Log.i(TAG, "매장 서버에 TV로 등록했습니다");
            return token;
        } catch (Exception e) {
            return null;
        }
    }

    /** 화면 캡처를 올린다. 가로 1280 이하로 줄여 JPEG로 보낸다. */
    static boolean uploadShot(Context c, String server, Bitmap shot) {
        String token = c.getSharedPreferences("board", Context.MODE_PRIVATE).getString("deviceToken", null);
        if (token == null) return false;
        Bitmap b = shot;
        if (shot.getWidth() > 1280) {
            b = Bitmap.createScaledBitmap(shot, 1280, Math.max(1, shot.getHeight() * 1280 / shot.getWidth()), true);
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 75, out);
        if (b != shot) b.recycle();
        Net.Reply r = Net.post("http://" + server + "/api/menuboard/devices/shot", token, "image/jpeg", out.toByteArray(), 15000);
        return r.status == 200;
    }

    static String model() {
        return (Build.MANUFACTURER + " " + Build.MODEL + " / Android " + Build.VERSION.RELEASE).trim();
    }

    // ── A/S 연결(네트워크 ADB) ──
    // 일반 앱은 ADB를 켜고 끌 수 없다. 설치 bat이 adb로 WRITE_SECURE_SETTINGS 권한을 주면 그때부터 이 앱이
    // 평소에는 ADB를 꺼 두고(잠금), 관리 화면이나 USB 설정 파일로 연 시간 동안만 켠다.
    // 네트워크로 붙는 포트(보통 5555)는 보드 펌웨어 설정(persist.adb.tcp.port)을 따른다.

    /**
     * A/S 연결을 지금부터 seconds 초 동안 연다(0 = 바로 잠금).
     * 마감은 벽시계가 아니라 부팅 후 경과 시간과 부팅 횟수로 적는다. RTC 배터리가 없는 보드는 정전 뒤 시계가
     * 옛 날짜로 돌아가 지난 마감이 다시 '미래'가 될 수 있기 때문. 재부팅하면 연결은 잠긴다.
     */
    static void setAdbWindow(Context c, long seconds) {
        c.getSharedPreferences("board", Context.MODE_PRIVATE).edit()
                .putLong("adbUntilElapsed", android.os.SystemClock.elapsedRealtime() + seconds * 1000)
                .putInt("adbBoot", bootCount(c)).apply();
    }

    /** 남은 A/S 연결 시간(밀리초). 잠겨 있으면 0. */
    static long adbLeftMs(Context c) {
        SharedPreferences p = c.getSharedPreferences("board", Context.MODE_PRIVATE);
        if (p.getInt("adbBoot", -2) != bootCount(c)) return 0; // 다른 부팅에서 연 것
        long left = p.getLong("adbUntilElapsed", 0) - android.os.SystemClock.elapsedRealtime();
        return Math.max(0, Math.min(left, MAX_ADB_MINUTES * 60_000L)); // 부팅 구분이 틀려도 최대 60분까지만
    }

    /** 부팅 때(BootReceiver) A/S 연결 창을 지운다. 부팅 구분에 기대지 않고 재부팅하면 늘 잠긴다. */
    static void clearAdbWindow(Context c) {
        c.getSharedPreferences("board", Context.MODE_PRIVATE).edit().remove("adbUntilElapsed").remove("adbBoot").apply();
        setAdb(c, false);
    }

    /** 이번 부팅을 가리키는 숫자(부팅 횟수).
     *  시계로 대신하지 않는다: 시계 배터리 없는 보드는 정전 뒤 늘 같은 시각으로 켜져 '같은 부팅'으로 보일 수 있다.
     *  펌웨어가 부팅 횟수를 주지 않으면 앱 프로세스마다 다른 값을 써서, 앱이 다시 켜지면 잠긴다(안전한 쪽). */
    private static int bootCount(Context c) {
        int n = Settings.Global.getInt(c.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        if (n >= 0) return n;
        if (processBootId == 0) processBootId = 1000 + new java.util.Random().nextInt(1 << 30);
        return processBootId;
    }

    private static int processBootId;

    static boolean canAdb(Context c) {
        return c.checkPermission(Manifest.permission.WRITE_SECURE_SETTINGS, android.os.Process.myPid(),
                android.os.Process.myUid()) == PackageManager.PERMISSION_GRANTED;
    }

    /** 지금 ADB가 켜져 있는지. 알 수 없으면 null. */
    static Boolean adbOn(Context c) {
        try {
            return Settings.Global.getInt(c.getContentResolver(), Settings.Global.ADB_ENABLED) == 1;
        } catch (Settings.SettingNotFoundException e) {
            return null;
        }
    }

    /** 전원이 들어와 있는 동안 화면이 꺼지지 않게 한다(B-71). 설정 화면·설치 창이 떠 있거나 앱이 꺼져 있어도 TV가 검게 되지 않게.
     *  설치 bat이 준 WRITE_SECURE_SETTINGS 로 Global 설정을 쓴다. 권한이 없으면 아무것도 안 한다. */
    static void keepScreenOn(Context c) {
        if (!canAdb(c)) return;
        try {
            // 7 = 어댑터(1) | USB(2) | 무선 충전(4)
            if (Settings.Global.getInt(c.getContentResolver(), Settings.Global.STAY_ON_WHILE_PLUGGED_IN, 0) != 7)
                Settings.Global.putInt(c.getContentResolver(), Settings.Global.STAY_ON_WHILE_PLUGGED_IN, 7);
        } catch (SecurityException e) {
            Log.w(TAG, "화면 켜 두기 설정 실패", e);
        }
    }

    /** ADB를 켜거나 끈다. 권한이 없으면 아무것도 안 한다. */
    static void setAdb(Context c, boolean on) {
        if (!canAdb(c)) return;
        Boolean now = adbOn(c);
        if (now != null && now == on) return;
        ContentResolver cr = c.getContentResolver();
        try {
            Settings.Global.putInt(cr, Settings.Global.ADB_ENABLED, on ? 1 : 0);
            Settings.Global.putInt(cr, "adb_wifi_enabled", on ? 1 : 0); // 안드로이드 11+ 무선 디버깅
            Log.i(TAG, "A/S 연결(ADB) " + (on ? "열림" : "잠금"));
        } catch (SecurityException e) {
            Log.w(TAG, "ADB 설정 실패", e);
        }
    }
}
