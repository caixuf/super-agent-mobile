package top.caixuf.superagent.secretary;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

import org.json.JSONArray;
import org.json.JSONObject;

/** M10 开机恢复：重启后把保险箱里的提醒/围栏重新挂上，不用用户打开 App。 */
public class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (!Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())
                && !"android.intent.action.QUICKBOOT_POWERON".equals(intent.getAction())) return;
        try {
            JSONObject[] box = new JSONObject[1];
            SecretaryVault.update(ctx, vault -> {
                SecretaryScheduler.rescheduleAll(ctx, vault.getJSONArray("alarms"));
                box[0] = vault;
            });
            GeofenceReceiver.rearmAll(ctx, box[0].getJSONArray("geofences"));
        } catch (Exception ignored) {
            // 开机接收器失败时 JS 下次启动 syncNativeAlarms 对账恢复
        }
    }
}
