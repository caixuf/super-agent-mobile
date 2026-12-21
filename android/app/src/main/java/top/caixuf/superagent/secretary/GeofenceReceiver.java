package top.caixuf.superagent.secretary;

import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.LocationManager;
import android.os.Build;

import androidx.core.content.ContextCompat;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * M10 位置提醒：Android 框架 LocationManager proximity alert（无 GMS 依赖）。
 * 诚实边界：精度/触发延迟弱于 Play Services geofencing，半径 <100m 误报率上升，
 * JS 层已把半径钳在 50..5000m；后台触发需要 ACCESS_BACKGROUND_LOCATION（单独申请）。
 */
public class GeofenceReceiver extends BroadcastReceiver {
    public static final String ACTION_GEOFENCE = "top.caixuf.superagent.secretary.GEOFENCE";
    public static final String EXTRA_ID = "geofenceId";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        String id = intent.getStringExtra(EXTRA_ID);
        boolean entering = intent.getBooleanExtra(LocationManager.KEY_PROXIMITY_ENTERING, true);
        if (id == null) return;
        try {
            JSONObject[] box = new JSONObject[1];
            SecretaryVault.update(ctx, vault -> {
                JSONArray captures = vault.getJSONArray("captures");
                if (captures.length() < SecretaryVault.MAX_CAPTURES) {
                    JSONObject ev = new JSONObject();
                    ev.put("nativeId", SecretaryVault.newId("geoev"));
                    ev.put("kind", "geofence-event");
                    ev.put("geofenceId", id);
                    ev.put("transition", entering ? "enter" : "exit");
                    ev.put("created", System.currentTimeMillis());
                    captures.put(ev);
                }
                box[0] = vault;
            });
            // 同时弹一条通知：位置提醒的意义就是当下叫人，不能只等 JS drain
            JSONArray fences = box[0].getJSONArray("geofences");
            for (int i = 0; i < fences.length(); i++) {
                JSONObject f = fences.getJSONObject(i);
                if (id.equals(f.optString("id"))) {
                    String trigger = f.optString("trigger", "enter");
                    if ("both".equals(trigger) || trigger.equals(entering ? "enter" : "exit")) {
                        SecretaryNotifications.postReminder(ctx, "geo:" + id,
                                f.optString("title", f.optString("label")), "");
                    }
                    break;
                }
            }
        } catch (Exception ignored) {
            // 同 ReminderReceiver：不崩进程，JS drain 对账
        }
    }

    private static PendingIntent pendingIntent(Context ctx, String id) {
        Intent i = new Intent(ctx, GeofenceReceiver.class)
                .setAction(ACTION_GEOFENCE)
                .putExtra(EXTRA_ID, id);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getBroadcast(ctx, ("geo:" + id).hashCode(), i, flags);
    }

    /** 返回 active / pending-permission。 */
    public static String arm(Context ctx, JSONObject fence) {
        boolean fine = ContextCompat.checkSelfPermission(ctx,
                android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        boolean coarse = ContextCompat.checkSelfPermission(ctx,
                android.Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
        if (!fine && !coarse) return "pending-permission";
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null) return "pending-permission";
        try {
            lm.addProximityAlert(fence.optDouble("lat"), fence.optDouble("lng"),
                    (float) fence.optDouble("radiusM", 200), -1,
                    pendingIntent(ctx, fence.optString("id")));
            return "active";
        } catch (SecurityException e) {
            return "pending-permission";
        }
    }

    /** 返回 false=移除未证实（无 LocationManager/权限异常），清痕计 remaining。 */
    public static boolean disarm(Context ctx, String id) {
        LocationManager lm = (LocationManager) ctx.getSystemService(Context.LOCATION_SERVICE);
        if (lm == null || id == null || id.isEmpty()) return false;
        try {
            lm.removeProximityAlert(pendingIntent(ctx, id));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    public static void rearmAll(Context ctx, JSONArray fences) {
        for (int i = 0; i < fences.length(); i++) {
            JSONObject f = fences.optJSONObject(i);
            if (f != null) arm(ctx, f);
        }
    }
}
