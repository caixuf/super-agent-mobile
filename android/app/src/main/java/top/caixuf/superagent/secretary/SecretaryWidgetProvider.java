package top.caixuf.superagent.secretary;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.widget.RemoteViews;

import org.json.JSONObject;

import top.caixuf.superagent.R;

/**
 * M10 桌面小组件：今日一句话（JS updateWidget 写入保险箱 widgetText）+
 * 记一句 / 语音 / 拍照三个快速捕获按钮，动作经 SecretaryActionActivity 入收件箱。
 */
public class SecretaryWidgetProvider extends AppWidgetProvider {

    @Override
    public void onUpdate(Context ctx, AppWidgetManager manager, int[] appWidgetIds) {
        String text = "";
        try {
            JSONObject vault = SecretaryVault.load(ctx);
            text = vault.optString("widgetText", "");
        } catch (Exception ignored) {
            text = "";
        }
        for (int id : appWidgetIds) {
            manager.updateAppWidget(id, buildViews(ctx, text));
        }
    }

    /** 刷新全部小组件；返回 false=刷新异常未证实（清痕计 remaining）。 */
    public static boolean refreshAll(Context ctx, String text) {
        try {
            AppWidgetManager manager = AppWidgetManager.getInstance(ctx);
            int[] ids = manager.getAppWidgetIds(new ComponentName(ctx, SecretaryWidgetProvider.class));
            for (int id : ids) manager.updateAppWidget(id, buildViews(ctx, text));
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static RemoteViews buildViews(Context ctx, String text) {
        RemoteViews views = new RemoteViews(ctx.getPackageName(), R.layout.widget_secretary);
        views.setTextViewText(R.id.widget_today_text,
                text == null || text.isEmpty()
                        ? ctx.getString(R.string.secretary_widget_default) : text);
        views.setOnClickPendingIntent(R.id.widget_btn_capture, actionIntent(ctx, "capture", 1));
        views.setOnClickPendingIntent(R.id.widget_btn_voice, actionIntent(ctx, "voice", 2));
        views.setOnClickPendingIntent(R.id.widget_btn_photo, actionIntent(ctx, "photo", 3));
        views.setOnClickPendingIntent(R.id.widget_today_text, actionIntent(ctx, "today", 4));
        return views;
    }

    private static PendingIntent actionIntent(Context ctx, String action, int requestCode) {
        Intent i = new Intent(ctx, SecretaryActionActivity.class)
                .setAction(SecretaryActionActivity.ACTION_PREFIX + action)
                .putExtra(SecretaryActionActivity.EXTRA_ACTION, action)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT
                | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        return PendingIntent.getActivity(ctx, requestCode, i, flags);
    }
}
