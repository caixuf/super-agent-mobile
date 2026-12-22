package top.caixuf.superagent.phonecontrol;

import android.accessibilityservice.AccessibilityServiceInfo;
import android.content.Context;
import android.content.pm.ServiceInfo;
import android.provider.Settings;
import android.view.accessibility.AccessibilityManager;

import java.util.List;

/**
 * 无障碍「用户是否已开启」的判定（真机 bug 修复，2026-12-22）。
 *
 * 旧口径只看 XiaotaoAccessibilityService 静态 instance（onServiceConnected
 * 才置位）：进程被杀/更新重装/OEM 延迟绑定时 instance 为空，用户明明在
 * 系统设置开了，App 仍报「未开启」。开启状态的真相源是系统设置：
 * Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES（冒号分隔的组件名列表，
 * 全限定名 pkg/pkg.Class 与短名 pkg/.Class 两种写法都出现，个别 OEM
 * 大小写不一），再以 AccessibilityManager 已启用列表兜底。
 *
 * 「已开启」≠「已连接」：服务实例没连上时动作仍不可用，调用方须分开报
 * （accessibilityEnabled / accessibilityConnected），不许把已开启说成没开。
 */
final class AccessibilityState {
    private AccessibilityState() { }

    static final String SERVICE_CLASS =
        "top.caixuf.superagent.phonecontrol.XiaotaoAccessibilityService";

    /** 系统设置里是否已开启本服务（不看实例是否连上）。 */
    static boolean isEnabledInSettings(Context ctx) {
        if (ctx == null) return false;
        String pkg = ctx.getPackageName();
        try {
            // 总开关明确为 0 时列表残留也不算开；读不到（-1）则以列表为准，
            // 避免个别 OEM 不维护总开关时误报未开启。
            int master = Settings.Secure.getInt(ctx.getContentResolver(),
                Settings.Secure.ACCESSIBILITY_ENABLED, -1);
            if (master == 0) return false;
            String raw = Settings.Secure.getString(ctx.getContentResolver(),
                Settings.Secure.ENABLED_ACCESSIBILITY_SERVICES);
            if (matchesEnabledServices(raw, pkg, SERVICE_CLASS)) return true;
        } catch (Exception ignored) {
            // 设置读不到时落到 AccessibilityManager 兜底，不直接判未开启。
        }
        try {
            AccessibilityManager am = (AccessibilityManager)
                ctx.getSystemService(Context.ACCESSIBILITY_SERVICE);
            if (am == null) return false;
            List<AccessibilityServiceInfo> list = am.getEnabledAccessibilityServiceList(
                AccessibilityServiceInfo.FEEDBACK_ALL_MASK);
            if (list == null) return false;
            for (AccessibilityServiceInfo info : list) {
                if (info == null || info.getResolveInfo() == null) continue;
                ServiceInfo si = info.getResolveInfo().serviceInfo;
                if (si != null && matchesComponent(si.packageName, si.name, pkg, SERVICE_CLASS)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            // 兜底也读不到：如实未确认开启，不编造。
        }
        return false;
    }

    /**
     * 纯解析（JVM 单测覆盖）：raw 为 ENABLED_ACCESSIBILITY_SERVICES 原文。
     * 每项形如 pkg/pkg.full.Class 或 pkg/.short.Class，容忍空白与大小写差异；
     * 包名与类名都必须对上（同类名异包、类名前缀相近都不算）。
     */
    static boolean matchesEnabledServices(String raw, String pkg, String className) {
        if (raw == null || pkg == null || className == null) return false;
        for (String entry : raw.split(":")) {
            String e = entry.trim();
            if (e.isEmpty()) continue;
            int slash = e.indexOf('/');
            if (slash <= 0 || slash == e.length() - 1) continue;
            if (matchesComponent(e.substring(0, slash).trim(),
                    e.substring(slash + 1).trim(), pkg, className)) {
                return true;
            }
        }
        return false;
    }

    /** 单个组件（包名 + 类名，类名可为 .短名）是否就是本服务。 */
    static boolean matchesComponent(String entryPkg, String entryClass,
                                    String pkg, String className) {
        if (entryPkg == null || entryClass == null || pkg == null || className == null) {
            return false;
        }
        if (!entryPkg.equalsIgnoreCase(pkg)) return false;
        String full = entryClass.startsWith(".") ? entryPkg + entryClass : entryClass;
        return full.equalsIgnoreCase(className);
    }
}
