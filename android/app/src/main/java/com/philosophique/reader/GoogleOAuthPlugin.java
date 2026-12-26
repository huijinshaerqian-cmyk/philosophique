package com.philosophique.reader;

import android.content.Intent;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Lightweight native loopback HTTP listener for standard Google OAuth 2.0 on Android.
 * Opens the system browser (Chrome) so Google's logged-in account works cleanly with 1 tap,
 * catches http://localhost:<port>/api/gdrive/callback?code=..., brings philosophique back
 * to foreground, and returns { code, redirectUri } to JavaScript.
 */
@CapacitorPlugin(name = "GoogleOAuth")
public class GoogleOAuthPlugin extends Plugin {
    private final ExecutorService executor = Executors.newSingleThreadExecutor();
    private volatile ServerSocket activeServer;

    @PluginMethod
    public void authorize(PluginCall call) {
        final String clientId = call.getString("clientId", "").trim();
        final int requestedPort = call.getInt("port", 3456);
        final String scope = call.getString(
            "scope",
            "https://www.googleapis.com/auth/drive https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile"
        );

        if (clientId.isEmpty()) {
            call.reject("缺少 Google Client ID");
            return;
        }

        // Close any previous abandoned listener
        closeActiveServer();

        executor.execute(() -> {
            ServerSocket server = null;
            try {
                try {
                    server = new ServerSocket(requestedPort, 5, InetAddress.getByName("127.0.0.1"));
                } catch (Exception bindErr) {
                    // Fallback to ephemeral loopback port if 3456 is busy
                    server = new ServerSocket(0, 5, InetAddress.getByName("127.0.0.1"));
                }
                activeServer = server;
                server.setSoTimeout(180_000); // 3 minutes timeout

                final int boundPort = server.getLocalPort();
                final String redirectUri = "http://localhost:" + boundPort + "/api/gdrive/callback";
                final String authUrl = Uri.parse("https://accounts.google.com/o/oauth2/v2/auth")
                    .buildUpon()
                    .appendQueryParameter("client_id", clientId)
                    .appendQueryParameter("redirect_uri", redirectUri)
                    .appendQueryParameter("response_type", "code")
                    .appendQueryParameter("access_type", "offline")
                    .appendQueryParameter("prompt", "consent")
                    .appendQueryParameter("include_granted_scopes", "true")
                    .appendQueryParameter("scope", scope)
                    .build()
                    .toString();

                // Launch external system browser (Chrome) on main thread
                getActivity().runOnUiThread(() -> {
                    try {
                        Intent browserIntent = new Intent(Intent.ACTION_VIEW, Uri.parse(authUrl));
                        browserIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        getActivity().startActivity(browserIntent);
                    } catch (Exception e) {
                        closeActiveServer();
                        call.reject("无法打开系统浏览器进行 Google 授权：" + e.getMessage());
                    }
                });

                // Wait for the OAuth callback request (skip favicon requests)
                while (true) {
                    Socket client = server.accept();
                    try {
                        client.setSoTimeout(10_000);
                        BufferedReader reader = new BufferedReader(
                            new InputStreamReader(client.getInputStream(), StandardCharsets.UTF_8)
                        );
                        String requestLine = reader.readLine();
                        if (requestLine == null) {
                            client.close();
                            continue;
                        }
                        // Drain headers
                        String line;
                        while ((line = reader.readLine()) != null && !line.isEmpty()) {
                            // consume
                        }

                        String pathAndQuery = "/";
                        String[] parts = requestLine.split(" ");
                        if (parts.length >= 2) {
                            pathAndQuery = parts[1];
                        }

                        if (!pathAndQuery.startsWith("/api/gdrive/callback")) {
                            writeHttpResponse(client, 404, "Not Found");
                            client.close();
                            continue;
                        }

                        String code = extractQueryParam(pathAndQuery, "code");
                        String oauthError = extractQueryParam(pathAndQuery, "error");

                        if (oauthError != null && !oauthError.isEmpty()) {
                            writeHttpResponse(
                                client,
                                200,
                                "<!doctype html><html><meta charset='utf-8'><body style='font-family:sans-serif;text-align:center;padding:48px 20px;background:#18181b;color:#f4f4f5'><h2>授权已取消</h2><p style='opacity:.75'>"
                                    + escapeHtml(oauthError)
                                    + "</p><p style='margin-top:20px;opacity:.6'>请返回 philosophique 应用。</p></body></html>"
                            );
                            client.close();
                            bringAppToForeground();
                            call.reject("Google 授权未完成：" + oauthError);
                            return;
                        }

                        if (code == null || code.isEmpty()) {
                            writeHttpResponse(
                                client,
                                400,
                                "<!doctype html><html><meta charset='utf-8'><body style='font-family:sans-serif;text-align:center;padding:48px 20px'><h2>未收到授权码</h2><p>请返回 philosophique 重试。</p></body></html>"
                            );
                            client.close();
                            call.reject("未收到 Google 授权码");
                            return;
                        }

                        writeHttpResponse(
                            client,
                            200,
                            "<!doctype html><html><meta charset='utf-8'><body style='font-family:sans-serif;text-align:center;padding:52px 20px;background:#16161a;color:#f4f4f7'><div style='font-size:40px;margin-bottom:12px'>✓</div><h2 style='margin:0 0 8px'>Google Drive 授权成功</h2><p style='opacity:.75;font-size:14px'>正在返回 philosophique，你可以关闭此标签页。</p></body></html>"
                        );
                        client.close();
                        bringAppToForeground();

                        JSObject ret = new JSObject();
                        ret.put("code", code);
                        ret.put("redirectUri", redirectUri);
                        call.resolve(ret);
                        return;
                    } catch (Exception clientErr) {
                        try {
                            client.close();
                        } catch (Exception ignored) {
                        }
                    }
                }
            } catch (Exception e) {
                call.reject("等待 Google 授权超时或中断：" + e.getMessage());
            } finally {
                closeActiveServer();
            }
        });
    }

    @PluginMethod
    public void cancel(PluginCall call) {
        closeActiveServer();
        call.resolve();
    }

    private void closeActiveServer() {
        ServerSocket s = activeServer;
        activeServer = null;
        if (s != null) {
            try {
                s.close();
            } catch (Exception ignored) {
            }
        }
    }

    private void bringAppToForeground() {
        try {
            getActivity().runOnUiThread(() -> {
                Intent i = new Intent(getContext(), MainActivity.class);
                i.addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
            });
        } catch (Exception ignored) {
        }
    }

    private static void writeHttpResponse(Socket client, int status, String html) throws Exception {
        byte[] bodyBytes = html.getBytes(StandardCharsets.UTF_8);
        String headers = "HTTP/1.1 " + status + (status == 200 ? " OK" : " Error") + "\r\n"
            + "Content-Type: text/html; charset=utf-8\r\n"
            + "Content-Length: " + bodyBytes.length + "\r\n"
            + "Connection: close\r\n\r\n";
        OutputStream out = client.getOutputStream();
        out.write(headers.getBytes(StandardCharsets.UTF_8));
        out.write(bodyBytes);
        out.flush();
    }

    private static String extractQueryParam(String pathAndQuery, String key) {
        int qIdx = pathAndQuery.indexOf('?');
        if (qIdx < 0) return null;
        String query = pathAndQuery.substring(qIdx + 1);
        for (String pair : query.split("&")) {
            int eq = pair.indexOf('=');
            if (eq <= 0) continue;
            String k = pair.substring(0, eq);
            if (key.equals(k)) {
                try {
                    return URLDecoder.decode(pair.substring(eq + 1), "UTF-8");
                } catch (Exception e) {
                    return pair.substring(eq + 1);
                }
            }
        }
        return null;
    }

    private static String escapeHtml(String s) {
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
    }
}
