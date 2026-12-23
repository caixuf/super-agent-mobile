package top.caixuf.superagent.phonecontrol;

import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

import java.util.Iterator;
import java.util.List;

/**
 * 操控手机原生桥（JS 名 PhoneControl）。L1 深链在此发 Intent；
 * L2 动作转发无障碍服务；服务没开一律明说失败，不假成功。
 */
@CapacitorPlugin(name = "PhoneControl")
public class PhoneControlPlugin extends Plugin {

    @Override public void load() {
        XiaotaoAccessibilityService.emergencyListener = ev -> notifyListeners(ev, new JSObject());
    }

    @PluginMethod public void status(PluginCall call) {
        // enabled=用户在系统设置已开启（真相源 Settings.Secure，见
        // AccessibilityState）；connected=服务实例已连上能干活。旧口径
        // 只看实例，进程被杀/延迟绑定时开了也报未开启（真机 bug）。
        boolean connected = XiaotaoAccessibilityService.isConnected();
        JSObject r = new JSObject();
        r.put("accessibilityEnabled",
            connected || AccessibilityState.isEnabledInSettings(getContext()));
        r.put("accessibilityConnected", connected);
        call.resolve(r);
    }

    /** 实例没连上时的失败原因：已开启≠没开，不许叫用户重复去开。 */
    private String notConnectedReason() {
        return AccessibilityState.isEnabledInSettings(getContext())
            ? "accessibility-not-connected" : "accessibility-not-enabled";
    }

    @PluginMethod public void openAccessibilitySettings(PluginCall call) {
        try {
            Intent i = new Intent(Settings.ACTION_ACCESSIBILITY_SETTINGS);
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false).put("error", String.valueOf(e.getMessage())));
        }
    }

    /** L1 深链：spec {action,uri,pkg,type,extras} 由 JS 深链库生成并校验。 */
    @PluginMethod public void openLink(PluginCall call) {
        try {
            Intent i = new Intent(call.getString("action", Intent.ACTION_VIEW));
            String uri = call.getString("uri");
            String type = call.getString("type");
            if (uri != null && !uri.isEmpty()) {
                if (type != null) i.setDataAndType(Uri.parse(uri), type);
                else i.setData(Uri.parse(uri));
            } else if (type != null) {
                i.setType(type);
            }
            String category = call.getString("category");
            if (category != null && !category.isEmpty()) i.addCategory(category);
            String pkg = call.getString("pkg");
            if (pkg != null && !pkg.isEmpty()) i.setPackage(pkg);
            JSObject extras = call.getObject("extras");
            if (extras != null) {
                Iterator<String> keys = extras.keys();
                while (keys.hasNext()) {
                    String k = keys.next();
                    Object v = extras.opt(k);
                    if (v instanceof Boolean) i.putExtra(k, (Boolean) v);
                    else if (v instanceof Number) {
                        double d = ((Number) v).doubleValue();
                        if (d == Math.floor(d) && Math.abs(d) < Integer.MAX_VALUE) i.putExtra(k, (int) d);
                        else i.putExtra(k, (long) d);
                    } else if (v != null) i.putExtra(k, String.valueOf(v));
                }
            }
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            // 分享类需要 chooser 才有落点
            if (Intent.ACTION_SEND.equals(i.getAction())) {
                Intent chooser = Intent.createChooser(i, "分享");
                chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(chooser);
            } else {
                try {
                    getContext().startActivity(i);
                } catch (Exception first) {
                    // 打开 App：MAIN+LAUNCHER+package 在部分 ROM 解析不到，
                    // 回落系统启动 Intent（抖音等第三方 App 刷不了的根因之一）。
                    Intent launch = (pkg != null && !pkg.isEmpty())
                        ? getContext().getPackageManager().getLaunchIntentForPackage(pkg) : null;
                    if (launch == null) throw first;
                    launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(launch);
                }
            }
            call.resolve(new JSObject().put("ok", true));
        } catch (Exception e) {
            call.resolve(new JSObject().put("ok", false)
                .put("error", "打不开（可能没装对应 App）：" + e.getMessage()));
        }
    }

    @PluginMethod public void snapshot(PluginCall call) {
        XiaotaoAccessibilityService svc = XiaotaoAccessibilityService.instance;
        if (svc == null) { call.reject(notConnectedReason()); return; }
        int max = call.getInt("maxNodes", 300);
        String[] pkg = new String[]{""};
        List<XiaotaoAccessibilityService.Node> nodes = svc.snapshotNodes(max, pkg);
        JSArray arr = new JSArray();
        for (XiaotaoAccessibilityService.Node n : nodes) {
            JSObject o = new JSObject();
            o.put("id", String.valueOf(n.id));
            o.put("text", n.text); o.put("desc", n.desc);
            o.put("clickable", n.clickable); o.put("editable", n.editable);
            o.put("password", n.password);
            JSArray b = new JSArray();
            for (int v : n.bounds) b.put(v);
            o.put("bounds", b);
            arr.put(o);
        }
        JSObject r = new JSObject();
        r.put("package", pkg[0]); r.put("nodes", arr);
        android.util.DisplayMetrics dm = getContext().getResources().getDisplayMetrics();
        JSObject screen = new JSObject();
        screen.put("w", dm.widthPixels); screen.put("h", dm.heightPixels);
        r.put("screen", screen);
        call.resolve(r);
    }

    @PluginMethod public void tap(PluginCall call) {
        XiaotaoAccessibilityService svc = require(call);
        if (svc == null) return;
        float x, y;
        JSArray bounds = call.getArray("bounds");
        if (bounds != null && bounds.length() == 4) {
            try {
                x = (bounds.getInt(0) + bounds.getInt(2)) / 2f;
                y = (bounds.getInt(1) + bounds.getInt(3)) / 2f;
            } catch (Exception e) { call.reject("bounds 格式不对"); return; }
        } else {
            Integer cx = call.getInt("x"); Integer cy = call.getInt("y");
            if (cx == null || cy == null) { call.reject("tap 需要 bounds 或 x/y"); return; }
            x = cx; y = cy;
        }
        call.resolve(new JSObject().put("ok", svc.tapAt(x, y)));
    }

    @PluginMethod public void swipe(PluginCall call) {
        XiaotaoAccessibilityService svc = require(call);
        if (svc == null) return;
        boolean ok = svc.swipe(call.getInt("x1", 0), call.getInt("y1", 0),
            call.getInt("x2", 0), call.getInt("y2", 0), call.getInt("durationMs", 350));
        call.resolve(new JSObject().put("ok", ok));
    }

    @PluginMethod public void typeText(PluginCall call) {
        XiaotaoAccessibilityService svc = require(call);
        if (svc == null) return;
        JSArray bounds = call.getArray("bounds");
        int[] b = null;
        if (bounds != null && bounds.length() == 4) {
            try { b = new int[]{bounds.getInt(0), bounds.getInt(1), bounds.getInt(2), bounds.getInt(3)}; }
            catch (Exception ignored) { }
        }
        boolean ok = svc.typeAtBounds(b, call.getString("text", ""));
        call.resolve(new JSObject().put("ok", ok));
    }

    @PluginMethod public void globalAction(PluginCall call) {
        XiaotaoAccessibilityService svc = require(call);
        if (svc == null) return;
        call.resolve(new JSObject().put("ok", svc.global(call.getString("action", ""))));
    }

    @PluginMethod public void startSession(PluginCall call) {
        XiaotaoAccessibilityService svc = require(call);
        if (svc == null) return;
        getActivity().runOnUiThread(svc::showStopOverlay);
        call.resolve(new JSObject().put("ok", true));
    }

    @PluginMethod public void stopSession(PluginCall call) {
        XiaotaoAccessibilityService svc = XiaotaoAccessibilityService.instance;
        if (svc != null) getActivity().runOnUiThread(() -> { svc.hideStopOverlay(); svc.hideConfirm(); });
        call.resolve(new JSObject().put("ok", true));
    }

    /** 不可逆确认悬浮层；服务没开则拒绝（fail-closed）。 */
    @PluginMethod public void confirmAction(PluginCall call) {
        XiaotaoAccessibilityService svc = XiaotaoAccessibilityService.instance;
        if (svc == null) {
            call.resolve(new JSObject().put("approved", false)
                .put("reason", notConnectedReason()));
            return;
        }
        String title = call.getString("title", "确认");
        String detail = call.getString("detail", "");
        getActivity().runOnUiThread(() -> svc.showConfirm(title, detail,
            approved -> call.resolve(new JSObject().put("approved", approved))));
    }

    private XiaotaoAccessibilityService require(PluginCall call) {
        XiaotaoAccessibilityService svc = XiaotaoAccessibilityService.instance;
        if (svc == null) call.reject(notConnectedReason());
        return svc;
    }
}
