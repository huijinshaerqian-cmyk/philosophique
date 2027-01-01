package com.philosophique.reader;

import android.util.Base64;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.RandomAccessFile;
import java.util.List;
import org.json.JSONObject;

@CapacitorPlugin(name = "WidgetBridge")
public class WidgetBridgePlugin extends Plugin {

    @PluginMethod
    public void updateWidgetData(PluginCall call) {
        String recentJson = null;
        String setsJson = null;
        if (call.getData().has("recentBooks")) {
            Object val = call.getData().opt("recentBooks");
            if (val != null) recentJson = val.toString();
        }
        if (call.getData().has("studySets")) {
            Object val = call.getData().opt("studySets");
            if (val != null) setsJson = val.toString();
        }
        Integer opacity = call.getData().has("opacity") ? call.getInt("opacity") : null;
        String themeMode = call.getString("themeMode");

        WidgetStore.saveData(getContext(), recentJson, setsJson, opacity, themeMode);

        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }

    @PluginMethod
    public void getWidgetPrefs(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("opacity", WidgetStore.getOpacityPercent(getContext()));
        ret.put("themeMode", WidgetStore.getThemeMode(getContext()));
        call.resolve(ret);
    }

    @PluginMethod
    public void saveCoverThumbnail(PluginCall call) {
        String docId = call.getString("docId", "");
        String base64 = call.getString("base64", "");
        if (docId == null || docId.trim().isEmpty() || base64 == null || base64.isEmpty()) {
            call.reject("Missing docId or base64");
            return;
        }
        int comma = base64.indexOf(',');
        String pure = comma >= 0 ? base64.substring(comma + 1) : base64;
        try {
            byte[] bytes = Base64.decode(pure, Base64.DEFAULT);
            boolean saved = WidgetStore.saveCoverBytes(getContext(), docId, bytes);
            if (saved) {
                WidgetStore.refreshAllWidgets(getContext());
            }
            JSObject ret = new JSObject();
            ret.put("ok", saved);
            call.resolve(ret);
        } catch (Throwable err) {
            call.reject("Decode cover failed: " + err.getMessage());
        }
    }

    @PluginMethod
    public void getPendingLaunchActions(PluginCall call) {
        List<JSONObject> list = WidgetStore.consumeLaunchActions();
        JSArray arr = new JSArray();
        for (JSONObject obj : list) {
            arr.put(obj);
        }
        JSObject ret = new JSObject();
        ret.put("actions", arr);
        call.resolve(ret);
    }

    @PluginMethod
    public void readSharedImportChunk(PluginCall call) {
        String filePath = call.getString("filePath", "");
        long offset = call.getLong("offset", 0L);
        int length = call.getInt("length", 2 * 1024 * 1024);
        if (filePath == null || filePath.isEmpty()) {
            call.reject("Missing filePath");
            return;
        }
        try {
            File target = new File(filePath).getCanonicalFile();
            File allowedDir = new File(getContext().getCacheDir(), "shared_imports").getCanonicalFile();
            if (!target.getPath().startsWith(allowedDir.getPath() + File.separator) || !target.exists()) {
                call.reject("Shared file not found");
                return;
            }
            long totalSize = target.length();
            if (offset >= totalSize) {
                JSObject ret = new JSObject();
                ret.put("base64", "");
                ret.put("totalSize", totalSize);
                ret.put("bytesRead", 0);
                ret.put("done", true);
                call.resolve(ret);
                return;
            }
            int toRead = (int) Math.min(Math.max(1024, length), Math.min(4 * 1024 * 1024, totalSize - offset));
            byte[] buf = new byte[toRead];
            int read;
            try (RandomAccessFile raf = new RandomAccessFile(target, "r")) {
                raf.seek(offset);
                read = raf.read(buf, 0, toRead);
            }
            if (read < 0) read = 0;
            String b64 = read > 0 ? Base64.encodeToString(buf, 0, read, Base64.NO_WRAP) : "";
            JSObject ret = new JSObject();
            ret.put("base64", b64);
            ret.put("totalSize", totalSize);
            ret.put("bytesRead", read);
            ret.put("done", offset + read >= totalSize);
            call.resolve(ret);
        } catch (Throwable err) {
            call.reject("Read shared file failed: " + err.getMessage());
        }
    }

    @PluginMethod
    public void deleteSharedImportFile(PluginCall call) {
        String filePath = call.getString("filePath", "");
        try {
            if (filePath != null && !filePath.isEmpty()) {
                File target = new File(filePath).getCanonicalFile();
                File allowedDir = new File(getContext().getCacheDir(), "shared_imports").getCanonicalFile();
                if (target.getPath().startsWith(allowedDir.getPath() + File.separator) && target.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                }
            }
        } catch (Throwable ignored) {
            // best effort cleanup
        }
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
