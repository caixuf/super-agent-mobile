package top.caixuf.superagent;

import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * App 自升级（2026-12-23）：JS 查 GitHub Release 拿到 apk 直链，
 * 本插件负责下载（进度事件）+ 校验 + 拉系统安装器覆盖安装。
 * 安全闸：URL 必须 https 且 host 在 github.com /
 * *.githubusercontent.com；下载后用 getPackageArchiveInfo 校验
 * 包名与本 App 一致、versionCode 高于当前版，不合规直接拒装。
 * 「安装未知应用」权限没给时跳系统设置页，包留在 cache/updates，
 * 用户回来点 installDownloaded 不重下。安卓不允许静默安装，
 * 系统确认弹窗由用户点，覆盖装保数据（同签名）。
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdatePlugin extends Plugin {

    private File updateDir() {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private boolean canInstall() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return true;
        return getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    public void getVersion(PluginCall call) {
        try {
            PackageInfo info = getContext().getPackageManager()
                    .getPackageInfo(getContext().getPackageName(), 0);
            JSObject ret = new JSObject();
            ret.put("versionName", info.versionName);
            ret.put("versionCode", Build.VERSION.SDK_INT >= 28
                    ? info.getLongVersionCode() : info.versionCode);
            ret.put("canInstall", canInstall());
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("读不到当前版本：" + e.getMessage());
        }
    }

    private static boolean trusted(String url) {
        try {
            URL u = new URL(url);
            if (!"https".equals(u.getProtocol())) return false;
            String host = u.getHost();
            return "github.com".equals(host)
                    || host.endsWith(".githubusercontent.com");
        } catch (Exception e) {
            return false;
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        String url = call.getString("url", "");
        String fileName = call.getString("fileName", "update.apk");
        if (!trusted(url)) {
            call.reject("下载地址不是 GitHub 的，不敢装");
            return;
        }
        // 文件名只取 basename，防路径穿越
        fileName = new File(fileName).getName();
        if (!fileName.toLowerCase().endsWith(".apk")) fileName = "update.apk";
        final File target = new File(updateDir(), fileName);
        new Thread(() -> {
            try {
                download(url, target);
                JSObject ret = verifyAndInstall(target);
                call.resolve(ret);
            } catch (Exception e) {
                call.reject(e.getMessage() != null ? e.getMessage() : "下载失败");
            }
        }, "app-update-download").start();
    }

    @PluginMethod
    public void installDownloaded(PluginCall call) {
        File[] files = updateDir().listFiles((d, n) -> n.endsWith(".apk"));
        if (files == null || files.length == 0) {
            call.reject("还没下载好，先点下载新版");
            return;
        }
        File newest = files[0];
        for (File f : files) if (f.lastModified() > newest.lastModified()) newest = f;
        try {
            call.resolve(verifyAndInstall(newest));
        } catch (Exception e) {
            call.reject(e.getMessage() != null ? e.getMessage() : "安装失败");
        }
    }

    private void download(String url, File target) throws Exception {
        File tmp = new File(target.getParent(), target.getName() + ".part");
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        conn.setInstanceFollowRedirects(true);
        conn.setConnectTimeout(20000);
        conn.setReadTimeout(60000);
        conn.setRequestProperty("User-Agent", "xiaotao-app-update");
        int code = conn.getResponseCode();
        if (code < 200 || code >= 300) {
            throw new Exception("下载失败（HTTP " + code + "），稍后再试");
        }
        // 重定向落点再验一次白名单（github 资产跳 objects.githubusercontent）
        if (!trusted(conn.getURL().toString())) {
            throw new Exception("下载被跳到非 GitHub 地址，已停下");
        }
        long total = conn.getContentLengthLong();
        long received = 0;
        long lastEmit = 0;
        try (InputStream in = conn.getInputStream();
             FileOutputStream out = new FileOutputStream(tmp)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                received += n;
                long now = System.currentTimeMillis();
                if (now - lastEmit > 300) {
                    lastEmit = now;
                    JSObject ev = new JSObject();
                    ev.put("received", received);
                    ev.put("total", total);
                    ev.put("percent", total > 0
                            ? (int) Math.min(100, received * 100 / total) : -1);
                    notifyListeners("downloadProgress", ev);
                }
            }
        } finally {
            conn.disconnect();
        }
        if (received <= 0 || (total > 0 && received != total)) {
            tmp.delete();
            throw new Exception("下载不完整，再试一次");
        }
        if (target.exists()) target.delete();
        if (!tmp.renameTo(target)) throw new Exception("下载文件保存失败");
        JSObject done = new JSObject();
        done.put("received", received);
        done.put("total", total > 0 ? total : received);
        done.put("percent", 100);
        notifyListeners("downloadProgress", done);
    }

    /** 校验包名/版本后拉安装器；没权限跳系统设置并回报。 */
    private JSObject verifyAndInstall(File apk) throws Exception {
        PackageManager pm = getContext().getPackageManager();
        PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), 0);
        if (archive == null) throw new Exception("下载的包读不出来，可能下坏了");
        if (!getContext().getPackageName().equals(archive.packageName)) {
            throw new Exception("这个包不是小桃的，不敢装");
        }
        PackageInfo current = pm.getPackageInfo(getContext().getPackageName(), 0);
        long cur = Build.VERSION.SDK_INT >= 28
                ? current.getLongVersionCode() : current.versionCode;
        long next = Build.VERSION.SDK_INT >= 28
                ? archive.getLongVersionCode() : archive.versionCode;
        if (next <= cur) throw new Exception("下载的不是更新的版本，不用装");

        JSObject ret = new JSObject();
        ret.put("versionName", archive.versionName);
        ret.put("versionCode", next);
        if (!canInstall()) {
            Intent settings = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
            settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(settings);
            ret.put("needsPermission", true);
            ret.put("installed", false);
            return ret;
        }
        Uri uri = FileProvider.getUriForFile(getContext(),
                getContext().getPackageName() + ".fileprovider", apk);
        Intent install = new Intent(Intent.ACTION_VIEW);
        install.setDataAndType(uri, "application/vnd.android.package-archive");
        install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION
                | Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(install);
        ret.put("needsPermission", false);
        ret.put("installed", true);
        return ret;
    }
}
