package top.caixuf.superagent.phonecontrol;

import android.accessibilityservice.AccessibilityService;
import android.accessibilityservice.GestureDescription;
import android.graphics.Color;
import android.graphics.Path;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.TextView;

import java.util.ArrayList;
import java.util.List;
import java.util.function.Consumer;

/**
 * 小桃操控 L2：无障碍代操作。用户在系统设置手动开启（侧载先过受限设置）。
 * 只做结构化快照与手势，安全闸（硬停/确认分级/预算/审计）在 JS 层单源；
 * 本层另守两条：密码节点文本不回传、悬浮急停常驻可点。
 */
public class XiaotaoAccessibilityService extends AccessibilityService {
    static volatile XiaotaoAccessibilityService instance;
    static volatile Consumer<String> emergencyListener;

    private WindowManager wm;
    private View stopOverlay;
    private View confirmOverlay;
    private Consumer<Boolean> pendingConfirm;

    @Override public void onServiceConnected() { instance = this; }
    @Override public void onInterrupt() { }
    // 系统解绑（用户关服务/OEM 回收）不一定走 onDestroy，不清 instance
    // 会留假「已连接」；只清自己，免得误清新实例。
    @Override public boolean onUnbind(android.content.Intent intent) {
        if (instance == this) instance = null;
        return super.onUnbind(intent);
    }
    @Override public void onDestroy() {
        hideStopOverlay();
        if (instance == this) instance = null;
        super.onDestroy();
    }
    @Override public void onAccessibilityEvent(AccessibilityEvent event) { }

    /** 实例是否已连上（能干活）；「用户是否开启」看 AccessibilityState。 */
    static boolean isConnected() { return instance != null; }

    // ------------------------------------------------------------ 快照
    static class Node {
        int id; String text = ""; String desc = "";
        boolean clickable; boolean editable; boolean password;
        int[] bounds = new int[4];
    }

    List<Node> snapshotNodes(int maxNodes, String[] pkgOut) {
        List<Node> out = new ArrayList<>();
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) { pkgOut[0] = ""; return out; }
        pkgOut[0] = root.getPackageName() == null ? "" : root.getPackageName().toString();
        Rect screen = new Rect(); root.getBoundsInScreen(screen);
        int[] seq = {0};
        collect(root, null, screen, maxNodes, out, seq);
        return out;
    }

    // DFS 带可点祖先：列表项文本节点本身不可点、可点的是父容器，
    // 不合并模型只能在一堆「无文本可点」里猜（2026-12-23 设置页实测）。
    // 不可见/屏外/倒置 bounds 的节点不进快照（RecyclerView 预布局项），
    // 免得点到屏外坐标还报未验证。editable 保留自身 bounds（输入定位用）。
    private void collect(AccessibilityNodeInfo n, int[] clickableAncestor,
                         Rect screen, int maxNodes, List<Node> out, int[] seq) {
        if (n == null || out.size() >= maxNodes) return;
        Rect r = new Rect(); n.getBoundsInScreen(r);
        int[] own = new int[]{r.left, r.top, r.right, r.bottom};
        int[] ancestor = n.isClickable() ? own : clickableAncestor;
        boolean visible = r.right > r.left && r.bottom > r.top
            && r.bottom > screen.top && r.top < screen.bottom
            && r.right > screen.left && r.left < screen.right;
        if (visible) {
            Node node = new Node();
            node.id = seq[0]++;
            node.password = n.isPassword();
            node.text = node.password ? "" : str(n.getText());
            node.desc = str(n.getContentDescription());
            node.editable = n.isEditable();
            node.clickable = n.isClickable() || ancestor != null;
            node.bounds = (!node.editable && !n.isClickable() && ancestor != null)
                ? ancestor : own;
            if (!node.text.isEmpty() || !node.desc.isEmpty() || node.clickable || node.editable) {
                out.add(node);
            }
        }
        for (int i = 0; i < n.getChildCount(); i++) {
            collect(n.getChild(i), ancestor, screen, maxNodes, out, seq);
        }
    }

    private static String str(CharSequence cs) { return cs == null ? "" : cs.toString(); }

    // ------------------------------------------------------------ 动作
    boolean tapAt(float x, float y) {
        Path p = new Path(); p.moveTo(x, y);
        GestureDescription g = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(p, 0, 60)).build();
        return dispatchGesture(g, null, null);
    }

    boolean swipe(float x1, float y1, float x2, float y2, long durationMs) {
        Path p = new Path(); p.moveTo(x1, y1); p.lineTo(x2, y2);
        GestureDescription g = new GestureDescription.Builder()
            .addStroke(new GestureDescription.StrokeDescription(p, 0, Math.max(80, durationMs))).build();
        return dispatchGesture(g, null, null);
    }

    /** 按 bounds 找可编辑节点并 SET_TEXT（预填不发送）。 */
    boolean typeAtBounds(int[] bounds, String text) {
        AccessibilityNodeInfo root = getRootInActiveWindow();
        if (root == null) return false;
        AccessibilityNodeInfo target = findEditable(root, bounds);
        if (target == null || target.isPassword()) return false;
        target.performAction(AccessibilityNodeInfo.ACTION_FOCUS);
        Bundle args = new Bundle();
        args.putCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE, text);
        return target.performAction(AccessibilityNodeInfo.ACTION_SET_TEXT, args);
    }

    private AccessibilityNodeInfo findEditable(AccessibilityNodeInfo n, int[] bounds) {
        if (n == null) return null;
        Rect r = new Rect(); n.getBoundsInScreen(r);
        if (n.isEditable() && bounds != null && r.left == bounds[0] && r.top == bounds[1]
                && r.right == bounds[2] && r.bottom == bounds[3]) return n;
        for (int i = 0; i < n.getChildCount(); i++) {
            AccessibilityNodeInfo found = findEditable(n.getChild(i), bounds);
            if (found != null) return found;
        }
        return null;
    }

    boolean global(String action) {
        switch (action) {
            case "back": return performGlobalAction(GLOBAL_ACTION_BACK);
            case "home": return performGlobalAction(GLOBAL_ACTION_HOME);
            case "recents": return performGlobalAction(GLOBAL_ACTION_RECENTS);
            default: return false;
        }
    }

    // ------------------------------------------------------------ 悬浮急停
    void showStopOverlay() {
        if (stopOverlay != null) return;
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        Button btn = new Button(this);
        btn.setText("小桃 · 停");
        btn.setTextColor(Color.WHITE);
        btn.setBackgroundColor(0xE6D6336C);
        btn.setOnClickListener(v -> {
            hideStopOverlay();
            Consumer<String> l = emergencyListener;
            if (l != null) l.accept("emergencyStop");
        });
        WindowManager.LayoutParams lp = overlayParams();
        lp.gravity = Gravity.TOP | Gravity.END;
        lp.x = 24; lp.y = 240;
        stopOverlay = btn;
        wm.addView(btn, lp);
    }

    void hideStopOverlay() {
        if (stopOverlay != null && wm != null) {
            try { wm.removeView(stopOverlay); } catch (Exception ignored) { }
            stopOverlay = null;
        }
    }

    // ------------------------------------------------------------ 悬浮确认
    // 目标 App 前台时 App 内弹窗看不见，不可逆确认走无障碍悬浮层。
    void showConfirm(String title, String detail, Consumer<Boolean> cb) {
        hideConfirm(); // 旧确认以拒绝 resolve，不丢回调挂死
        pendingConfirm = cb;
        // 60 秒超时自动拒绝
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
            if (pendingConfirm == cb) { hideConfirm(); }
        }, 60000);
        wm = (WindowManager) getSystemService(WINDOW_SERVICE);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setBackgroundColor(0xF21F2430);
        box.setPadding(48, 40, 48, 40);
        TextView t = new TextView(this);
        t.setText(title); t.setTextColor(Color.WHITE); t.setTextSize(18);
        TextView d = new TextView(this);
        d.setText(detail); d.setTextColor(0xFFD8DEE9); d.setTextSize(15);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        Button ok = new Button(this); ok.setText("同意");
        Button no = new Button(this); no.setText("不要");
        ok.setOnClickListener(v -> { pendingConfirm = null; hideConfirm(); cb.accept(true); });
        no.setOnClickListener(v -> { pendingConfirm = null; hideConfirm(); cb.accept(false); });
        row.addView(no); row.addView(ok);
        box.addView(t); box.addView(d); box.addView(row);
        WindowManager.LayoutParams lp = overlayParams();
        lp.gravity = Gravity.CENTER;
        lp.width = WindowManager.LayoutParams.WRAP_CONTENT;
        confirmOverlay = box;
        wm.addView(box, lp);
    }

    void hideConfirm() {
        Consumer<Boolean> pending = pendingConfirm;
        pendingConfirm = null;
        if (pending != null) pending.accept(false); // 撤框=拒绝，Promise 必 resolve
        if (confirmOverlay != null && wm != null) {
            try { wm.removeView(confirmOverlay); } catch (Exception ignored) { }
            confirmOverlay = null;
        }
    }

    private WindowManager.LayoutParams overlayParams() {
        return new WindowManager.LayoutParams(
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.WRAP_CONTENT,
            WindowManager.LayoutParams.TYPE_ACCESSIBILITY_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE,
            PixelFormat.TRANSLUCENT);
    }
}
