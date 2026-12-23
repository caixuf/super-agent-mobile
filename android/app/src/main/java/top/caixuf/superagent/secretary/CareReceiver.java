package top.caixuf.superagent.secretary;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * 主动关怀预约接收器（P0-③）：JS 闸门评估后预约的闹钟到点直接投递
 * 低打扰通知，App 被杀也能发。文案在预约时由 JS 按人设预生成。
 */
public class CareReceiver extends BroadcastReceiver {
    public static final String ACTION_CARE = "top.caixuf.superagent.secretary.CARE";
    public static final String EXTRA_ID = "id";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_BODY = "body";
    public static final String EXTRA_PERSONA_ID = "personaId";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!ACTION_CARE.equals(intent.getAction())) return;
        String id = intent.getStringExtra(EXTRA_ID);
        String body = intent.getStringExtra(EXTRA_BODY);
        if (id == null || body == null || body.isEmpty()) return;
        SecretaryNotifications.postCare(ctx, id,
                intent.getStringExtra(EXTRA_TITLE), body,
                intent.getStringExtra(EXTRA_PERSONA_ID));
    }
}
