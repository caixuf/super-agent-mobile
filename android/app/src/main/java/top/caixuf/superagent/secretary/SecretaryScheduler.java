package top.caixuf.superagent.secretary;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Calendar;

/**
 * M10 闹钟调度：AlarmManager 精确/非精确降级 + 重复规则的原生下一期计算
 * （App 被杀时接收器靠它续排，口径与 JS nextOccurrence 一致：本地时区、严格大于）。
 * 不引入 WorkManager 依赖（离线 Maven 未预取）；AlarmManager 对提醒语义更准。
 */
public final class SecretaryScheduler {
    private SecretaryScheduler() {}

    public static boolean canExact(Context ctx) {
        if (Build.VERSION.SDK_INT < 31) return true;
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        return am != null && am.canScheduleExactAlarms();
    }

    private static PendingIntent fireIntent(Context ctx, JSONObject alarm) {
        Intent i = new Intent(ctx, ReminderReceiver.class)
                .setAction(ReminderReceiver.ACTION_FIRE)
                .putExtra(ReminderReceiver.EXTRA_ID, alarm.optString("id"))
                .putExtra(ReminderReceiver.EXTRA_TITLE, alarm.optString("title"))
                .putExtra(ReminderReceiver.EXTRA_NOTE, alarm.optString("note"))
                .putExtra(ReminderReceiver.EXTRA_RULE, alarm.optJSONObject("rule") == null
                        ? "" : alarm.optJSONObject("rule").toString());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(ctx, alarm.optString("id").hashCode(), i, flags);
    }

    /** 返回 true=精确闹钟，false=已降级非精确（JS 层明说可能迟到几分钟）。 */
    public static boolean schedule(Context ctx, JSONObject alarm) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return false;
        long fireAt = alarm.optLong("fireAt");
        PendingIntent pi = fireIntent(ctx, alarm);
        boolean exact = canExact(ctx);
        if (Build.VERSION.SDK_INT >= 23) {
            if (exact) {
                // setAlarmClock 最高优先级：ColorOS 等 OEM 会把
                // setExactAndAllowWhileIdle 整段 deferral（真机实测推迟
                // 3 天，2026-12-25），闹钟语义走它才准时；状态栏
                // 显示闹钟图标是提醒类 App 的正常代价。
                try {
                    Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
                    PendingIntent show = launch == null ? pi : PendingIntent.getActivity(ctx, 0, launch,
                            PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
                    am.setAlarmClock(new AlarmManager.AlarmClockInfo(fireAt, show), pi);
                } catch (Exception e) {
                    am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi);
                }
            } else am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, fireAt, pi);
        } else if (Build.VERSION.SDK_INT >= 19) {
            am.setExact(AlarmManager.RTC_WAKEUP, fireAt, pi);
        } else {
            am.set(AlarmManager.RTC_WAKEUP, fireAt, pi);
        }
        return exact;
    }

    public static void cancel(Context ctx, JSONObject alarm) {
        cancelById(ctx, alarm.optString("id"));
    }

    /**
     * 按 id 盲取消（R3 P0）：requestCode=id.hashCode()，PendingIntent
     * 匹配只看 action/component/requestCode 不看 extras，故保险箱
     * 读不出时凭 id 索引即可取消。贪睡变体 id#snooze 一并取消。
     * 返回 false=AlarmManager 不可用（未证实，调用方计 remaining）。
     */
    public static boolean cancelById(Context ctx, String id) {
        AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
        if (am == null || id == null || id.isEmpty()) return false;
        for (String variant : new String[]{id, id + "#snooze"}) {
            Intent i = new Intent(ctx, ReminderReceiver.class)
                    .setAction(ReminderReceiver.ACTION_FIRE);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT
                    | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            PendingIntent pi = PendingIntent.getBroadcast(
                    ctx, variant.hashCode(), i, flags);
            am.cancel(pi);
            pi.cancel();
        }
        return true;
    }

    /** 全部重排（JS syncNativeAlarms / 开机恢复共用）；返回 {scheduled, exact}。 */
    public static JSONObject rescheduleAll(Context ctx, JSONArray alarms) throws Exception {
        boolean exact = canExact(ctx);
        int n = 0;
        long now = System.currentTimeMillis();
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject a = alarms.getJSONObject(i);
            long fireAt = a.optLong("fireAt");
            if (fireAt <= now) {
                long next = nextOccurrence(a.optJSONObject("rule"), now);
                if (next > 0) { a.put("fireAt", next); fireAt = next; }
                else if (fireAt > 0) { a.put("fireAt", now + 5000); fireAt = now + 5000; } // 错过的一次性：开机后补叫
                else continue;
            }
            schedule(ctx, a);
            n++;
        }
        JSONObject r = new JSONObject();
        r.put("scheduled", n);
        r.put("exact", exact);
        return r;
    }

    /** 与 JS nextOccurrence 同口径的原生版（daily/weekly/monthly/interval；once 返回 -1）。 */
    public static long nextOccurrence(JSONObject rule, long afterMs) {
        if (rule == null) return -1;
        String type = rule.optString("type");
        try {
            switch (type) {
                case "interval": {
                    long every = rule.optLong("everyMs");
                    long anchor = rule.has("anchorAt") && !rule.isNull("anchorAt")
                            ? rule.optLong("anchorAt") : afterMs;
                    if (every < 60000) return -1;
                    if (anchor > afterMs) return anchor;
                    return anchor + ((afterMs - anchor) / every + 1) * every;
                }
                case "daily": case "weekly": case "monthly": {
                    String[] hm = rule.optString("time", "09:00").split(":");
                    int h = Integer.parseInt(hm[0]); int min = Integer.parseInt(hm[1]);
                    for (int add = 0; add <= 40; add++) {
                        Calendar c = Calendar.getInstance();
                        c.setTimeInMillis(afterMs);
                        if (type.equals("monthly")) {
                            c.add(Calendar.MONTH, add);
                            int last = c.getActualMaximum(Calendar.DAY_OF_MONTH);
                            c.set(Calendar.DAY_OF_MONTH, Math.min(rule.optInt("day", 1), last));
                        } else {
                            c.add(Calendar.DAY_OF_YEAR, add);
                        }
                        c.set(Calendar.HOUR_OF_DAY, h);
                        c.set(Calendar.MINUTE, min);
                        c.set(Calendar.SECOND, 0);
                        c.set(Calendar.MILLISECOND, 0);
                        long cand = c.getTimeInMillis();
                        if (cand <= afterMs) continue;
                        if (type.equals("weekly")) {
                            int dow = c.get(Calendar.DAY_OF_WEEK) - 1; // 0=周日，与 JS getDay 一致
                            JSONArray days = rule.optJSONArray("weekdays");
                            boolean hit = false;
                            if (days != null) for (int i = 0; i < days.length(); i++) {
                                if (days.optInt(i) == dow) { hit = true; break; }
                            }
                            if (!hit) continue;
                        }
                        return cand;
                    }
                    return -1;
                }
                default:
                    return -1; // once / 未知：无下一期
            }
        } catch (Exception e) {
            return -1;
        }
    }
}
