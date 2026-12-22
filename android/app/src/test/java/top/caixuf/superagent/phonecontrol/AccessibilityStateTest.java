package top.caixuf.superagent.phonecontrol;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/**
 * ENABLED_ACCESSIBILITY_SERVICES 解析回归（真机 bug：开了仍报未开启）。
 * 全限定名/短名/大小写/多服务列表都必须认；异包同类名、前缀相近不算。
 */
public class AccessibilityStateTest {
    private static final String PKG = "top.caixuf.superagent";
    private static final String CLS = AccessibilityState.SERVICE_CLASS;

    private boolean match(String raw) {
        return AccessibilityState.matchesEnabledServices(raw, PKG, CLS);
    }

    @Test public void fullQualifiedName() {
        assertTrue(match("top.caixuf.superagent/"
            + "top.caixuf.superagent.phonecontrol.XiaotaoAccessibilityService"));
    }

    @Test public void shortName() {
        assertTrue(match("top.caixuf.superagent/.phonecontrol.XiaotaoAccessibilityService"));
    }

    @Test public void amongOtherServices() {
        assertTrue(match("com.example/com.example.OtherService:"
            + "top.caixuf.superagent/.phonecontrol.XiaotaoAccessibilityService:"
            + "com.talkback/.TalkBackService"));
    }

    @Test public void caseAndWhitespaceTolerant() {
        assertTrue(match(" Top.Caixuf.SuperAgent/.PhoneControl.XiaotaoAccessibilityService "));
        assertTrue(match("TOP.CAIXUF.SUPERAGENT/"
            + "TOP.CAIXUF.SUPERAGENT.PHONECONTROL.XIAOTAOACCESSIBILITYSERVICE"));
    }

    @Test public void notEnabledCases() {
        assertFalse(match(null));
        assertFalse(match(""));
        assertFalse(match("com.example/com.example.OtherService"));
        // 同类名异包不算
        assertFalse(match("com.evil/com.evil.phonecontrol.XiaotaoAccessibilityService"));
        assertFalse(match("com.evil/.phonecontrol.XiaotaoAccessibilityService"));
        // 类名前缀相近不算
        assertFalse(match("top.caixuf.superagent/"
            + "top.caixuf.superagent.phonecontrol.XiaotaoAccessibilityService2"));
        // 残缺项不炸不误判
        assertFalse(match("top.caixuf.superagent"));
        assertFalse(match("top.caixuf.superagent/"));
        assertFalse(match(":/:"));
    }

    @Test public void componentMatch() {
        assertTrue(AccessibilityState.matchesComponent(
            PKG, ".phonecontrol.XiaotaoAccessibilityService", PKG, CLS));
        assertTrue(AccessibilityState.matchesComponent(PKG, CLS, PKG, CLS));
        assertFalse(AccessibilityState.matchesComponent(
            "com.evil", CLS, PKG, CLS));
        assertFalse(AccessibilityState.matchesComponent(null, CLS, PKG, CLS));
    }
}
