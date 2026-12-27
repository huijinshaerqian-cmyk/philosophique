package com.philosophique.reader;

import android.os.Build;
import android.os.Bundle;
import android.view.ActionMode;
import android.view.Menu;
import android.view.MenuInflater;
import android.view.View;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.PopupMenu;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    private volatile boolean suppressSelectionMenu = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(EmbeddedWebViewPlugin.class);
        registerPlugin(GoogleOAuthPlugin.class);
        super.onCreate(savedInstanceState);

        try {
            if (getBridge() != null && getBridge().getWebView() != null) {
                getBridge().getWebView().addJavascriptInterface(new NativeUiBridge(), "SrNativeUI");
            }
        } catch (Throwable ignored) {
            // Best-effort bridge registration
        }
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
