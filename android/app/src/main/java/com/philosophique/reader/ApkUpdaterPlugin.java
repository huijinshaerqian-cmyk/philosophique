package com.philosophique.reader;

import android.content.Context;
import android.content.Intent;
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
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Native in-app APK downloader & installer trigger for philosophique Android.
 * Downloads APK to app cache, validates ZIP/PK header, handles Android 8+
 * REQUEST_INSTALL_PACKAGES permission prompt, and launches the system installer
 * via FileProvider so user data is preserved in-place.
 */
@CapacitorPlugin(name = "ApkUpdater")
public class ApkUpdaterPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile String lastDownloadedApkPath = null;

    private void emitProgress(String stage, int pct, long received, long total) {
        JSObject data = new JSObject();
        data.put("stage", stage);
        data.put("pct", pct);
        data.put("received", received);
        data.put("total", total);
        notifyListeners("progress", data);
    }

    private File downloadWithRedirects(String rawUrl, File dest, int redirectsLeft) throws Exception {
        String current = rawUrl;
        for (int hop = 0; hop <= redirectsLeft; hop++) {
            HttpURLConnection conn = (HttpURLConnection) new URL(current).openConnection();
            conn.setInstanceFollowRedirects(false);
            conn.setConnectTimeout(20000);
            conn.setReadTimeout(60000);
            conn.setRequestProperty("User-Agent", "philosophique-updater-android");
            int code = conn.getResponseCode();
            if (code >= 300 && code < 400) {
                String loc = conn.getHeaderField("Location");
                conn.disconnect();
                if (loc == null || loc.isEmpty()) {
                    throw new Exception("重定向地址为空 (HTTP " + code + ")");
                }
                current = new URL(new URL(current), loc).toString();
                continue;
            }
            if (code != HttpURLConnection.HTTP_OK) {
                conn.disconnect();
                throw new Exception("下载失败 (HTTP " + code + ")");
            }

            long total = conn.getContentLengthLong();
            long received = 0;
            long lastEmit = 0;
            try (InputStream in = conn.getInputStream();
                 FileOutputStream out = new FileOutputStream(dest)) {
                byte[] buf = new byte[16 * 1024];
                int n;
                while ((n = in.read(buf)) != -1) {
                    out.write(buf, 0, n);
                    received += n;
                    long now = System.currentTimeMillis();
                    if (now - lastEmit >= 120 || (total > 0 && received >= total)) {
                        lastEmit = now;
                        int pct = total > 0 ? (int) Math.min(100, Math.round((received * 100.0) / total)) : 0;
                        emitProgress("downloading", pct, received, Math.max(0, total));
                    }
                }
                out.flush();
            } finally {
                conn.disconnect();
            }
            return dest;
        }
        throw new Exception("下载重定向次数过多");
    }

    private boolean isValidApk(File file) {
        if (file == null || !file.exists() || file.length() < 1024 * 1024) {
            return false;
        }
        try (FileInputStream fis = new FileInputStream(file)) {
            byte[] hdr = new byte[4];
            if (fis.read(hdr) != 4) return false;
            return hdr[0] == 0x50 && hdr[1] == 0x4b && hdr[2] == 0x03 && hdr[3] == 0x04;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean canInstallPackages(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            PackageManager pm = ctx.getPackageManager();
            return pm != null && pm.canRequestPackageInstalls();
        }
        return true;
    }

    private void launchInstaller(Context ctx, File apkFile) {
        String authority = ctx.getPackageName() + ".fileprovider";
        Uri apkUri = FileProvider.getUriForFile(ctx, authority, apkFile);
        Intent intent = new Intent(Intent.ACTION_VIEW);
        intent.setDataAndType(apkUri, "application/vnd.android.package-archive");
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(intent);
    }

    private void openInstallPermissionSettings(Context ctx) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Intent intent = new Intent(
                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                Uri.parse("package:" + ctx.getPackageName())
            );
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            ctx.startActivity(intent);
        }
    }

    @PluginMethod
    public void downloadAndInstall(PluginCall call) {
        final String url = call.getString("url", "").trim();
        final String rawVer = call.getString("version", "latest").trim();
        final String version = rawVer.replaceAll("[^a-zA-Z0-9._-]", "");

        if (url.isEmpty() || (!url.startsWith("https://") && !url.startsWith("http://"))) {
            call.reject("无效的 APK 下载地址");
            return;
        }

        final Context ctx = getContext();
        executor.execute(() -> {
            try {
                File dir = new File(ctx.getCacheDir(), "updates");
                if (!dir.exists()) dir.mkdirs();
                // Clean old cached APKs
                File[] old = dir.listFiles();
                if (old != null) {
                    for (File f : old) {
                        if (f.isFile() && f.getName().endsWith(".apk")) {
                            f.delete();
                        }
                    }
                }
                File dest = new File(dir, "philosophique-v" + version + ".apk");
                emitProgress("downloading", 0, 0, 0);
                downloadWithRedirects(url, dest, 6);

                if (!isValidApk(dest)) {
                    dest.delete();
                    call.reject("下载的 APK 不完整或无效，请切换国内加速通道重试。");
                    return;
                }

                lastDownloadedApkPath = dest.getAbsolutePath();

                if (!canInstallPackages(ctx)) {
                    emitProgress("permission", 100, dest.length(), dest.length());
                    openInstallPermissionSettings(ctx);
                    JSObject ret = new JSObject();
                    ret.put("status", "needs_permission");
                    ret.put("message", "已下载完成。请在系统设置中允许本应用「安装未知应用」，返回后再点一次「安装已下载更新」。");
                    call.resolve(ret);
                    return;
                }

                emitProgress("installing", 100, dest.length(), dest.length());
                launchInstaller(ctx, dest);
                JSObject ret = new JSObject();
                ret.put("status", "installing");
                call.resolve(ret);
            } catch (Exception e) {
                call.reject("更新失败：" + (e.getMessage() != null ? e.getMessage() : e.toString()));
            }
        });
    }

    @PluginMethod
    public void installCachedApk(PluginCall call) {
        final Context ctx = getContext();
        String path = lastDownloadedApkPath;
        if (path == null) {
            call.reject("尚未有已下载的更新包，请重新点击更新。");
            return;
        }
        File dest = new File(path);
        if (!isValidApk(dest)) {
            call.reject("缓存的更新包已失效，请重新下载。");
            return;
        }
        if (!canInstallPackages(ctx)) {
            openInstallPermissionSettings(ctx);
            JSObject ret = new JSObject();
            ret.put("status", "needs_permission");
            ret.put("message", "请先开启「允许安装未知应用」权限。");
            call.resolve(ret);
            return;
        }
        emitProgress("installing", 100, dest.length(), dest.length());
        launchInstaller(ctx, dest);
        JSObject ret = new JSObject();
        ret.put("status", "installing");
        call.resolve(ret);
    }
}
