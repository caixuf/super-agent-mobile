package top.caixuf.superagent.secretary;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * M10 提醒接收器：到点弹通知；重复提醒原生续排下一期（App 被杀也不断链）；
 * 通知动作「贪睡 10 分钟 / 完成」在此处理，JS 下次 drain/tick 时与本地状态对账。
 */
public class ReminderReceiver extends BroadcastReceiver {
    public static final String ACTION_FIRE = "top.caixuf.superagent.secretary.FIRE";
    public static final String ACTION_SNOOZE = "top.caixuf.superagent.secretary.SNOOZE";
    public static final String ACTION_DONE = "top.caixuf.superagent.secretary.DONE";
    public static final String EXTRA_ID = "id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_NOTE = "note";
    public static final String EXTRA_RULE = "rule";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String action = intent.getAction();
        String id = intent.getStringExtra(EXTRA_ID);
        if (id == null) return;
        try {
            if (ACTION_FIRE.equals(action)) {
                SecretaryNotifications.postReminder(ctx, id,
                        intent.getStringExtra(EXTRA_TITLE), intent.getStringExtra(EXTRA_NOTE));
                rescheduleNext(ctx, id, intent.getStringExtra(EXTRA_RULE));
            } else if (ACTION_SNOOZE.equals(action)) {
                SecretaryNotifications.cancel(ctx, id);
                JSONObject alarm = new JSONObject();
                alarm.put("id", id);
                alarm.put("title", intent.getStringExtra(EXTRA_TITLE));
                alarm.put("note", intent.getStringExtra(EXTRA_NOTE));
                alarm.put("fireAt", System.currentTimeMillis() + 10 * 60 * 1000L);
                // 贪睡闹钟用独立 id 后缀，避免覆盖系列下一期 PendingIntent
                alarm.put("id", id + "#snooze");
                SecretaryScheduler.schedule(ctx, alarm);
            } else if (ACTION_DONE.equals(action)) {
                SecretaryNotifications.cancel(ctx, id);
                // 一次性提醒完成后从保险箱移除；重复系列的下一期已在 FIRE 时续排，不动
                JSONObject vault = SecretaryVault.load(ctx);
                JSONArray alarms = vault.getJSONArray("alarms");
                JSONArray kept = new JSONArray();
                for (int i = 0; i < alarms.length(); i++) {
                    JSONObject a = alarms.getJSONObject(i);
                    JSONObject rule = a.optJSONObject("rule");
                    boolean once = rule == null || "once".equals(rule.optString("type"));
                    if (!(once && id.equals(a.optString("id")))) kept.put(a);
                }
                vault.put("alarms", kept);
                SecretaryVault.save(ctx, vault);
            }
        } catch (Exception ignored) {
            // 接收器内异常不能崩进程；通知已弹/未弹由 JS tick 对账兜底
        }
    }

    private void rescheduleNext(Context ctx, String id, String ruleJson) throws Exception {
        if (ruleJson == null || ruleJson.isEmpty()) return;
        JSONObject rule = new JSONObject(ruleJson);
        long next = SecretaryScheduler.nextOccurrence(rule, System.currentTimeMillis());
        if (next <= 0) return;
        JSONObject vault = SecretaryVault.load(ctx);
        JSONArray alarms = vault.getJSONArray("alarms");
        for (int i = 0; i < alarms.length(); i++) {
            JSONObject a = alarms.getJSONObject(i);
            if (id.equals(a.optString("id"))) {
                a.put("fireAt", next);
                SecretaryScheduler.schedule(ctx, a);
                break;
            }
        }
        SecretaryVault.save(ctx, vault);
    }
}
