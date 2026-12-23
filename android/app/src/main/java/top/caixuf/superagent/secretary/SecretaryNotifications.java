package top.caixuf.superagent.secretary;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import top.caixuf.superagent.MainActivity;
import top.caixuf.superagent.R;

/** M10 秘书通知：提醒渠道 + 到点通知（贪睡 10 分钟 / 完成两个动作）。 */
public final class SecretaryNotifications {
    public static final String CHANNEL_ID = "secretary_reminders";
    private SecretaryNotifications() {}

    public static void ensureChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL_ID,
                ctx.getString(R.string.secretary_channel_name), NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription(ctx.getString(R.string.secretary_channel_desc));
        // 锁屏只显示存在、不显示标题/备注内容（评审 P2）
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    public static int notificationId(String reminderId) {
        return 0x5EC00000 | (reminderId.hashCode() & 0x000FFFFF);
    }

    public static void postReminder(Context ctx, String id, String title, String note) {
        ensureChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent openPi = PendingIntent.getActivity(ctx, notificationId(id), open, flags);

        Intent snooze = new Intent(ctx, ReminderReceiver.class)
                .setAction(ReminderReceiver.ACTION_SNOOZE)
                .putExtra(ReminderReceiver.EXTRA_ID, id)
                .putExtra(ReminderReceiver.EXTRA_TITLE, title)
                .putExtra(ReminderReceiver.EXTRA_NOTE, note);
        PendingIntent snoozePi = PendingIntent.getBroadcast(ctx, notificationId(id) + 1, snooze, flags);
        Intent done = new Intent(ctx, ReminderReceiver.class)
                .setAction(ReminderReceiver.ACTION_DONE)
                .putExtra(ReminderReceiver.EXTRA_ID, id);
        PendingIntent donePi = PendingIntent.getBroadcast(ctx, notificationId(id) + 2, done, flags);

        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_ID) : new Notification.Builder(ctx);
        Notification.Builder pub = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CHANNEL_ID) : new Notification.Builder(ctx);
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(pub
                        .setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle(ctx.getString(R.string.secretary_channel_name))
                        .build())
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(note == null || note.isEmpty()
                        ? ctx.getString(R.string.secretary_reminder_default) : note)
                .setContentIntent(openPi)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_REMINDER)
                .addAction(new Notification.Action.Builder(null,
                        ctx.getString(R.string.secretary_snooze_10m), snoozePi).build())
                .addAction(new Notification.Action.Builder(null,
                        ctx.getString(R.string.secretary_done), donePi).build());
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_HIGH);
        nm.notify(notificationId(id), b.build());
    }

    /** 主动关怀渠道：低打扰（IMPORTANCE_LOW，无声不弹横幅），与提醒渠道分开，用户可单独关。 */
    public static final String CARE_CHANNEL_ID = "xiaotao_care";

    public static void ensureCareChannel(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CARE_CHANNEL_ID) != null) return;
        NotificationChannel ch = new NotificationChannel(CARE_CHANNEL_ID,
                ctx.getString(R.string.care_channel_name), NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(ctx.getString(R.string.care_channel_desc));
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    /** 主动关怀通知分组：多条并存不互相覆盖，≥2 条出汇总明说条数。 */
    public static final String CARE_GROUP = "xiaotao_care_group";
    private static final int CARE_SUMMARY_ID = 0x5EC0CA3E;

    /** 通知深链 extra：点开直达对应 bot 聊天（MainActivity 捕获暂存，
     *  JS 回前台经 Secretary.consumeCareTarget 消费一次）。 */
    public static final String EXTRA_PERSONA_ID = "xiaotao_persona_id";
    private static volatile String pendingPersonaId = null;

    public static void stashPendingPersona(String personaId) {
        if (personaId != null && !personaId.isEmpty()) pendingPersonaId = personaId;
    }

    /** 取出并清掉待消费的深链 bot（只消费一次，重复回前台不重复跳）。 */
    public static String consumePendingPersona() {
        String v = pendingPersonaId;
        pendingPersonaId = null;
        return v;
    }

    public static void postCare(Context ctx, String id, String title, String body) {
        postCare(ctx, id, title, body, null);
    }

    /** 小桃主动关怀通知：标题=人设名，正文=惦记文案；点开直达对应
     *  bot 聊天（personaId 深链），无动作按钮。id 由 JS 唯一化
     *  （care-<bot>-<signal>-<时刻>），同信号多次主动各占一条；
     *  同组汇总在 ≥2 条未读时出现，写明共几条。 */
    public static void postCare(Context ctx, String id, String title, String body,
                                String personaId) {
        ensureCareChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (personaId != null && !personaId.isEmpty()) {
            open.putExtra(EXTRA_PERSONA_ID, personaId);
            // data 参与 PendingIntent 区分：不同 bot 通知不串深链目标
            open.setData(android.net.Uri.parse("xiaotao://care/" + personaId));
        }
        PendingIntent openPi = PendingIntent.getActivity(ctx, notificationId("care:" + id), open, flags);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CARE_CHANNEL_ID) : new Notification.Builder(ctx);
        Notification.Builder pub = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CARE_CHANNEL_ID) : new Notification.Builder(ctx);
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
                .setPublicVersion(pub
                        .setSmallIcon(android.R.drawable.ic_dialog_info)
                        .setContentTitle(ctx.getString(R.string.care_channel_name))
                        .build())
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(openPi)
                .setAutoCancel(true)
                .setGroup(CARE_GROUP)
                .setCategory(Notification.CATEGORY_MESSAGE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        nm.notify(notificationId("care:" + id), b.build());
        postCareSummary(ctx, nm, title, personaId);
    }

    /** 分组汇总：未读主动 ≥2 条时一条汇总明说条数；只剩 1 条不发汇总
     *  （避免单条被汇总吞掉看不到正文），旧汇总一并取消。汇总点开
     *  带最近一条的 persona 深链直达她（与单条同口径，不落默认形象）。 */
    private static void postCareSummary(Context ctx, NotificationManager nm, String title,
                                        String personaId) {
        if (Build.VERSION.SDK_INT < 23) return; // 无 active 回读，不猜条数
        int count = 0;
        try {
            for (android.service.notification.StatusBarNotification sbn
                    : nm.getActiveNotifications()) {
                if (sbn.getId() != CARE_SUMMARY_ID
                        && CARE_GROUP.equals(sbn.getNotification().getGroup())) {
                    count++;
                }
            }
        } catch (Exception e) {
            return;
        }
        if (count < 2) {
            nm.cancel(CARE_SUMMARY_ID);
            return;
        }
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        if (personaId != null && !personaId.isEmpty()) {
            open.putExtra(EXTRA_PERSONA_ID, personaId);
            open.setData(android.net.Uri.parse("xiaotao://care/" + personaId));
        }
        PendingIntent openPi = PendingIntent.getActivity(ctx, CARE_SUMMARY_ID, open, flags);
        String body = "她惦记你 " + count + " 次，点开看看";
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CARE_CHANNEL_ID) : new Notification.Builder(ctx);
        b.setVisibility(Notification.VISIBILITY_PRIVATE)
                .setSmallIcon(android.R.drawable.ic_dialog_info)
                .setContentTitle(title == null || title.isEmpty()
                        ? ctx.getString(R.string.care_channel_name) : title)
                .setContentText(body)
                .setStyle(new Notification.BigTextStyle().bigText(body))
                .setContentIntent(openPi)
                .setAutoCancel(true)
                .setGroup(CARE_GROUP)
                .setGroupSummary(true)
                .setCategory(Notification.CATEGORY_MESSAGE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        nm.notify(CARE_SUMMARY_ID, b.build());
    }

    public static void cancel(Context ctx, String id) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(notificationId(id));
    }

    /**
     * 清痕 cancelAll（R3 P0）：已发布通知带标题/备注，清后不许残留
     * 通知栏。API>=23 回读 active 通知计数证实清净；更低版本无法
     * 回读，返回 false 未证实（调用方计 remaining 不假报）。
     */
    public static boolean cancelAll(Context ctx) {
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return false;
        nm.cancelAll();
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                return nm.getActiveNotifications().length == 0;
            } catch (Exception e) {
                return false;
            }
        }
        return false;
    }
}
