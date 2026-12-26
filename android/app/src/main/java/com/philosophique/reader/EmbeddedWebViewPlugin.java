package com.philosophique.reader;

import android.annotation.SuppressLint;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
import android.util.DisplayMetrics;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "EmbeddedWebView")
public class EmbeddedWebViewPlugin extends Plugin {
    private WebView overlayWebView;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private int dpToPx(double dp) {
        DisplayMetrics dm = getContext().getResources().getDisplayMetrics();
        return (int) Math.round(dp * dm.density);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @PluginMethod
    public void open(PluginCall call) {
        final String url = call.getString("url", "https://gemini.google.com/app");
        final double x = call.getDouble("x", 0.0);
        final double y = call.getDouble("y", 0.0);
        final double width = call.getDouble("width", 360.0);
        final double height = call.getDouble("height", 600.0);

        mainHandler.post(() -> {
            try {
                ViewGroup root = getActivity().findViewById(android.R.id.content);
                if (overlayWebView == null) {
                    overlayWebView = new WebView(getActivity());
                    overlayWebView.setBackgroundColor(Color.WHITE);

                    WebSettings settings = overlayWebView.getSettings();
                    settings.setJavaScriptEnabled(true);
                    settings.setDomStorageEnabled(true);
                    settings.setDatabaseEnabled(true);
                    settings.setSupportMultipleWindows(false);
                    settings.setJavaScriptCanOpenWindowsAutomatically(true);
                    settings.setLoadWithOverviewMode(true);
                    settings.setUseWideViewPort(true);
                    settings.setBuiltInZoomControls(true);
                    settings.setDisplayZoomControls(false);
                    // Clean modern mobile/tablet Chrome UA so Google Sign-in & Gemini work seamlessly
                    String defaultUa = settings.getUserAgentString();
                    if (defaultUa != null) {
                        settings.setUserAgentString(defaultUa.replace("; wv", ""));
                    }

                    CookieManager cookieManager = CookieManager.getInstance();
                    cookieManager.setAcceptCookie(true);
                    cookieManager.setAcceptThirdPartyCookies(overlayWebView, true);

                    overlayWebView.setWebChromeClient(new WebChromeClient());
                    overlayWebView.setWebViewClient(new WebViewClient() {
                        @Override
                        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                            // Keep all Gemini / NotebookLM / Google Auth navigation INSIDE the embedded panel!
                            return false;
                        }
                    });

                    FrameLayout.LayoutParams lp = new FrameLayout.LayoutParams(
                        Math.max(1, dpToPx(width)),
                        Math.max(1, dpToPx(height))
                    );
                    lp.leftMargin = Math.max(0, dpToPx(x));
                    lp.topMargin = Math.max(0, dpToPx(y));
                    root.addView(overlayWebView, lp);
                } else {
                    applyBounds(x, y, width, height);
                    overlayWebView.setVisibility(View.VISIBLE);
                }
                if (url != null && !url.isEmpty()) {
                    overlayWebView.loadUrl(url);
                }
                call.resolve();
            } catch (Exception ex) {
                call.reject("Failed to open embedded WebView: " + ex.getMessage());
            }
        });
    }

    private void applyBounds(double x, double y, double width, double height) {
        if (overlayWebView == null) return;
        ViewGroup.LayoutParams raw = overlayWebView.getLayoutParams();
        if (raw instanceof FrameLayout.LayoutParams) {
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) raw;
            lp.width = Math.max(1, dpToPx(width));
            lp.height = Math.max(1, dpToPx(height));
            lp.leftMargin = Math.max(0, dpToPx(x));
            lp.topMargin = Math.max(0, dpToPx(y));
            overlayWebView.setLayoutParams(lp);
        }
    }

    @PluginMethod
    public void setBounds(PluginCall call) {
        final double x = call.getDouble("x", 0.0);
        final double y = call.getDouble("y", 0.0);
        final double width = call.getDouble("width", 360.0);
        final double height = call.getDouble("height", 600.0);
        mainHandler.post(() -> {
            applyBounds(x, y, width, height);
            call.resolve();
        });
    }

    @PluginMethod
    public void loadUrl(PluginCall call) {
        final String url = call.getString("url", "");
        mainHandler.post(() -> {
            if (overlayWebView != null && url != null && !url.isEmpty()) {
                overlayWebView.loadUrl(url);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void goBack(PluginCall call) {
        mainHandler.post(() -> {
            if (overlayWebView != null && overlayWebView.canGoBack()) {
                overlayWebView.goBack();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void goForward(PluginCall call) {
        mainHandler.post(() -> {
            if (overlayWebView != null && overlayWebView.canGoForward()) {
                overlayWebView.goForward();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void reload(PluginCall call) {
        mainHandler.post(() -> {
            if (overlayWebView != null) {
                overlayWebView.reload();
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void setVisible(PluginCall call) {
        final boolean visible = Boolean.TRUE.equals(call.getBoolean("visible", true));
        mainHandler.post(() -> {
            if (overlayWebView != null) {
                overlayWebView.setVisibility(visible ? View.VISIBLE : View.GONE);
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        mainHandler.post(() -> {
            if (overlayWebView != null) {
                ViewGroup parent = (ViewGroup) overlayWebView.getParent();
                if (parent != null) parent.removeView(overlayWebView);
                overlayWebView.destroy();
                overlayWebView = null;
            }
            call.resolve();
        });
    }

    @PluginMethod
    public void grabSelection(PluginCall call) {
        mainHandler.post(() -> {
            if (overlayWebView == null) {
                JSObject ret = new JSObject();
                ret.put("text", "");
                call.resolve(ret);
                return;
            }
            String js = "(function(){ var s = window.getSelection(); var t = s ? s.toString().trim() : ''; return JSON.stringify({text: t, url: location.href}); })()";
            overlayWebView.evaluateJavascript(js, value -> {
                JSObject ret = new JSObject();
                try {
                    if (value != null && value.length() >= 2) {
                        String unwrapped = new JSONObject("{\"v\":" + value + "}").getString("v");
                        JSONObject obj = new JSONObject(unwrapped);
                        ret.put("text", obj.optString("text", ""));
                        ret.put("url", obj.optString("url", ""));
                    } else {
                        ret.put("text", "");
                    }
                } catch (Exception e) {
                    ret.put("text", "");
                }
                call.resolve(ret);
            });
        });
    }
}
