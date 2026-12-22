package top.caixuf.superagent;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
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
    }
}
