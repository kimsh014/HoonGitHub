package com.menuboard.player;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Environment;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;

import java.io.File;
import java.io.FileInputStream;
import java.nio.charset.StandardCharsets;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 현장 비상용: USB 메모리 맨 위 폴더의 menuboard.txt 를 읽어 설정을 바꾼다. 서버에 못 붙어 원격 관리가 안 될 때 쓴다.
 * 같은 내용은 한 번만 적용한다(USB를 꽂아 둔 채 재부팅해도 다시 적용하지 않음).
 *
 * 파일 예 (메모장으로 만들고 UTF-8로 저장, # 뒤는 설명):
 *   server=192.168.0.10:8090
 *   screen=2
 *   zoom=120
 *   rotation=90       (0, 90, 180, 270)
 *   brightness=80     (10~100, -1 = 기본)
 *   as=60             (A/S 연결(네트워크 ADB)을 60분 열기, 최대 60, 0 = 바로 잠금)
 *   restart=yes       (적용 뒤 앱 다시 켜기)
 *
 * 안드로이드 11+ 에서 다른 앱이 만든 파일을 읽으려면 '모든 파일 접근' 권한이 있어야 한다(설치 bat이 허용).
 * 안드로이드 6~10 은 '저장공간 읽기' 권한(설치 bat이 허용), 5 는 설치할 때 바로 받는다.
 */
final class UsbConfig {
    static final String FILE = "menuboard.txt";

    private UsbConfig() {}

    /** 폴더 맨 위의 menuboard.txt. 윈도에서 확장자를 숨긴 채 이름을 붙여 생긴 menuboard.txt.txt 도 받는다(M-25). */
    private static File inDir(File dir) {
        File f = new File(dir, FILE);
        if (f.isFile()) return f;
        f = new File(dir, FILE + ".txt");
        return f.isFile() ? f : null;
    }

    /** 아는 설정 이름. 그 밖의 이름은 틀린 줄로 알린다. */
    static final java.util.List<String> KEYS = java.util.Arrays.asList("server", "screen", "zoom", "rotation", "brightness", "as", "restart");
    /** read()가 돌려주는 값에 섞어 넣는 표시. 파일의 키는 '#'으로 시작할 수 없다(# 뒤는 설명). */
    static final String LINE = "#line:", BAD = "#bad";

    /** 이 키들이 적힌 줄 번호. 예: "3·4줄". 없으면 "". */
    static String lines(Map<String, String> m, String... keys) {
        StringBuilder sb = new StringBuilder();
        for (String k : keys) {
            String n = m.get(LINE + k);
            if (n != null) sb.append(sb.length() > 0 ? "·" : "").append(n);
        }
        return sb.length() > 0 ? sb + "줄 " : "";
    }

    /** 꽂힌 USB에서 menuboard.txt 를 찾는다. 없으면 null. */
    static File find(Context c) {
        if (Build.VERSION.SDK_INT < 30) return findLegacy();
        StorageManager sm = (StorageManager) c.getSystemService(Context.STORAGE_SERVICE);
        if (sm == null) return null;
        for (StorageVolume v : sm.getStorageVolumes()) {
            if (!v.isRemovable() || !Environment.MEDIA_MOUNTED.equals(v.getState())) continue;
            File dir = v.getDirectory();
            if (dir == null) continue;
            File f = inDir(dir);
            if (f != null) return f;
        }
        return null;
    }

    /**
     * 안드로이드 5~10: 저장 장치 목록에서 USB 경로를 얻는 공개 함수가 없어(getDirectory 는 11+) 흔한 꽂는 위치를 뒤진다.
     * 보드마다 다르다: /storage/XXXX-XXXX (6+), /mnt/usb_storage/USB_DISK0/udisk0 (록칩 5), /storage/usbotg, /mnt/udisk 등.
     * 맨 위 폴더와 그 아래 두 단계까지만 본다. 내장 저장공간(emulated, self, sdcard0)은 건너뛴다.
     */
    // ponytail: 시험할 셋톱박스에서 USB가 다른 곳에 붙으면 ROOTS 에 그 경로를 더한다(adb shell mount 로 확인).
    private static final String[] ROOTS = {"/storage", "/mnt/usb_storage", "/mnt/media_rw", "/mnt/usbhost", "/mnt"};
    private static final String[] SKIP = {"emulated", "self", "sdcard0", "sdcard", "legacy", "asec", "obb", "secure", "runtime", "user", "shell", "expand", "appfuse", "pass_through", "installer", "androidwritable"};

    private static File findLegacy() {
        for (String root : ROOTS) {
            File f = search(new File(root), 0);
            if (f != null) return f;
        }
        return null;
    }

    private static File search(File dir, int depth) {
        File[] kids = dir.listFiles();
        if (kids == null) return null;
        for (File k : kids) {
            if (depth == 0 && java.util.Arrays.asList(SKIP).contains(k.getName())) continue;
            if (!k.isDirectory()) continue;
            File f = inDir(k);
            if (f == null) f = new File(k, FILE);
            if (f.isFile() && removable(k)) return f;
            if (depth < 2) {
                File deeper = search(k, depth + 1);
                if (deeper != null) return deeper;
            }
        }
        return null;
    }

    /** 꽂는 저장 장치인지. 내장 저장공간(예: /mnt/internal_sd)에 남은 menuboard.txt 는 읽지 않는다(점검표 R-4).
     *  안드로이드가 모르는 경로면 이름에 usb·udisk·otg 가 들어간 곳만 믿는다. */
    private static boolean removable(File dir) {
        try {
            return Environment.isExternalStorageRemovable(dir);
        } catch (RuntimeException e) {
            return dir.getPath().toLowerCase().matches(".*(usb|udisk|otg).*");
        }
    }

    static boolean canRead(Context c) {
        if (Build.VERSION.SDK_INT >= 30) return Environment.isExternalStorageManager();
        if (Build.VERSION.SDK_INT < 23) return true; // 설치할 때 받는다
        return c.checkPermission(Manifest.permission.READ_EXTERNAL_STORAGE, android.os.Process.myPid(),
                android.os.Process.myUid()) == PackageManager.PERMISSION_GRANTED;
    }

    /** key=value 줄을 읽는다. 키는 소문자로, # 뒤와 앞뒤 공백은 버린다. 32KB 넘는 파일은 읽지 않는다. */
    static Map<String, String> read(File f) throws Exception {
        if (f.length() > 32 * 1024) throw new IllegalArgumentException("파일이 너무 큽니다");
        byte[] buf = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) { // Files.readAllBytes 는 안드로이드 8+ 전용
            int off = 0;
            for (int n; off < buf.length && (n = in.read(buf, off, buf.length - off)) > 0; ) off += n;
        }
        String text = new String(buf, StandardCharsets.UTF_8);
        if (text.startsWith("﻿")) text = text.substring(1); // 메모장이 붙이는 BOM
        Map<String, String> m = new LinkedHashMap<>();
        java.util.List<String> bad = new java.util.ArrayList<>();
        String[] all = text.split("\r?\n");
        for (int i = 0; i < all.length; i++) {
            String line = all[i];
            int hash = line.indexOf('#');
            if (hash >= 0) line = line.substring(0, hash);
            if (line.trim().isEmpty()) continue;
            int eq = line.indexOf('=');
            String key = eq > 0 ? line.substring(0, eq).trim().toLowerCase() : "";
            if (eq <= 0 || !KEYS.contains(key)) {
                // 틀린 줄은 줄 번호와 함께 알린다(M-25). 예: "3줄(scren)"
                bad.add((i + 1) + "줄(" + (eq <= 0 ? "= 없음" : key) + ")");
                continue;
            }
            m.put(key, line.substring(eq + 1).trim());
            m.put(LINE + key, String.valueOf(i + 1));
        }
        if (!bad.isEmpty()) m.put(BAD, android.text.TextUtils.join(", ", bad));
        return m;
    }
}
