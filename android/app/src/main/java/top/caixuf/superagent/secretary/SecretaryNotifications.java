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

    /** 小桃主动关怀通知：标题=人设名，正文=惦记文案；点开进 App，无动作按钮。 */
    public static void postCare(Context ctx, String id, String title, String body) {
        ensureCareChannel(ctx);
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        Intent open = new Intent(ctx, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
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
                .setCategory(Notification.CATEGORY_MESSAGE);
        if (Build.VERSION.SDK_INT < 26) b.setPriority(Notification.PRIORITY_LOW);
        nm.notify(notificationId("care:" + id), b.build());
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
