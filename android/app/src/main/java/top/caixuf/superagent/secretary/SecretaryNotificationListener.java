package top.caixuf.superagent.secretary;

import android.app.Notification;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * M10 通知监听（特殊权限，用户在系统设置手动开启，系统会二次警告）。
 * 隐私口径（与 JS PERMISSION_CATALOG.notification-listener 一致）：
 * - 默认只存计数元数据（包名/时间/类目），不存标题正文；
 * - 内容捕获默认关；开了也只存 allowlist 内 App 的标题/正文（截断）；
 * - 本 App 自己的通知、常驻通知（ongoing）不收；
 * - 上限 500 条、7 天滚动（JS ingest 再把关一次并脱敏）；
 * - 只存本机加密保险箱，永不上传。
 * 偏好由 JS 经 SecretaryPlugin.setNotificationPrefs 写进保险箱 prefs。
 */
public class SecretaryNotificationListener extends NotificationListenerService {
    private static final int MAX_STORED = 500;
    private static final long RETENTION_MS = 7L * 24 * 3600 * 1000;

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        try {
            if (sbn == null || sbn.isOngoing()) return;
            String pkg = sbn.getPackageName();
            if (pkg == null || pkg.equals(getPackageName())) return;
            Notification n = sbn.getNotification();
            if (n == null) return;

            // 事务式 RMW：与分享/插件并发不丢更新（SecretaryVault.update 持锁全程）
            SecretaryVault.update(this, vault -> {
                JSONObject prefs = vault.optJSONObject("prefs");
                boolean contentCapture = prefs != null && prefs.optBoolean("contentCapture", false);
                JSONArray allow = prefs == null ? null : prefs.optJSONArray("allowlist");
                boolean allowed = false;
                if (allow != null) {
                    for (int i = 0; i < allow.length(); i++) {
                        if (pkg.equals(allow.optString(i))) { allowed = true; break; }
                    }
                }
                JSONObject item = new JSONObject();
                item.put("key", sbn.getKey() + ":" + sbn.getPostTime());
                item.put("packageName", pkg);
                item.put("appLabel", appLabel(pkg));
                item.put("category", n.category == null ? "" : n.category);
                item.put("postedAt", sbn.getPostTime());
                if (contentCapture && allowed) {
                    Bundle extras = n.extras;
                    CharSequence title = extras == null ? null : extras.getCharSequence(Notification.EXTRA_TITLE);
                    CharSequence text = extras == null ? null : extras.getCharSequence(Notification.EXTRA_TEXT);
                    item.put("title", truncate(title, 120));
                    item.put("text", truncate(text, 300));
                }
                JSONArray list = vault.getJSONArray("notifications");
                long cutoff = System.currentTimeMillis() - RETENTION_MS;
                JSONArray kept = new JSONArray();
                for (int i = 0; i < list.length(); i++) {
                    JSONObject old = list.getJSONObject(i);
                    if (old.optLong("postedAt") >= cutoff
                            && !item.getString("key").equals(old.optString("key"))) kept.put(old);
                }
                kept.put(item);
                while (kept.length() > MAX_STORED) kept.remove(0);
                vault.put("notifications", kept);
            });
        } catch (Exception ignored) {
            // 监听回调绝不崩系统通知链；丢一条汇总可接受，JS 侧计数以 drain 为准
        }
    }

    private String appLabel(String pkg) {
        try {
            PackageManager pm = getPackageManager();
            ApplicationInfo ai = pm.getApplicationInfo(pkg, 0);
            return String.valueOf(pm.getApplicationLabel(ai));
        } catch (Exception e) {
            return pkg;
        }
    }

    private static String truncate(CharSequence s, int max) {
        if (s == null) return "";
        String str = s.toString();
        return str.length() > max ? str.substring(0, max) : str;
    }
}
