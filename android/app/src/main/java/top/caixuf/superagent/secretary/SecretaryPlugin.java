package top.caixuf.superagent.secretary;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.database.Cursor;
import android.location.Location;
import android.location.LocationManager;
import android.provider.CalendarContract;
import android.provider.Telephony;
import android.provider.Settings;
import android.speech.RecognizerIntent;
import android.speech.tts.TextToSpeech;

import androidx.activity.result.ActivityResult;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/**
 * M10 秘书原生桥（Capacitor 插件名 "Secretary"，JS: Capacitor.Plugins.Secretary）。
 *
 * 契约（与 src/modules/secretary.js 对齐）：
 *   capabilities() -> {sdk, vaultEncrypted, exactAlarm, notificationListenerEnabled,
 *                      speechRecognizerAvailable, geofenceEngine, ocr:'unavailable', ...}
 *   permissionStatus() -> {notifications|exact-alarm|microphone|camera|location|
 *                          location-background|notification-listener|boot: granted|denied}
 *   requestPermission({id}) -> {status: granted|denied|settings-opened}   // 逐项，一次一项
 *   scheduleReminders({reminders:[{id,title,note,fireAt,rule}]}) -> {scheduled, exact}
 *   cancelReminder({id})
 *   drainCaptures() -> {captures:[], notifications:[], geofenceEvents:[]}  // 只 peek 不清（两阶段）
 *   ackCaptures({nativeIds, notificationKeys}) -> {removed}  // JS 落盘确认后才清原生队列
 *   clearAllData() -> {verified, vaultCleared, attachmentsRemoved, remaining}  // 清痕 scope=all 原生段
 *   setNotificationPrefs({contentCapture, allowlist})
 *   recognizeSpeech({lang}) -> {text, engine:'android-recognizer-intent'}
 *   speak({text,lang,rate}) / stopSpeak()
 *   capturePhoto() -> {uri, mime, sizeBytes}   // 系统相机 Intent 委托；CAMERA 运行时权限点开启时申请
 *   ocrImage({uri}) -> reject secretary/ocr-unavailable（无离线引擎，接口预留，不假装）
 *   addGeofence({id,label,lat,lng,radiusM,trigger,title}) -> {status: active|pending-permission}
 *   removeGeofence({id})
 *   updateWidget({text}) / publishShortcuts()
 *
 * 注册：MainActivity.registerPlugin(SecretaryPlugin.class) —— 与 SecureStore 同归
 * 协调者/M8 线的 MainActivity（契约 §1），本文件不自注册，冲突已报协调者。
 * 无新第三方依赖：AlarmManager / LocationManager / RecognizerIntent / TTS 均为框架 API，
 * 离线 Maven 不受影响。WorkManager/Play Services/ML Kit 均未引入（理由见 JS 模块头注）。
 */
@CapacitorPlugin(name = "Secretary", permissions = {
        @Permission(alias = "notifications", strings = {Manifest.permission.POST_NOTIFICATIONS}),
        @Permission(alias = "microphone", strings = {Manifest.permission.RECORD_AUDIO}),
        @Permission(alias = "camera", strings = {Manifest.permission.CAMERA}),
        @Permission(alias = "location", strings = {
                Manifest.permission.ACCESS_FINE_LOCATION,
                Manifest.permission.ACCESS_COARSE_LOCATION}),
        @Permission(alias = "locationBackground", strings = {
                Manifest.permission.ACCESS_BACKGROUND_LOCATION}),
        @Permission(alias = "calendar", strings = {Manifest.permission.READ_CALENDAR}),
        @Permission(alias = "sms", strings = {Manifest.permission.READ_SMS}),
})
public class SecretaryPlugin extends Plugin {
    private TextToSpeech tts;
    private boolean ttsReady = false;
    private PluginCall pendingSpeak;
    private File pendingPhotoFile;
    // 深链事件透传（K线）：MainActivity onNewIntent 暂存目标 bot
    // 后经此发 careDeepLink 事件唤醒 JS 即时消费；App 前台已开
    // 时没有 visibilitychange，只暂存要等下次回前台才跳。暂存
    // 仍是真相源，事件丢失（JS 未装配）启动/回前台消费兜底。
    private static volatile SecretaryPlugin instance;

    public static void notifyCareDeepLink(String personaId) {
        SecretaryPlugin p = instance;
        if (p == null || personaId == null || personaId.isEmpty()) return;
        JSObject ev = new JSObject();
        ev.put("personaId", personaId);
        p.notifyListeners("careDeepLink", ev);
    }

    @Override
    public void load() {
        instance = this;
        SecretaryNotifications.ensureChannel(getContext());
        tts = new TextToSpeech(getContext(), status -> {
            ttsReady = status == TextToSpeech.SUCCESS;
            if (pendingSpeak != null) {
                PluginCall call = pendingSpeak;
                pendingSpeak = null;
                if (ttsReady) doSpeak(call);
                else call.reject("系统 TTS 初始化失败", "secretary/speech-unavailable");
            }
        });
    }

    @Override
    protected void handleOnDestroy() {
        if (instance == this) instance = null;
        if (tts != null) { tts.stop(); tts.shutdown(); }
        super.handleOnDestroy();
    }

    // ------------------------------------------------------------ 能力/权限
    @PluginMethod
    public void capabilities(PluginCall call) {
        JSObject r = new JSObject();
        r.put("sdk", Build.VERSION.SDK_INT);
        r.put("vaultEncrypted", SecretaryVault.isEncrypted());
        r.put("exactAlarm", SecretaryScheduler.canExact(getContext()));
        r.put("notificationListenerEnabled", listenerEnabled());
        r.put("speechRecognizerAvailable",
                RecognizerIntent.ACTION_RECOGNIZE_SPEECH != null
                        && new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH)
                        .resolveActivity(getContext().getPackageManager()) != null);
        r.put("geofenceEngine", "locationmanager-proximity");
        r.put("ocr", "unavailable");
        r.put("ocrNote", "无离线 OCR 引擎（未引入 ML Kit）；ocrImage 接口预留，调用显式 reject");
        r.put("widget", true);
        r.put("shortcuts", Build.VERSION.SDK_INT >= 25);
        call.resolve(r);
    }

    private boolean granted(String perm) {
        return ContextCompat.checkSelfPermission(getContext(), perm) == PackageManager.PERMISSION_GRANTED;
    }

    // 未申请(prompt,点开启弹系统框) vs 已拒绝(denied,去设置手动开)区分：
    // checkSelfPermission 两者同为 denied，靠 asked 标记+rationale 判。
    private String runtimeStatus(String id, String perm) {
        if (granted(perm)) return "granted";
        boolean asked = getContext().getSharedPreferences("sa_perm_asked", 0)
                .getBoolean(id, false);
        boolean rationale = getActivity() != null
                && androidx.core.app.ActivityCompat
                        .shouldShowRequestPermissionRationale(getActivity(), perm);
        return (asked && !rationale) ? "denied" : "prompt";
    }

    private void markAsked(String id) {
        getContext().getSharedPreferences("sa_perm_asked", 0)
                .edit().putBoolean(id, true).apply();
    }

    /** 通知真状态（R5 体验）：运行时权限 + App 通知总开关都要开，
     *  用户在系统里关掉总开关时不许再报 granted（Android <33 同理）。 */
    private boolean notificationsGranted() {
        boolean runtime = Build.VERSION.SDK_INT < 33
                || granted(Manifest.permission.POST_NOTIFICATIONS);
        return runtime
                && NotificationManagerCompat.from(getContext()).areNotificationsEnabled();
    }

    private boolean listenerEnabled() {
        return NotificationManagerCompat.getEnabledListenerPackages(getContext())
                .contains(getContext().getPackageName());
    }

    @PluginMethod
    public void permissionStatus(PluginCall call) {
        JSObject r = new JSObject();
        r.put("notifications", notificationsGranted() ? "granted" : "denied");
        r.put("exact-alarm", SecretaryScheduler.canExact(getContext()) ? "granted" : "denied");
        r.put("microphone", runtimeStatus("microphone", Manifest.permission.RECORD_AUDIO));
        r.put("camera", runtimeStatus("camera", Manifest.permission.CAMERA));
        boolean loc = granted(Manifest.permission.ACCESS_FINE_LOCATION)
                || granted(Manifest.permission.ACCESS_COARSE_LOCATION);
        r.put("location", loc ? "granted" : "denied");
        r.put("location-background", Build.VERSION.SDK_INT < 29 ? (loc ? "granted" : "denied")
                : granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION) ? "granted" : "denied");
        r.put("notification-listener", listenerEnabled() ? "granted" : "denied");
        r.put("calendar", runtimeStatus("calendar", Manifest.permission.READ_CALENDAR));
        r.put("sms", runtimeStatus("sms", Manifest.permission.READ_SMS));
        r.put("boot", "granted");
        call.resolve(r);
    }

    @PluginMethod
    public void requestPermission(PluginCall call) {
        String id = call.getString("id", "");
        switch (id) {
            case "exact-alarm": {
                if (SecretaryScheduler.canExact(getContext())) { resolveStatus(call, "granted"); return; }
                if (Build.VERSION.SDK_INT >= 31) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM,
                            Uri.parse("package:" + getContext().getPackageName()));
                    getActivity().startActivity(i);
                    resolveStatus(call, "settings-opened");
                } else resolveStatus(call, "granted");
                return;
            }
            case "notification-listener": {
                if (listenerEnabled()) { resolveStatus(call, "granted"); return; }
                getActivity().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
                resolveStatus(call, "settings-opened");
                return;
            }
            case "notifications":
                if (Build.VERSION.SDK_INT < 33) {
                    resolveStatus(call, notificationsGranted() ? "granted" : "denied");
                    return;
                }
                requestPermissionForAlias("notifications", call, "permissionCallback");
                return;
            case "microphone":
                markAsked("microphone");
                requestPermissionForAlias("microphone", call, "permissionCallback"); return;
            case "camera":
                markAsked("camera");
                requestPermissionForAlias("camera", call, "permissionCallback"); return;
            case "location":
                requestPermissionForAlias("location", call, "permissionCallback"); return;
            case "location-background":
                if (Build.VERSION.SDK_INT < 29) { resolveStatus(call, "granted"); return; }
                requestPermissionForAlias("locationBackground", call, "permissionCallback"); return;
            case "calendar":
                markAsked("calendar");
                requestPermissionForAlias("calendar", call, "permissionCallback"); return;
            case "sms":
                markAsked("sms");
                requestPermissionForAlias("sms", call, "permissionCallback"); return;
            case "boot":
                resolveStatus(call, "granted"); return;
            default:
                call.reject("未知权限: " + id, "secretary/invalid-input");
        }
    }

    /** 拒绝后跳本 App 系统设置页手动开启（运行时权限被永久拒绝时弹窗不再出现）。 */
    @PluginMethod
    public void openAppSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(i);
        resolveStatus(call, "settings-opened");
    }

    @PermissionCallback
    private void permissionCallback(PluginCall call) {
        // 以系统实际状态为准，不信回调参数拼凑
        String id = call.getString("id", "");
        JSObject status = new JSObject();
        // 复用 permissionStatus 的判定口径
        boolean ok;
        switch (id) {
            case "notifications": ok = notificationsGranted(); break;
            case "location": ok = granted(Manifest.permission.ACCESS_FINE_LOCATION)
                    || granted(Manifest.permission.ACCESS_COARSE_LOCATION); break;
            case "location-background":
                ok = granted(Manifest.permission.ACCESS_BACKGROUND_LOCATION); break;
            case "microphone": ok = granted(Manifest.permission.RECORD_AUDIO); break;
            case "camera": ok = granted(Manifest.permission.CAMERA); break;
            case "calendar": ok = granted(Manifest.permission.READ_CALENDAR); break;
            case "sms": ok = granted(Manifest.permission.READ_SMS); break;
            default: ok = false;
        }
        status.put("status", ok ? "granted" : "denied");
        call.resolve(status);
    }

    private void resolveStatus(PluginCall call, String status) {
        JSObject r = new JSObject();
        r.put("status", status);
        call.resolve(r);
    }

    // ------------------------------------------------------------ 提醒闹钟
    @PluginMethod
    public void scheduleReminders(PluginCall call) {
        try {
            JSONArray remindersIn = call.getArray("reminders");
            final JSONArray reminders = remindersIn == null ? new JSONArray() : remindersIn;
            JSONObject[] resBox = new JSONObject[1];
            SecretaryVault.update(getContext(), vault -> {
                JSONArray old = vault.getJSONArray("alarms");
                // 取消已被 JS 删除的旧闹钟，避免幽灵提醒
                java.util.Set<String> newIds = new java.util.HashSet<>();
                for (int i = 0; i < reminders.length(); i++) {
                    newIds.add(reminders.getJSONObject(i).optString("id"));
                }
                for (int i = 0; i < old.length(); i++) {
                    JSONObject a = old.getJSONObject(i);
                    if (!newIds.contains(a.optString("id"))) SecretaryScheduler.cancel(getContext(), a);
                }
                resBox[0] = SecretaryScheduler.rescheduleAll(getContext(), reminders);
                vault.put("alarms", reminders);
            });
            // 全量对账后写 complete id 索引并解除旧存量未证实标记
            java.util.List<String> ids = new java.util.ArrayList<>();
            for (int i = 0; i < reminders.length(); i++) {
                ids.add(reminders.getJSONObject(i).optString("id"));
            }
            SecretaryVault.writeIdIndex(getContext(), "secretary_alarm_ids.txt", ids, true);
            SecretaryVault.markAlarmsUnverified(getContext(), false);
            JSONObject res = resBox[0];
            JSObject r = new JSObject();
            r.put("scheduled", res.optInt("scheduled"));
            r.put("exact", res.optBoolean("exact"));
            r.put("mode", res.optBoolean("exact") ? "native-exact" : "native-inexact");
            call.resolve(r);
        } catch (Exception e) {
            call.reject("scheduleReminders 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @PluginMethod
    public void cancelReminder(PluginCall call) {
        try {
            String id = call.getString("id", "");
            SecretaryVault.update(getContext(), vault -> {
                JSONArray alarms = vault.getJSONArray("alarms");
                JSONArray kept = new JSONArray();
                for (int i = 0; i < alarms.length(); i++) {
                    JSONObject a = alarms.getJSONObject(i);
                    if (id.equals(a.optString("id"))) SecretaryScheduler.cancel(getContext(), a);
                    else kept.put(a);
                }
                vault.put("alarms", kept);
            });
            SecretaryNotifications.cancel(getContext(), id);
            call.resolve();
        } catch (Exception e) {
            call.reject("cancelReminder 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    // ------------------------------------------------------------ 捕获 drain / 偏好
    @PluginMethod
    public void drainCaptures(PluginCall call) {
        try {
            // 两阶段第一阶段：只 peek 不清。JS 入账落盘确认后调 ackCaptures
            // 才清队列；JS 崩溃/落盘失败时捕获保留，下次 drain 以 nativeId 去重。
            JSONObject vault = SecretaryVault.load(getContext());
            JSONArray captures = vault.getJSONArray("captures");
            JSArray outCaptures = new JSArray();
            JSArray geoEvents = new JSArray();
            for (int i = 0; i < captures.length(); i++) {
                JSONObject c = captures.getJSONObject(i);
                if ("geofence-event".equals(c.optString("kind"))) geoEvents.put(c);
                else outCaptures.put(c);
            }
            JSArray notifications = new JSArray();
            JSONArray stored = vault.getJSONArray("notifications");
            for (int i = 0; i < stored.length(); i++) notifications.put(stored.getJSONObject(i));
            JSObject r = new JSObject();
            r.put("captures", outCaptures);
            r.put("notifications", notifications);
            r.put("geofenceEvents", geoEvents);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("drainCaptures 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    /** 两阶段第二阶段：JS 已落盘确认，按 nativeId / 通知 key 清原生队列。 */
    @PluginMethod
    public void ackCaptures(PluginCall call) {
        try {
            java.util.Set<String> ids = new java.util.HashSet<>();
            JSONArray idArr = call.getArray("nativeIds");
            if (idArr != null) for (int i = 0; i < idArr.length(); i++) ids.add(idArr.optString(i));
            java.util.Set<String> keys = new java.util.HashSet<>();
            JSONArray keyArr = call.getArray("notificationKeys");
            if (keyArr != null) for (int i = 0; i < keyArr.length(); i++) keys.add(keyArr.optString(i));
            int[] removed = {0};
            SecretaryVault.update(getContext(), vault -> {
                JSONArray captures = vault.getJSONArray("captures");
                JSONArray keptC = new JSONArray();
                for (int i = 0; i < captures.length(); i++) {
                    JSONObject c = captures.getJSONObject(i);
                    if (ids.contains(c.optString("nativeId"))) removed[0]++;
                    else keptC.put(c);
                }
                vault.put("captures", keptC);
                JSONArray notifs = vault.getJSONArray("notifications");
                JSONArray keptN = new JSONArray();
                for (int i = 0; i < notifs.length(); i++) {
                    JSONObject n = notifs.getJSONObject(i);
                    if (keys.contains(n.optString("key"))) removed[0]++;
                    else keptN.put(n);
                }
                vault.put("notifications", keptN);
            });
            JSObject r = new JSObject();
            r.put("removed", removed[0]);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("ackCaptures 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    /**
     * 清痕 scope=all 原生段（R3 P0 账目补全）：取消全部闹钟/围栏
     * （保险箱读不出时凭 id 索引盲取消，无 complete 索引计
     * remaining 并置未证实标记）、cancelAll 已发布通知、刷新小组件
     * 为空、删保险箱 + 附件（递归）+ 拍照 cache，复扫计数回 JS。
     * verified 只在 remaining==0 且四项取消/刷新全证实时为 true，
     * 任一未证实 verified=false，账实相符才报清净。
     */
    @PluginMethod
    public void clearAllData(PluginCall call) {
        try {
            android.content.Context ctx = getContext();
            boolean alarmsCancelled = true;
            boolean geofencesCancelled = true;
            int unverified = 0;
            java.util.Set<String> alarmIds = new java.util.HashSet<>();
            java.util.Set<String> fenceIds = new java.util.HashSet<>();
            boolean vaultReadable = true;
            try {
                JSONObject vault = SecretaryVault.load(ctx);
                JSONArray alarms = vault.getJSONArray("alarms");
                for (int i = 0; i < alarms.length(); i++) {
                    alarmIds.add(alarms.getJSONObject(i).optString("id"));
                }
                JSONArray fences = vault.getJSONArray("geofences");
                for (int i = 0; i < fences.length(); i++) {
                    fenceIds.add(fences.getJSONObject(i).optString("id"));
                }
            } catch (Exception e) {
                vaultReadable = false;
            }
            if (!vaultReadable) {
                // 保险箱读不出：凭 id 索引盲取消；索引缺失/partial
                // 无法证明无存量闹钟/围栏，计 remaining 不假报。
                Object[] alarmIndex = SecretaryVault.readIdIndex(ctx, "secretary_alarm_ids.txt");
                if (alarmIndex != null) {
                    alarmIds.addAll((java.util.List<String>) alarmIndex[1]);
                    if (!(Boolean) alarmIndex[0]) {
                        alarmsCancelled = false;
                        unverified++;
                        SecretaryVault.markAlarmsUnverified(ctx, true);
                    }
                } else {
                    alarmsCancelled = false;
                    unverified++;
                    SecretaryVault.markAlarmsUnverified(ctx, true);
                }
                Object[] fenceIndex = SecretaryVault.readIdIndex(ctx, "secretary_geofence_ids.txt");
                if (fenceIndex != null) {
                    fenceIds.addAll((java.util.List<String>) fenceIndex[1]);
                    if (!(Boolean) fenceIndex[0]) {
                        geofencesCancelled = false;
                        unverified++;
                    }
                } else {
                    geofencesCancelled = false;
                    unverified++;
                }
            } else if (SecretaryVault.alarmsUnverified(ctx)) {
                // 旧版存量闹钟曾未证实且保险箱已空：未知闹钟可能仍
                // 挂载（接收器会抑制触发），JS 全量对账前持续计账。
                alarmsCancelled = false;
                unverified++;
            }
            for (String id : alarmIds) {
                if (!SecretaryScheduler.cancelById(ctx, id)) {
                    alarmsCancelled = false;
                    unverified++;
                }
            }
            for (String id : fenceIds) {
                if (!GeofenceReceiver.disarm(ctx, id)) {
                    geofencesCancelled = false;
                    unverified++;
                }
            }
            boolean notificationsCancelled = SecretaryNotifications.cancelAll(ctx);
            if (!notificationsCancelled) unverified++;
            boolean widgetRefreshed = SecretaryWidgetProvider.refreshAll(ctx, "");
            if (!widgetRefreshed) unverified++;
            int[] res = SecretaryVault.clearAll(ctx);
            SecretaryVault.deleteIdIndex(ctx, "secretary_alarm_ids.txt");
            SecretaryVault.deleteIdIndex(ctx, "secretary_geofence_ids.txt");
            int remaining = res[1] + unverified;
            JSObject r = new JSObject();
            r.put("attachmentsRemoved", res[0]);
            r.put("remaining", remaining);
            r.put("vaultCleared", res[1] == 0);
            r.put("alarmsCancelled", alarmsCancelled);
            r.put("geofencesCancelled", geofencesCancelled);
            r.put("notificationsCancelled", notificationsCancelled);
            r.put("widgetRefreshed", widgetRefreshed);
            r.put("verified", remaining == 0 && alarmsCancelled && geofencesCancelled
                    && notificationsCancelled && widgetRefreshed);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("clearAllData 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @PluginMethod
    public void setNotificationPrefs(PluginCall call) {
        try {
            SecretaryVault.update(getContext(), vault -> {
                JSONObject prefs = new JSONObject();
                prefs.put("contentCapture", Boolean.TRUE.equals(call.getBoolean("contentCapture", false)));
                JSONArray allow = call.getArray("allowlist");
                prefs.put("allowlist", allow == null ? new JSONArray() : allow);
                vault.put("prefs", prefs);
            });
            call.resolve();
        } catch (Exception e) {
            call.reject("setNotificationPrefs 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    /** 主动关怀投递（P0-③）：JS 闸门全过才调这里；无通知权限明说 posted=false，不假成功。 */
    @PluginMethod
    public void postCare(PluginCall call) {
        try {
            String id = call.getString("id", "care");
            String title = call.getString("title", "");
            String body = call.getString("body", "");
            if (body == null || body.isEmpty()) {
                call.reject("postCare 需要 body", "secretary/invalid");
                return;
            }
            boolean allowed = android.os.Build.VERSION.SDK_INT < 33
                    || granted(android.Manifest.permission.POST_NOTIFICATIONS);
            com.getcapacitor.JSObject r = new com.getcapacitor.JSObject();
            r.put("posted", allowed);
            if (allowed) SecretaryNotifications.postCare(getContext(), id, title, body,
                    call.getString("personaId", null));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("postCare 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    /** 主动关怀预约（P0-③）：AlarmManager 一次性闹钟，App 被杀到点也发；fireAt<=0 取消。 */
    @PluginMethod
    public void scheduleCare(PluginCall call) {
        try {
            long fireAt = call.getLong("fireAt", 0L);
            android.content.Context ctx = getContext();
            android.content.Intent i = new android.content.Intent(ctx, CareReceiver.class)
                    .setAction(CareReceiver.ACTION_CARE)
                    .putExtra(CareReceiver.EXTRA_ID, call.getString("id", "care"))
                    .putExtra(CareReceiver.EXTRA_TITLE, call.getString("title", ""))
                    .putExtra(CareReceiver.EXTRA_BODY, call.getString("body", ""))
                    .putExtra(CareReceiver.EXTRA_PERSONA_ID, call.getString("personaId", ""));
            int flags = android.app.PendingIntent.FLAG_UPDATE_CURRENT
                    | (android.os.Build.VERSION.SDK_INT >= 23
                        ? android.app.PendingIntent.FLAG_IMMUTABLE : 0);
            android.app.PendingIntent pi = android.app.PendingIntent.getBroadcast(
                    ctx, 0xCA3E, i, flags);
            android.app.AlarmManager am = (android.app.AlarmManager)
                    ctx.getSystemService(android.content.Context.ALARM_SERVICE);
            com.getcapacitor.JSObject r = new com.getcapacitor.JSObject();
            if (am == null) { r.put("scheduled", false); call.resolve(r); return; }
            if (fireAt <= 0) {
                am.cancel(pi);
                r.put("scheduled", false);
                r.put("cancelled", true);
            } else {
                // 关怀不抢精确闹钟权限：非精确 + Doze 允许，迟几分钟无妨
                if (android.os.Build.VERSION.SDK_INT >= 23) {
                    am.setAndAllowWhileIdle(android.app.AlarmManager.RTC_WAKEUP, fireAt, pi);
                } else {
                    am.set(android.app.AlarmManager.RTC_WAKEUP, fireAt, pi);
                }
                r.put("scheduled", true);
                r.put("fireAt", fireAt);
            }
            call.resolve(r);
        } catch (Exception e) {
            call.reject("scheduleCare 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    /** 通知深链消费：点主动通知进 App 后 JS 回前台取一次目标 bot，
     *  直达对应聊天并清未读角标；无待消费目标回 personaId=null。 */
    @PluginMethod
    public void consumeCareTarget(PluginCall call) {
        com.getcapacitor.JSObject r = new com.getcapacitor.JSObject();
        String personaId = SecretaryNotifications.consumePendingPersona();
        if (personaId == null) r.put("personaId", org.json.JSONObject.NULL);
        else r.put("personaId", personaId);
        call.resolve(r);
    }

    // ------------------------------------------------------------ 语音
    @PluginMethod
    public void recognizeSpeech(PluginCall call) {
        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, call.getString("lang", "zh-CN"));
        i.putExtra(RecognizerIntent.EXTRA_PROMPT, "说吧，我记着");
        // 离线优先（R5 P1 E3）：无条件设置，不靠 JS 传参自觉。
        // 这是偏好非保证——无离线语音包时系统服务仍可能联网，
        // 私密模式的硬闸在 JS 层 secretary.assertSpeechAllowed
        // （私密开/未知直接拒绝，根本不调到这里）。
        i.putExtra(RecognizerIntent.EXTRA_PREFER_OFFLINE, true);
        if (i.resolveActivity(getContext().getPackageManager()) == null) {
            call.reject("系统无语音识别服务", "secretary/speech-unavailable");
            return;
        }
        startActivityForResult(call, i, "speechCallback");
    }

    @ActivityCallback
    private void speechCallback(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK || result.getData() == null) {
            call.reject("语音识别取消或无结果", "secretary/speech-unavailable");
            return;
        }
        ArrayList<String> texts = result.getData()
                .getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS);
        if (texts == null || texts.isEmpty()) {
            call.reject("语音识别没听清", "secretary/speech-unavailable");
            return;
        }
        JSObject r = new JSObject();
        r.put("text", texts.get(0));
        r.put("engine", "android-recognizer-intent");
        call.resolve(r);
    }

    @PluginMethod
    public void speak(PluginCall call) {
        if (tts == null) { call.reject("TTS 未初始化", "secretary/speech-unavailable"); return; }
        if (!ttsReady) { pendingSpeak = call; return; } // 初始化完成回调里续播，不假装已播
        doSpeak(call);
    }

    private void doSpeak(PluginCall call) {
        String text = call.getString("text", "");
        String lang = call.getString("lang", "zh-CN");
        tts.setLanguage(Locale.forLanguageTag(lang));
        Double rate = call.getDouble("rate", 1.0);
        tts.setSpeechRate(rate == null ? 1.0f : rate.floatValue());
        int rc = tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "secretary-speak");
        if (rc == TextToSpeech.ERROR) {
            call.reject("TTS 播报失败", "secretary/speech-unavailable");
            return;
        }
        JSObject r = new JSObject();
        r.put("spoken", true);
        r.put("engine", "android-tts");
        call.resolve(r);
    }

    @PluginMethod
    public void stopSpeak(PluginCall call) {
        if (tts != null) tts.stop();
        call.resolve();
    }

    // ------------------------------------------------------------ 拍照 / OCR
    @PluginMethod
    public void capturePhoto(PluginCall call) {
        try {
            File dir = new File(getContext().getCacheDir(), "secretary-photos");
            //noinspection ResultOfMethodCallIgnored
            dir.mkdirs();
            pendingPhotoFile = new File(dir, SecretaryVault.newId("cam") + ".jpg");
            Uri uri = FileProvider.getUriForFile(getContext(),
                    getContext().getPackageName() + ".fileprovider", pendingPhotoFile);
            Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
            i.putExtra(MediaStore.EXTRA_OUTPUT, uri);
            i.addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            if (i.resolveActivity(getContext().getPackageManager()) == null) {
                call.reject("系统无相机应用", "secretary/native-unavailable");
                return;
            }
            startActivityForResult(call, i, "photoCallback");
        } catch (Exception e) {
            call.reject("capturePhoto 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @ActivityCallback
    private void photoCallback(PluginCall call, ActivityResult result) {
        if (result.getResultCode() != Activity.RESULT_OK
                || pendingPhotoFile == null || !pendingPhotoFile.exists()
                || pendingPhotoFile.length() == 0) {
            call.reject("拍照取消或无照片", "secretary/native-unavailable");
            return;
        }
        try {
            // cache 可能被系统清，复制进私有附件目录长期保存
            File dst = new File(SecretaryVault.attachmentDir(getContext()),
                    SecretaryVault.newId("img") + ".jpg");
            try (FileInputStream in = new FileInputStream(pendingPhotoFile);
                 FileOutputStream out = new FileOutputStream(dst)) {
                byte[] buf = new byte[64 * 1024];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
            }
            //noinspection ResultOfMethodCallIgnored
            pendingPhotoFile.delete();
            JSObject r = new JSObject();
            r.put("uri", "file://" + dst.getAbsolutePath());
            r.put("mime", "image/jpeg");
            r.put("sizeBytes", dst.length());
            call.resolve(r);
        } catch (Exception e) {
            call.reject("照片保存失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @PluginMethod
    public void ocrImage(PluginCall call) {
        // 接口预留：本机无离线 OCR 引擎（ML Kit 需新增依赖且离线仓未预取），
        // 显式 reject，JS 层 ocrStatus='unavailable'，绝不编造识别文本。
        call.reject("OCR 不可用：本机无离线引擎，待主机/视觉模型 adapter",
                "secretary/ocr-unavailable");
    }

    // ------------------------------------------------------------ 围栏
    @PluginMethod
    public void addGeofence(PluginCall call) {
        try {
            JSONObject fence = new JSONObject();
            fence.put("id", call.getString("id", ""));
            fence.put("label", call.getString("label", ""));
            fence.put("lat", call.getDouble("lat", 0.0));
            fence.put("lng", call.getDouble("lng", 0.0));
            fence.put("radiusM", call.getDouble("radiusM", 200.0));
            fence.put("trigger", call.getString("trigger", "enter"));
            fence.put("title", call.getString("title", ""));
            java.util.List<String> fenceIds = new java.util.ArrayList<>();
            SecretaryVault.update(getContext(), vault -> {
                JSONArray fences = vault.getJSONArray("geofences");
                JSONArray kept = new JSONArray();
                for (int i = 0; i < fences.length(); i++) {
                    JSONObject f = fences.getJSONObject(i);
                    if (!fence.getString("id").equals(f.optString("id"))) {
                        kept.put(f);
                        fenceIds.add(f.optString("id"));
                    }
                }
                kept.put(fence);
                fenceIds.add(fence.optString("id"));
                vault.put("geofences", kept);
            });
            // 索引源自保险箱全量列表（刚读改写成功）= complete
            SecretaryVault.writeIdIndex(getContext(), "secretary_geofence_ids.txt",
                    fenceIds, true);
            JSObject r = new JSObject();
            r.put("status", GeofenceReceiver.arm(getContext(), fence));
            call.resolve(r);
        } catch (Exception e) {
            call.reject("addGeofence 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @PluginMethod
    public void removeGeofence(PluginCall call) {
        try {
            String id = call.getString("id", "");
            GeofenceReceiver.disarm(getContext(), id);
            SecretaryVault.update(getContext(), vault -> {
                JSONArray fences = vault.getJSONArray("geofences");
                JSONArray kept = new JSONArray();
                for (int i = 0; i < fences.length(); i++) {
                    JSONObject f = fences.getJSONObject(i);
                    if (!id.equals(f.optString("id"))) kept.put(f);
                }
                vault.put("geofences", kept);
            });
            Object[] fenceIndex = SecretaryVault.readIdIndex(getContext(), "secretary_geofence_ids.txt");
            if (fenceIndex != null) {
                java.util.List<String> fenceIds = new java.util.ArrayList<>(
                        (java.util.List<String>) fenceIndex[1]);
                fenceIds.remove(id);
                SecretaryVault.writeIdIndex(getContext(), "secretary_geofence_ids.txt",
                        fenceIds, (Boolean) fenceIndex[0]);
            }
            call.resolve();
        } catch (Exception e) {
            call.reject("removeGeofence 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    // ------------------------------------------------------------ 小组件 / 快捷方式
    @PluginMethod
    public void updateWidget(PluginCall call) {
        try {
            String text = call.getString("text", "");
            SecretaryVault.update(getContext(), vault -> vault.put("widgetText", text));
            SecretaryWidgetProvider.refreshAll(getContext(), text);
            call.resolve();
        } catch (Exception e) {
            call.reject("updateWidget 失败: " + e.getMessage(), "secretary/native-unavailable", e);
        }
    }

    @PluginMethod
    public void publishShortcuts(PluginCall call) {
        if (Build.VERSION.SDK_INT < 25) {
            call.reject("动态快捷方式需 Android 7.1+", "secretary/native-unavailable");
            return;
        }
        ShortcutManager sm = getContext().getSystemService(ShortcutManager.class);
        if (sm == null) { call.reject("无 ShortcutManager", "secretary/native-unavailable"); return; }
        List<ShortcutInfo> list = new ArrayList<>();
        String[][] defs = {
                {"capture", "记一句"}, {"voice", "语音记"}, {"photo", "拍照记事"}, {"today", "今日提醒"},
        };
        for (String[] d : defs) {
            Intent i = new Intent(getContext(), SecretaryActionActivity.class)
                    .setAction(SecretaryActionActivity.ACTION_PREFIX + d[0])
                    .putExtra(SecretaryActionActivity.EXTRA_ACTION, d[0]);
            list.add(new ShortcutInfo.Builder(getContext(), "secretary-" + d[0])
                    .setShortLabel(d[1])
                    .setLongLabel("秘书：" + d[1])
                    .setIcon(Icon.createWithResource(getContext(),
                            android.R.drawable.ic_dialog_info))
                    .setIntent(i)
                    .build());
        }
        sm.setDynamicShortcuts(list);
        JSObject r = new JSObject();
        r.put("published", list.size());
        call.resolve(r);
    }

    // ------------------------------------------------------------ 本地情境信号源
    // 日历/短信只读本地、只回 JS 本地分类；无权限明说 denied 不编造。
    @PluginMethod
    public void readCalendar(PluginCall call) {
        JSObject r = new JSObject();
        if (!granted(Manifest.permission.READ_CALENDAR)) {
            r.put("status", "denied"); r.put("events", new JSArray()); call.resolve(r); return;
        }
        long nowMs = System.currentTimeMillis();
        long from = Math.max(nowMs - 3600L * 1000,
                call.getLong("fromMs", nowMs));
        long to = Math.min(from + 36L * 3600 * 1000,
                call.getLong("toMs", from + 36L * 3600 * 1000));
        int limit = Math.min(100, Math.max(1, call.getInt("limit", 50)));
        Uri uri = CalendarContract.Instances.CONTENT_URI.buildUpon()
                .appendPath(String.valueOf(from)).appendPath(String.valueOf(to)).build();
        String[] proj = {CalendarContract.Instances.EVENT_ID, CalendarContract.Instances.TITLE,
                CalendarContract.Instances.BEGIN, CalendarContract.Instances.END,
                CalendarContract.Instances.ALL_DAY, CalendarContract.Instances.EVENT_LOCATION};
        JSArray events = new JSArray();
        try (Cursor c = getContext().getContentResolver().query(uri, proj, null, null,
                CalendarContract.Instances.BEGIN + " ASC")) {
            while (c != null && c.moveToNext() && events.length() < limit) {
                JSObject e = new JSObject();
                e.put("id", c.getLong(0));
                e.put("title", c.isNull(1) ? "" : c.getString(1));
                e.put("begin", c.getLong(2));
                e.put("end", c.getLong(3));
                e.put("allDay", c.getInt(4) != 0);
                e.put("location", c.isNull(5) ? "" : c.getString(5));
                events.put(e);
            }
        } catch (Exception e) {
            r.put("status", "unavailable"); r.put("events", new JSArray()); call.resolve(r); return;
        }
        r.put("status", "ok"); r.put("events", events); call.resolve(r);
    }

    @PluginMethod
    public void readSmsDigest(PluginCall call) {
        JSObject r = new JSObject();
        if (!granted(Manifest.permission.READ_SMS)) {
            r.put("status", "denied"); r.put("messages", new JSArray()); call.resolve(r); return;
        }
        long since = Math.max(System.currentTimeMillis() - 24L * 3600 * 1000,
                call.getLong("sinceMs", System.currentTimeMillis() - 24L * 3600 * 1000));
        int limit = Math.min(100, Math.max(1, call.getInt("limit", 50)));
        String[] proj = {Telephony.Sms.ADDRESS, Telephony.Sms.BODY,
                Telephony.Sms.DATE, Telephony.Sms.READ};
        JSArray messages = new JSArray();
        try (Cursor c = getContext().getContentResolver().query(
                Telephony.Sms.Inbox.CONTENT_URI, proj,
                Telephony.Sms.DATE + " >= ?", new String[]{String.valueOf(since)},
                Telephony.Sms.DATE + " DESC")) {
            while (c != null && c.moveToNext() && messages.length() < limit) {
                JSObject m = new JSObject();
                m.put("sender", c.isNull(0) ? "" : c.getString(0));
                // 正文只回本地 JS 分类计数，JS 侧不落盘、不进模型上下文
                m.put("body", c.isNull(1) ? "" : c.getString(1));
                m.put("at", c.getLong(2));
                m.put("read", c.getInt(3) != 0);
                messages.put(m);
            }
        } catch (Exception e) {
            r.put("status", "unavailable"); r.put("messages", new JSArray()); call.resolve(r); return;
        }
        r.put("status", "ok"); r.put("messages", messages); call.resolve(r);
    }

    /** 粗位置：坐标在原生侧先粗化到 2 位小数（≈1km）再回 JS，查天气足够。 */
    @PluginMethod
    public void getCoarseLocation(PluginCall call) {
        JSObject r = new JSObject();
        boolean loc = granted(Manifest.permission.ACCESS_FINE_LOCATION)
                || granted(Manifest.permission.ACCESS_COARSE_LOCATION);
        if (!loc) { r.put("status", "denied"); call.resolve(r); return; }
        try {
            LocationManager lm = (LocationManager) getContext()
                    .getSystemService(android.content.Context.LOCATION_SERVICE);
            Location best = null;
            if (lm != null) {
                for (String provider : lm.getProviders(true)) {
                    try {
                        Location l = lm.getLastKnownLocation(provider);
                        if (l != null && (best == null || l.getTime() > best.getTime())) best = l;
                    } catch (SecurityException ignored) { }
                }
            }
            // 新鲜度契约：>2 小时的旧坐标明说 unavailable，不自信报错城市
            if (best == null || System.currentTimeMillis() - best.getTime() > 2L * 3600 * 1000) {
                r.put("status", "unavailable"); call.resolve(r); return;
            }
            r.put("status", "ok");
            r.put("lat", Math.round(best.getLatitude() * 100.0) / 100.0);
            r.put("lng", Math.round(best.getLongitude() * 100.0) / 100.0);
            r.put("at", best.getTime());
            call.resolve(r);
        } catch (Exception e) {
            r.put("status", "unavailable"); call.resolve(r);
        }
    }
}
