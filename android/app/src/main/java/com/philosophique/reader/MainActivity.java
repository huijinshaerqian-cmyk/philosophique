package com.philosophique.reader;

import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.ActionMode;
import android.view.KeyEvent;
import android.view.Menu;
import android.view.MenuInflater;
import android.view.MotionEvent;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.PopupMenu;
import com.getcapacitor.BridgeActivity;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private volatile boolean suppressSelectionMenu = false;
    private volatile boolean stylusLearnMode = false;
    private volatile Set<Integer> boundStylusKeyCodes = new HashSet<>();
    private int lastStylusButtonState = 0;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EmbeddedWebViewPlugin.class);
        registerPlugin(GoogleOAuthPlugin.class);
        registerPlugin(ApkUpdaterPlugin.class);
        registerPlugin(WidgetBridgePlugin.class);
        super.onCreate(savedInstanceState);

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().addJavascriptInterface(new NativeUiBridge(), "SrNativeUI");
            }
        } catch (Throwable ignored) {
            // Best-effort bridge registration
        }

        handleIncomingIntent(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    private void notifyJsLaunchActionReady() {
        runOnUiThread(() -> {
            try {
                if (getBridge() == null || getBridge().getWebView() == null) return;
                getBridge()
                    .getWebView()
                    .evaluateJavascript(
                        "window.dispatchEvent(new CustomEvent('sr:native-launch-action'));",
                        null
                    );
            } catch (Throwable ignored) {
                // ignore if WebView not yet initialized; JS will also poll on mount
            }
        });
    }

    @SuppressWarnings("deprecation")
    private void handleIncomingIntent(Intent intent) {
        if (intent == null) return;

        // 1. Desktop Widget deep-link actions (open_doc / open_set / import_file)
        String widgetAction = intent.getStringExtra(WidgetStore.EXTRA_WIDGET_ACTION);
        if (widgetAction != null && !widgetAction.trim().isEmpty()) {
            try {
                JSONObject payload = new JSONObject();
                payload.put("action", widgetAction.trim());
                String setId = intent.getStringExtra(WidgetStore.EXTRA_STUDY_SET_ID);
                String docId = intent.getStringExtra(WidgetStore.EXTRA_DOC_ID);
                if (setId != null && !setId.isEmpty()) payload.put("studySetId", setId);
                if (docId != null && !docId.isEmpty()) payload.put("docId", docId);
                WidgetStore.enqueueLaunchAction(payload);
                notifyJsLaunchActionReady();
            } catch (Throwable ignored) {
                // ignore
            }
            intent.removeExtra(WidgetStore.EXTRA_WIDGET_ACTION);
            return;
        }

        // 2. Android system "Open With" (ACTION_VIEW) or "Share To" (ACTION_SEND / ACTION_SEND_MULTIPLE)
        String action = intent.getAction();
        final ArrayList<Uri> uris = new ArrayList<>();
        if (Intent.ACTION_VIEW.equals(action)) {
            Uri data = intent.getData();
            if (data != null) uris.add(data);
        } else if (Intent.ACTION_SEND.equals(action)) {
            Uri stream = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (stream != null) uris.add(stream);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) uris.addAll(list);
        }

        if (uris.isEmpty()) return;
        final String fallbackMime = intent.getType() != null ? intent.getType() : "application/pdf";
        // Clear so activity recreation won't duplicate import
        intent.setAction(Intent.ACTION_MAIN);
        intent.setData(null);
        intent.removeExtra(Intent.EXTRA_STREAM);

        new Thread(() -> {
            File dir = new File(getCacheDir(), "shared_imports");
            if (!dir.exists()) {
                //noinspection ResultOfMethodCallIgnored
                dir.mkdirs();
            }
            for (Uri uri : uris) {
                if (uri == null) continue;
                try {
                    String mime = getContentResolver().getType(uri);
                    if (mime == null || mime.isEmpty()) mime = fallbackMime;
                    String displayName = resolveDisplayName(uri, mime);
                    String safeName = displayName.replaceAll("[\\\\/:*?\"<>|]", "_");
                    File outFile = new File(dir, System.currentTimeMillis() + "_" + safeName);
                    try (
                        InputStream in = getContentResolver().openInputStream(uri);
                        FileOutputStream out = new FileOutputStream(outFile)
                    ) {
                        if (in == null) continue;
                        byte[] buf = new byte[65536];
                        int len;
                        while ((len = in.read(buf)) > 0) {
                            out.write(buf, 0, len);
                        }
                        out.flush();
                    }
                    if (outFile.length() == 0) {
                        //noinspection ResultOfMethodCallIgnored
                        outFile.delete();
                        continue;
                    }
                    JSONObject payload = new JSONObject();
                    payload.put("action", WidgetStore.ACTION_IMPORT_SHARED);
                    payload.put("filePath", outFile.getAbsolutePath());
                    payload.put("fileName", displayName);
                    payload.put("mimeType", mime);
                    payload.put("size", outFile.length());
                    WidgetStore.enqueueLaunchAction(payload);
                    notifyJsLaunchActionReady();
                } catch (Throwable ignored) {
                    // skip unreadable uri
                }
            }
        }).start();
    }

    private String resolveDisplayName(Uri uri, String mime) {
        String name = null;
        try (Cursor cursor = getContentResolver().query(uri, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (cursor != null && cursor.moveToFirst()) {
                int idx = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0) name = cursor.getString(idx);
            }
        } catch (Throwable ignored) {
            // fallback to URI path
        }
        if (name == null || name.trim().isEmpty()) {
            String seg = uri.getLastPathSegment();
            if (seg != null) {
                int slash = seg.lastIndexOf('/');
                name = slash >= 0 ? seg.substring(slash + 1) : seg;
            }
        }
        if (name == null || name.trim().isEmpty()) {
            name = "共享文档_" + (System.currentTimeMillis() % 100000);
        }
        name = name.trim();
        String lower = name.toLowerCase();
        boolean hasExt = lower.endsWith(".pdf")
            || lower.endsWith(".epub")
            || lower.endsWith(".docx")
            || lower.endsWith(".md")
            || lower.endsWith(".markdown")
            || lower.endsWith(".txt")
            || lower.endsWith(".html")
            || lower.endsWith(".htm");
        if (!hasExt) {
            if (mime != null && mime.contains("epub")) name += ".epub";
            else if (mime != null && mime.contains("wordprocessingml")) name += ".docx";
            else if (mime != null && mime.contains("markdown")) name += ".md";
            else if (mime != null && mime.startsWith("text/plain")) name += ".txt";
            else name += ".pdf";
        }
        return name;
    }

    private final class NativeUiBridge {
        @JavascriptInterface
        public void setSuppressSelectionMenu(boolean suppress) {
            suppressSelectionMenu = suppress;
        }

        @JavascriptInterface
        public boolean isSuppressSelectionMenu() {
            return suppressSelectionMenu;
        }

        @JavascriptInterface
        public void setStylusLearnMode(boolean enabled) {
            stylusLearnMode = enabled;
        }

        @JavascriptInterface
        public void setStylusBoundKeys(String csv) {
            Set<Integer> next = new HashSet<>();
            if (csv != null && !csv.trim().isEmpty()) {
                for (String part : csv.split(",")) {
                    try {
                        next.add(Integer.parseInt(part.trim()));
                    } catch (NumberFormatException ignored) {
                        // ignore invalid entry
                    }
                }
            }
            boundStylusKeyCodes = next;
        }
    }

    private boolean isStylusKeyCode(int keyCode) {
        // KEYCODE_STYLUS_BUTTON_PRIMARY = 310, SECONDARY = 311, TAIL = 312, TERTIARY = 313
        return keyCode == 310 || keyCode == 311 || keyCode == 312 || keyCode == 313;
    }

    private String stylusKeyLabel(int keyCode) {
        switch (keyCode) {
            case 310: return "KEYCODE_STYLUS_BUTTON_PRIMARY";
            case 311: return "KEYCODE_STYLUS_BUTTON_SECONDARY";
            case 312: return "KEYCODE_STYLUS_BUTTON_TAIL";
            case 313: return "KEYCODE_STYLUS_BUTTON_TERTIARY";
            default:
                try {
                    return KeyEvent.keyCodeToString(keyCode);
                } catch (Throwable ignored) {
                    return "KEY_" + keyCode;
                }
        }
    }

    private String stylusButtonLabel(int bit) {
        switch (bit) {
            case MotionEvent.BUTTON_STYLUS_PRIMARY: return "BUTTON_STYLUS_PRIMARY";
            case MotionEvent.BUTTON_STYLUS_SECONDARY: return "BUTTON_STYLUS_SECONDARY";
            case MotionEvent.BUTTON_SECONDARY: return "BUTTON_SECONDARY";
            case MotionEvent.BUTTON_TERTIARY: return "BUTTON_TERTIARY";
            case MotionEvent.BUTTON_BACK: return "BUTTON_BACK";
            case MotionEvent.BUTTON_FORWARD: return "BUTTON_FORWARD";
            default: return "BTN_" + bit;
        }
    }

    private void emitStylusEventToJs(final String kind, final int code, final String label) {
        runOnUiThread(() -> {
            try {
                if (getBridge() == null || getBridge().getWebView() == null) return;
                String safeLabel = label == null ? "" : label.replace("\\", "\\\\").replace("'", "\\'");
                String js = "window.dispatchEvent(new CustomEvent('sr:stylus-button',{detail:{kind:'"
                    + kind + "',code:" + code + ",label:'" + safeLabel + "'}}));";
                getBridge().getWebView().evaluateJavascript(js, null);
            } catch (Throwable ignored) {
                // ignore if WebView is tearing down
            }
        });
    }

    private void inspectStylusButtons(MotionEvent event) {
        if (event == null || event.getPointerCount() == 0) return;
        int toolType = event.getToolType(0);
        if (toolType != MotionEvent.TOOL_TYPE_STYLUS && toolType != MotionEvent.TOOL_TYPE_ERASER) {
            return;
        }
        int action = event.getActionMasked();
        if (action == MotionEvent.ACTION_CANCEL || action == MotionEvent.ACTION_HOVER_EXIT) {
            lastStylusButtonState = 0;
            return;
        }
        int state = event.getButtonState();
        int newlyPressed = state & ~lastStylusButtonState;
        lastStylusButtonState = state;
        if (newlyPressed == 0) return;

        int[] bits = new int[] {
            MotionEvent.BUTTON_STYLUS_PRIMARY,
            MotionEvent.BUTTON_STYLUS_SECONDARY,
            MotionEvent.BUTTON_SECONDARY,
            MotionEvent.BUTTON_TERTIARY,
            MotionEvent.BUTTON_BACK,
            MotionEvent.BUTTON_FORWARD,
        };
        for (int bit : bits) {
            if ((newlyPressed & bit) != 0) {
                emitStylusEventToJs("button", bit, stylusButtonLabel(bit));
            }
        }
    }

    @Override
    public boolean dispatchGenericMotionEvent(MotionEvent event) {
        inspectStylusButtons(event);
        return super.dispatchGenericMotionEvent(event);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent event) {
        inspectStylusButtons(event);
        return super.dispatchTouchEvent(event);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event != null && event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
            int code = event.getKeyCode();
            boolean isSystemNav = code == KeyEvent.KEYCODE_BACK
                || code == KeyEvent.KEYCODE_HOME
                || code == KeyEvent.KEYCODE_APP_SWITCH
                || code == KeyEvent.KEYCODE_POWER
                || code == KeyEvent.KEYCODE_VOLUME_UP
                || code == KeyEvent.KEYCODE_VOLUME_DOWN;
            boolean stylusKnown = isStylusKeyCode(code);
            boolean customBound = boundStylusKeyCodes.contains(code);

            if (stylusLearnMode && !isSystemNav) {
                emitStylusEventToJs("key", code, stylusKeyLabel(code));
                return true;
            }
            if (stylusKnown || customBound) {
                emitStylusEventToJs("key", code, stylusKeyLabel(code));
                return true;
            }
        }
        return super.dispatchKeyEvent(event);
    }

    private boolean shouldSuppressSelectionMenu(int type) {
        if (!suppressSelectionMenu) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            return type == ActionMode.TYPE_FLOATING;
        }
        return true;
    }

    private ActionMode createSilentActionMode(ActionMode.Callback callback, int type) {
        WebView webView = getBridge() != null ? getBridge().getWebView() : null;
        if (webView == null) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                return super.onWindowStartingActionMode(callback, type);
            }
            return super.onWindowStartingActionMode(callback);
        }
        SilentActionMode mode = new SilentActionMode(callback, type, webView);
        boolean created = false;
        try {
            created = callback.onCreateActionMode(mode, mode.getMenu());
        } catch (Throwable ignored) {
            created = false;
        }
        if (!created) {
            return null;
        }
        try {
            callback.onPrepareActionMode(mode, mode.getMenu());
        } catch (Throwable ignored) {
            // Ignore OEM callback quirks
        }
        return mode;
    }

    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback) {
        if (suppressSelectionMenu && callback != null) {
            int modeType = Build.VERSION.SDK_INT >= Build.VERSION_CODES.M ? ActionMode.TYPE_PRIMARY : 0;
            ActionMode silent = createSilentActionMode(callback, modeType);
            if (silent != null) return silent;
        }
        return super.onWindowStartingActionMode(callback);
    }

    @Override
    public ActionMode onWindowStartingActionMode(ActionMode.Callback callback, int type) {
        if (shouldSuppressSelectionMenu(type) && callback != null) {
            ActionMode silent = createSilentActionMode(callback, type);
            if (silent != null) return silent;
        }
        return super.onWindowStartingActionMode(callback, type);
    }

    @Override
    public void onActionModeStarted(ActionMode mode) {
        if (mode instanceof SilentActionMode) {
            return;
        }
        if (suppressSelectionMenu && mode != null) {
            boolean isFloating = Build.VERSION.SDK_INT < Build.VERSION_CODES.M
                || mode.getType() == ActionMode.TYPE_FLOATING;
            if (isFloating) {
                try {
                    Menu menu = mode.getMenu();
                    if (menu != null) {
                        menu.clear();
                    }
                } catch (Throwable ignored) {
                    // Ignore OEM menu restrictions
                }
                return;
            }
        }
        super.onActionModeStarted(mode);
    }

    /**
     * No-op ActionMode that keeps Chromium WebView's text selection and teardrop handles
     * alive without displaying the Android system floating toolbar (Copy/Share/Translate/etc.).
     */
    private final class SilentActionMode extends ActionMode {
        private final ActionMode.Callback callback;
        private final int modeType;
        private final Menu emptyMenu;
        private boolean finished = false;
        private Object tag;

        SilentActionMode(ActionMode.Callback callback, int modeType, View anchor) {
            this.callback = callback;
            this.modeType = modeType;
            this.emptyMenu = new PopupMenu(MainActivity.this, anchor).getMenu();
        }

        @Override
        public void setTitle(CharSequence title) {
        }

        @Override
        public void setTitle(int resId) {
        }

        @Override
        public void setSubtitle(CharSequence subtitle) {
        }

        @Override
        public void setSubtitle(int resId) {
        }

        @Override
        public void setCustomView(View view) {
        }

        @Override
        public void invalidate() {
        }

        @Override
        public void finish() {
            if (finished) return;
            finished = true;
            try {
                callback.onDestroyActionMode(this);
            } catch (Throwable ignored) {
                // Ignore WebView teardown races
            }
        }

        @Override
        public Menu getMenu() {
            return emptyMenu;
        }

        @Override
        public CharSequence getTitle() {
            return "";
        }

        @Override
        public CharSequence getSubtitle() {
            return "";
        }

        @Override
        public View getCustomView() {
            return null;
        }

        @Override
        public MenuInflater getMenuInflater() {
            return MainActivity.this.getMenuInflater();
        }

        @Override
        public int getType() {
            return modeType;
        }

        @Override
        public void setTag(Object tag) {
            this.tag = tag;
        }

        @Override
        public Object getTag() {
            return tag;
        }
    }
}
