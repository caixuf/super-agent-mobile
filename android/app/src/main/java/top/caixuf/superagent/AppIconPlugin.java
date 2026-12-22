package top.caixuf.superagent;

import android.content.ComponentName;
import android.content.pm.PackageManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * 桌面图标切换（v1.1）：activity-alias 四款（小桃粉白默认 /
 * 御姐金线 / 极简爱心 / 低调纯色），PackageManager
 * setComponentEnabledSetting 先启用目标再禁用其余，
 * DONT_KILL_APP 尽量不杀进程（个别桌面仍可能刷新延迟或
 * 重启 App，JS 文案明说）。白名单固定映射，不接受任意组件名。
 */
@CapacitorPlugin(name = "AppIcon")
public class AppIconPlugin extends Plugin {

    private static final Map<String, String> ALIASES = new LinkedHashMap<>();
    static {
        ALIASES.put("xiaotao", "top.caixuf.superagent.MainActivityXiaotao");
        ALIASES.put("yujie", "top.caixuf.superagent.MainActivityYujie");
        ALIASES.put("heart", "top.caixuf.superagent.MainActivityHeart");
        ALIASES.put("plain", "top.caixuf.superagent.MainActivityPlain");
    }

    @PluginMethod
    public void getIcon(PluginCall call) {
        PackageManager pm = getContext().getPackageManager();
        String current = "xiaotao";
        for (Map.Entry<String, String> e : ALIASES.entrySet()) {
            int state = pm.getComponentEnabledSetting(
                new ComponentName(getContext(), e.getValue()));
            if (state == PackageManager.COMPONENT_ENABLED_STATE_ENABLED
                || (state == PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
                    && "xiaotao".equals(e.getKey()))) {
                current = e.getKey();
                break;
            }
        }
        JSObject ret = new JSObject();
        ret.put("icon", current);
        call.resolve(ret);
    }

    @PluginMethod
    public void setIcon(PluginCall call) {
        String icon = call.getString("icon", "");
        if (!ALIASES.containsKey(icon)) {
            call.reject("没有这个图标：" + icon);
            return;
        }
        PackageManager pm = getContext().getPackageManager();
        // 先启用目标，保证桌面上永远至少有一个入口，再禁用其余。
        pm.setComponentEnabledSetting(
            new ComponentName(getContext(), ALIASES.get(icon)),
            PackageManager.COMPONENT_ENABLED_STATE_ENABLED,
            PackageManager.DONT_KILL_APP);
        for (Map.Entry<String, String> e : ALIASES.entrySet()) {
            if (e.getKey().equals(icon)) continue;
            pm.setComponentEnabledSetting(
                new ComponentName(getContext(), e.getValue()),
                PackageManager.COMPONENT_ENABLED_STATE_DISABLED,
                PackageManager.DONT_KILL_APP);
        }
        JSObject ret = new JSObject();
        ret.put("icon", icon);
        call.resolve(ret);
    }
}
