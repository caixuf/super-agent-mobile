package top.caixuf.superagent.secretary;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * M10 分享菜单接收：其它 App 分享文本/图片到「Super Agent 秘书」→ 加密保险箱收件箱，
 * JS 下次启动 drainNative 入捕获。无 UI、收完即退；图片本体复制进 App 私有附件目录
 * （分享方 Uri 授权是临时的，不复制就会丢），单图上限 20MB，超限明说拒绝。
 */
public class ShareCaptureActivity extends Activity {
    private static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        boolean ok = false;
        try {
            ok = handle(getIntent());
        } catch (Exception ignored) {
            ok = false;
        }
        Toast.makeText(this, ok ? "已记到秘书收件箱" : "没记上：内容为空或图片太大",
                Toast.LENGTH_SHORT).show();
        finish();
    }

    private boolean handle(Intent intent) throws Exception {
        if (intent == null) return false;
        String action = intent.getAction();
        String type = intent.getType() == null ? "" : intent.getType();
        JSONObject vault = SecretaryVault.load(this);
        JSONArray captures = vault.getJSONArray("captures");
        boolean added = false;

        if (Intent.ACTION_SEND.equals(action) && type.startsWith("text/")) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String combined = ((subject == null ? "" : subject + "\n") + (text == null ? "" : text)).trim();
            if (!combined.isEmpty()) {
                JSONObject c = new JSONObject();
                c.put("nativeId", SecretaryVault.newId("share"));
                c.put("kind", "text");
                c.put("text", combined.length() > 4000 ? combined.substring(0, 4000) : combined);
                c.put("source", "share");
                c.put("created", System.currentTimeMillis());
                captures.put(c);
                added = true;
            }
        } else if ((Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action))
                && type.startsWith("image/")) {
            java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                java.util.ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            }
            String note = intent.getStringExtra(Intent.EXTRA_TEXT);
            for (Uri uri : uris) {
                File dst = copyImage(uri);
                if (dst == null) continue;
                JSONObject c = new JSONObject();
                c.put("nativeId", SecretaryVault.newId("shareimg"));
                c.put("kind", "image");
                c.put("uri", "file://" + dst.getAbsolutePath());
                c.put("mime", type);
                c.put("text", note == null ? "" : note);
                c.put("source", "share");
                c.put("created", System.currentTimeMillis());
                captures.put(c);
                added = true;
            }
        }
        if (added) SecretaryVault.save(this, vault);
        return added;
    }

    private File copyImage(Uri uri) {
        try (InputStream in = getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            File dst = new File(SecretaryVault.attachmentDir(this),
                    SecretaryVault.newId("img") + ".jpg");
            long total = 0;
            byte[] buf = new byte[64 * 1024];
            try (FileOutputStream out = new FileOutputStream(dst)) {
                int n;
                while ((n = in.read(buf)) > 0) {
                    total += n;
                    if (total > MAX_IMAGE_BYTES) {
                        out.close();
                        //noinspection ResultOfMethodCallIgnored
                        dst.delete();
                        return null;
                    }
                    out.write(buf, 0, n);
                }
            }
            return dst;
        } catch (Exception e) {
            return null;
        }
    }
}
