package org.echowilds.chest;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.Display;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.TextView;
import java.io.ByteArrayInputStream;
import java.io.IOException;

/** Play on the chest, or switch to an explicit spectator mode. */
public final class MainActivity extends Activity {
    private static final String LIVE_URL = "http://127.0.0.1:18765/chest/";
    private static final String DEMO_URL = "file:///android_asset/chest/index.html";
    private static final String GAME_HOST = "appassets.androidplatform.net";
    private static final String GAME_URL = "https://" + GAME_HOST + "/";
    private static final String TEST_URL = GAME_URL + "?slot=first-steps";
    private static final int RECORD_PERMISSION = 1;
    private volatile String viewer;
    private RobotMicrophone microphone;
    private final Handler timer = new Handler(Looper.getMainLooper());
    private final Runnable retry = () -> loadViewer();
    private WebView web;
    private TextView status;
    private boolean running;
    private boolean needsLoad = true;

    @Override public void onCreate(Bundle saved) {
        super.onCreate(saved);
        if (getWindowManager().getDefaultDisplay().getDisplayId() != Display.DEFAULT_DISPLAY) {
            finish();
            return;
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        fullscreen();
        viewer = launchUrl(getIntent());
        WebView.setWebContentsDebuggingEnabled(TEST_URL.equals(viewer));
        FrameLayout frame = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(17, 22, 34));
        frame.addView(web);
        status = new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setTextSize(23);
        status.setTextColor(Color.WHITE);
        status.setBackgroundColor(Color.rgb(17, 22, 34));
        status.setText(loadingMessage());
        frame.addView(status);
        setContentView(frame);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setAllowFileAccess(false); // Packaged android_asset resources remain readable.
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(viewer.equals(DEMO_URL));
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        microphone = new RobotMicrophone(this);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isCurrentPage(request.getUrl());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();
                if (isPlayable() && gameOrigin(uri) && "GET".equals(request.getMethod())) {
                    if (uri.getPath() != null && uri.getPath().startsWith("/robot-mic/")) {
                        return microphone.handle(uri.getPath(), request.getRequestHeaders());
                    }
                    return gameAsset(uri.getPath());
                }
                if (viewer.equals(DEMO_URL) && url.startsWith("file:///android_asset/")) return null;
                if (url.startsWith("data:image/png;base64,") || url.startsWith("data:image/jpeg;base64,")
                        || url.startsWith("data:image/webp;base64,")) return null;
                String path = uri.getPath();
                boolean allowed = viewer.equals(LIVE_URL) && "http".equals(uri.getScheme()) && "127.0.0.1".equals(uri.getHost())
                        && uri.getPort() == 18765 && uri.getUserInfo() == null
                        && "GET".equals(request.getMethod()) && path != null
                        && (path.startsWith("/chest/") || path.startsWith("/art/")
                            || path.equals("/effects.js") || path.equals("/effects.css")
                            || path.equals("/mark.svg") || path.equals("/api/chest/state"));
                return allowed ? null : new WebResourceResponse("text/plain", "UTF-8",
                        403, "Forbidden", null, new ByteArrayInputStream(new byte[0]));
            }

            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && isCurrentPage(request.getUrl())) disconnected();
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
                if (request.isForMainFrame() && isCurrentPage(request.getUrl())) disconnected();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (isCurrentPage(Uri.parse(url)) && !needsLoad) status.setVisibility(View.GONE);
            }
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String next = launchUrl(intent);
        if (web == null || next.equals(viewer)) return;
        if (microphone != null) microphone.deactivate();
        viewer = next;
        if (running && isPlayable()) microphone.activate();
        WebView.setWebContentsDebuggingEnabled(TEST_URL.equals(next));
        timer.removeCallbacks(retry);
        web.stopLoading();
        web.getSettings().setBlockNetworkLoads(next.equals(DEMO_URL));
        status.setText(loadingMessage());
        status.setVisibility(View.VISIBLE);
        needsLoad = true;
        loadViewer();
    }

    private static String launchUrl(Intent intent) {
        if (intent.hasExtra("live")) return intent.getBooleanExtra("live", false) ? LIVE_URL : DEMO_URL;
        if (intent.getBooleanExtra("demo", false)) return DEMO_URL;
        return intent.getBooleanExtra("testSlot", false) ? TEST_URL : GAME_URL;
    }

    private boolean isPlayable() {
        return GAME_URL.equals(viewer) || TEST_URL.equals(viewer);
    }

    private static boolean gameOrigin(Uri uri) {
        return "https".equals(uri.getScheme()) && GAME_HOST.equals(uri.getHost())
                && uri.getUserInfo() == null && (uri.getPort() == -1 || uri.getPort() == 443);
    }

    private boolean isCurrentPage(Uri uri) {
        return viewer.equals(uri.buildUpon().fragment(null).build().toString());
    }

    private String loadingMessage() {
        if (isPlayable()) return "回声原野 · 进入训练家营地…";
        return viewer.equals(LIVE_URL) ? "回声原野 · 连接训练家营地…" : "回声原野 · 载入离线演示…";
    }

    private WebResourceResponse gameAsset(String path) {
        if ("/".equals(path)) path = "/index.html";
        if (path != null && path.matches("/[A-Za-z0-9_./-]+") && !path.contains("..") && !path.contains("//")) {
            String type;
            if (path.endsWith(".mjs") || path.endsWith(".js")) type = "application/javascript";
            else if (path.endsWith(".html")) type = "text/html";
            else if (path.endsWith(".css")) type = "text/css";
            else if (path.endsWith(".svg")) type = "image/svg+xml";
            else if (path.endsWith(".webp")) type = "image/webp";
            else if (path.endsWith(".png")) type = "image/png";
            else type = "application/octet-stream";
            try {
                return new WebResourceResponse(type, type.startsWith("image/") ? null : "UTF-8",
                        getAssets().open(path.substring(1)));
            } catch (IOException ignored) {
                // An unknown path on the app origin must never fall through to the network.
            }
        }
        return new WebResourceResponse("text/plain", "UTF-8", 404, "Not Found", null,
                new ByteArrayInputStream(new byte[0]));
    }

    void askMicrophonePermission() {
        requestPermissions(new String[] {android.Manifest.permission.RECORD_AUDIO}, RECORD_PERMISSION);
    }

    @Override public void onRequestPermissionsResult(int code, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(code, permissions, results);
        if (code == RECORD_PERMISSION && microphone != null) microphone.permissionResult();
    }

    private void disconnected() {
        needsLoad = true;
        if (!viewer.equals(LIVE_URL)) {
            status.setText("回声原野未能载入，请检查胸屏的 Android System WebView。");
            status.setVisibility(View.VISIBLE);
            return;
        }
        status.setText("回声原野 · 等待电脑连接\n请检查游戏服务和 USB 反向转发，胸屏将自动重试。");
        status.setVisibility(View.VISIBLE);
        timer.removeCallbacks(retry);
        if (running) timer.postDelayed(retry, 3000);
    }

    private void loadViewer() {
        if (!running) return;
        needsLoad = false;
        web.loadUrl(viewer);
    }

    private void fullscreen() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus) fullscreen();
    }

    @Override protected void onResume() {
        super.onResume();
        if (web == null) return;
        running = true;
        if (isPlayable()) microphone.activate();
        web.onResume();
        if (needsLoad) loadViewer();
    }

    @Override protected void onPause() {
        running = false;
        timer.removeCallbacks(retry);
        if (web != null) {
            if (!microphone.showingPermissionDialog() && isPlayable()) {
                microphone.deactivate();
                web.evaluateJavascript("window.dispatchEvent(new Event('chestpause'))", null);
            }
            web.onPause();
        }
        super.onPause();
    }

    @Override protected void onStop() {
        if (microphone != null) microphone.deactivate();
        super.onStop();
    }

    @Override protected void onDestroy() {
        if (microphone != null) microphone.deactivate();
        if (web != null) {
            ((FrameLayout) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
