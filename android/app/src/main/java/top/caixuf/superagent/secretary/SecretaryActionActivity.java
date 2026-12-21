package top.caixuf.superagent.secretary;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import top.caixuf.superagent.MainActivity;

/**
 * M10 快捷动作入口：桌面小组件按钮 / App 快捷方式（动态 shortcuts）统一落到这里，
 * 动作写进保险箱 captures（kind=action），再拉起 MainActivity；JS drainNative 拿到
 * actions 后路由到对应界面（capture/voice/photo/today）。不改 MainActivity 的
 * intent-filter，避免与 M8 线文件冲突。
 */
public class SecretaryActionActivity extends Activity {
    public static final String ACTION_PREFIX = "top.caixuf.superagent.secretary.action.";
    public static final String EXTRA_ACTION = "secretaryAction";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String action = getIntent() == null ? null : getIntent().getStringExtra(EXTRA_ACTION);
        if (action == null && getIntent() != null && getIntent().getAction() != null
                && getIntent().getAction().startsWith(ACTION_PREFIX)) {
            action = getIntent().getAction().substring(ACTION_PREFIX.length());
        }
        if (action != null && action.matches("[a-z-]{1,30}")) {
            final String act = action; // lambda 捕获须 effectively final
            try {
                // 总量上限：任意 App 可直发此 Intent，captures 满则丢弃动作不灌爆
                SecretaryVault.update(this, vault -> {
                    JSONArray captures = vault.getJSONArray("captures");
                    if (captures.length() >= SecretaryVault.MAX_CAPTURES) return;
                    JSONObject c = new JSONObject();
                    c.put("nativeId", SecretaryVault.newId("act"));
                    c.put("kind", "action");
                    c.put("action", act);
                    c.put("source", "shortcut-widget");
                    c.put("created", System.currentTimeMillis());
                    captures.put(c);
                });
            } catch (Exception ignored) {
                // 动作丢了也照常打开 App，用户手动点两下即可，不崩
            }
        }
        Intent main = new Intent(this, MainActivity.class)
                .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        startActivity(main);
        finish();
    }
}
