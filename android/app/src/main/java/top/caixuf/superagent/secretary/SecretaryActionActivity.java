package top.caixuf.superagent.secretary;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.atomic.AtomicLong;

import top.caixuf.superagent.MainActivity;

/**
 * M10 快捷动作入口：桌面小组件按钮 / App 快捷方式（动态 shortcuts）统一落到这里，
 * 动作写进保险箱 captures（kind=action），再拉起 MainActivity；JS drainNative 拿到
 * actions 后路由到对应界面（capture/voice/photo/today）。不改 MainActivity 的
 * intent-filter，避免与 M8 线文件冲突。
 *
 * 安全（R2 可靠性席 E8）：本 Activity exported=true，任意 App 可直发 Intent。
 * 防线三条：① 动作白名单只认自家四动作（widget/shortcut 同集），未知/缺失
 * 动作直接 finish，不写 captures、不拉起 MainActivity（防前台劫持）；
 * ② 限频：1.5s 内重复拉起只认第一次（静态时间戳，进程存活期有效；冷启动
 * 本身有系统节流），超频丢弃不写不拉；③ captures 总量上限（原有）。
 * 残差明说：白名单内动作仍可被任意 App 以 1.5s/次触发（Activity 无法可靠
 * 鉴别调用方，referrer 可伪造）；动作本身只路由界面、无数据外泄，风险限于
 * 前台打扰。真机验证归协调者（widget/shortcut 正常路径 + 限频不误伤连点）。
 */
public class SecretaryActionActivity extends Activity {
    public static final String ACTION_PREFIX = "top.caixuf.superagent.secretary.action.";
    public static final String EXTRA_ACTION = "secretaryAction";
    private static final Set<String> ALLOWED_ACTIONS = new HashSet<>(
            Arrays.asList("capture", "voice", "photo", "today"));
    private static final long MIN_INTERVAL_MS = 1500;
    private static final AtomicLong LAST_ACCEPTED_AT = new AtomicLong(0);

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String action = getIntent() == null ? null : getIntent().getStringExtra(EXTRA_ACTION);
        if (action == null && getIntent() != null && getIntent().getAction() != null
                && getIntent().getAction().startsWith(ACTION_PREFIX)) {
            action = getIntent().getAction().substring(ACTION_PREFIX.length());
        }
        if (action == null || !ALLOWED_ACTIONS.contains(action)) {
            finish(); // 未知/缺失动作：不写 captures、不拉起 MainActivity
            return;
        }
        long nowMs = System.currentTimeMillis();
        long last = LAST_ACCEPTED_AT.get();
        if (nowMs - last < MIN_INTERVAL_MS
                || !LAST_ACCEPTED_AT.compareAndSet(last, nowMs)) {
            finish(); // 限频：重复拉起丢弃（防任意 App 反复前台劫持+灌 captures）
            return;
        }
        {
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
