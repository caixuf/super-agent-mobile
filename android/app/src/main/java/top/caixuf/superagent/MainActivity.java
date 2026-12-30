package top.caixuf.superagent;

import android.content.Intent;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
import top.caixuf.superagent.secretary.SecretaryNotifications;
import top.caixuf.superagent.secretary.SecretaryPlugin;
import top.caixuf.superagent.phonecontrol.PhoneControlPlugin;

/**
 * 集成收口：注册自有原生插件（JS 桥名 SecureStore / Secretary /
 * Voice / LocalLlm）。
 * SecureStore = M1/M8 SQLite + AES-256-GCM + Android Keystore；
 * Secretary = M10 提醒/捕获/权限/小组件原生面；
 * LocalLlm = 端侧小模型桥（docs/local-llm.md）。
 * 必须在 super.onCreate 之前 registerPlugin，Capacitor 桥初始化时才注入。
 */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(SecureStorePlugin.class);
        registerPlugin(SecretaryPlugin.class);
        registerPlugin(HttpStreamPlugin.class);
        registerPlugin(AppIconPlugin.class);
        registerPlugin(PhoneControlPlugin.class);
        registerPlugin(VoicePlugin.class);
        registerPlugin(LocalLlmPlugin.class);
        registerPlugin(AppUpdatePlugin.class);
        super.onCreate(savedInstanceState);
        stashCareTarget(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        stashCareTarget(intent);
        // 前台已开时点通知只走 onNewIntent、没有回前台事件：
        // 暂存后立刻发事件唤醒 JS 即时消费切 bot 进聊天（K线
        // 模拟器实测只暂存不消费）；冷启动 onCreate 不发，JS
        // 启动消费兜底。暂存是真相源，事件只作唤醒不直传消费。
        if (intent != null) {
            SecretaryPlugin.notifyCareDeepLink(
                    intent.getStringExtra(SecretaryNotifications.EXTRA_PERSONA_ID));
        }
    }

    /**
     * 系统返回键：先问 JS（浮层关 > 子页回上一页 > 首页双击提示），
     * JS 不消费才退到桌面且保状态（moveTaskToBack 不杀进程）。
     * 旧行为任何页直接退桌面，用户判不人性化。
     */
    @Override
    public void onBackPressed() {
        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().evaluateJavascript(
                        "window.__saHandleBack ? window.__saHandleBack() : false",
                        value -> {
                            if (!"true".equals(value)) moveTaskToBack(true);
                        });
                return;
            }
        } catch (Exception ignored) {
            // 桥异常回落保状态退桌面，不崩
        }
        moveTaskToBack(true);
    }

    /** 主动通知深链：暂存目标 bot，JS 消费后直达对应聊天。 */
    private void stashCareTarget(Intent intent) {
        if (intent == null) return;
        SecretaryNotifications.stashPendingPersona(
                intent.getStringExtra(SecretaryNotifications.EXTRA_PERSONA_ID));
    }
}
