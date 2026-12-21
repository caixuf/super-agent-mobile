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
import java.util.ArrayList;
import java.util.List;

/**
 * M10 分享菜单接收：其它 App 分享文本/图片到「Super Agent 秘书」→ 加密保险箱收件箱，
 * JS 下次启动 drainNative 入捕获。无 UI、收完即退；图片本体复制进 App 私有附件目录
 * （分享方 Uri 授权是临时的，不复制就会丢）。
 *
 * 防灌上限（评审 P1-10）：任意 App 可直发 Intent 绕过分享 UI，故总量封顶——
 * captures 总数 ≤ SecretaryVault.MAX_CAPTURES、单批图片 ≤ MAX_SHARE_IMAGES 张、
 * 单图 ≤ 20MB、单批 ≤ MAX_SHARE_BATCH_BYTES、附件目录总量 ≤
 * MAX_ATTACHMENT_TOTAL_BYTES。超限整批拒绝并明说，不部分落盘灌爆磁盘。
 * 保险箱写入走 SecretaryVault.update 事务（并发不丢更新）。
 */
public class ShareCaptureActivity extends Activity {
    private static final long MAX_IMAGE_BYTES = 20L * 1024 * 1024;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        String result;
        try {
            result = handle(getIntent());
        } catch (Exception e) {
            result = "没记上：秘书收件箱暂时不可用";
        }
        Toast.makeText(this, result, Toast.LENGTH_SHORT).show();
        finish();
    }

    /** 返回给用户看的结果文案（成功/拒绝原因明说）。 */
    private String handle(Intent intent) throws Exception {
        if (intent == null) return "没记上：内容为空";
        String action = intent.getAction();
        String type = intent.getType() == null ? "" : intent.getType();

        if (Intent.ACTION_SEND.equals(action) && type.startsWith("text/")) {
            String text = intent.getStringExtra(Intent.EXTRA_TEXT);
            String subject = intent.getStringExtra(Intent.EXTRA_SUBJECT);
            String combined = ((subject == null ? "" : subject + "\n") + (text == null ? "" : text)).trim();
            if (combined.isEmpty()) return "没记上：内容为空";
            String clipped = combined.length() > 4000 ? combined.substring(0, 4000) : combined;
            boolean[] added = {false};
            SecretaryVault.update(this, vault -> {
                JSONArray captures = vault.getJSONArray("captures");
                if (captures.length() >= SecretaryVault.MAX_CAPTURES) return;
                JSONObject c = new JSONObject();
                c.put("nativeId", SecretaryVault.newId("share"));
                c.put("kind", "text");
                c.put("text", clipped);
                c.put("source", "share");
                c.put("created", System.currentTimeMillis());
                captures.put(c);
                added[0] = true;
            });
            return added[0] ? "已记到秘书收件箱" : "没记上：秘书收件箱已满，请先打开 App 处理";
        }

        if ((Intent.ACTION_SEND.equals(action) || Intent.ACTION_SEND_MULTIPLE.equals(action))
                && type.startsWith("image/")) {
            ArrayList<Uri> uris = new ArrayList<>();
            if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
                ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
                if (list != null) uris.addAll(list);
            } else {
                Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
                if (u != null) uris.add(u);
            }
            if (uris.isEmpty()) return "没记上：没有图片";
            if (uris.size() > SecretaryVault.MAX_SHARE_IMAGES) {
                return "没记上：一次最多分享 " + SecretaryVault.MAX_SHARE_IMAGES + " 张图片";
            }
            // 附件总量按批后总量判定（P2）：存量 + 本批不得超上限，复制时
            // cap 同时受单批与总量剩余约束，199MB 存量再进 50MB 一批会被拒
            long existingBytes = SecretaryVault.attachmentTotalBytes(this);
            if (existingBytes >= SecretaryVault.MAX_ATTACHMENT_TOTAL_BYTES) {
                return "没记上：附件空间已满，请先清理旧附件";
            }
            String rawNote = intent.getStringExtra(Intent.EXTRA_TEXT);
            // 图片分享 note 截断 4000 对齐文本分享（P2），防保险箱被灌大
            String note = rawNote == null ? ""
                    : rawNote.length() > 4000 ? rawNote.substring(0, 4000) : rawNote;
            List<File> copied = new ArrayList<>();
            long batchBytes = 0;
            for (Uri uri : uris) {
                long cap = Math.min(SecretaryVault.MAX_SHARE_BATCH_BYTES - batchBytes,
                        SecretaryVault.MAX_ATTACHMENT_TOTAL_BYTES - existingBytes - batchBytes);
                File dst = cap > 0 ? copyImage(uri, cap) : null;
                if (dst == null) {
                    for (File f : copied) { //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                    return "没记上：图片太大或附件空间不足（单图上限 20MB、单批上限 50MB、附件总量上限 200MB）";
                }
                batchBytes += dst.length();
                copied.add(dst);
            }
            boolean[] added = {false};
            SecretaryVault.update(this, vault -> {
                JSONArray captures = vault.getJSONArray("captures");
                if (captures.length() + copied.size() > SecretaryVault.MAX_CAPTURES) return;
                for (File dst : copied) {
                    JSONObject c = new JSONObject();
                    c.put("nativeId", SecretaryVault.newId("shareimg"));
                    c.put("kind", "image");
                    c.put("uri", "file://" + dst.getAbsolutePath());
                    c.put("mime", type);
                    c.put("text", note);
                    c.put("source", "share");
                    c.put("created", System.currentTimeMillis());
                    captures.put(c);
                }
                added[0] = true;
            });
            if (!added[0]) {
                for (File f : copied) { //noinspection ResultOfMethodCallIgnored
                    f.delete();
                }
                return "没记上：秘书收件箱已满，请先打开 App 处理";
            }
            return "已记到秘书收件箱";
        }
        return "没记上：暂不支持这类分享";
    }

    private File copyImage(Uri uri, long batchRemaining) {
        long cap = Math.min(MAX_IMAGE_BYTES, batchRemaining);
        if (cap <= 0) return null;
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
                    if (total > cap) {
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
