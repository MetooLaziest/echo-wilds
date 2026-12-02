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

/** The primary display mirrors a battle. The trainer keeps control on the host. */
public final class MainActivity extends Activity {
    private static final String LIVE_URL = "http://127.0.0.1:18765/chest/";
    private static final String DEMO_URL = "file:///android_asset/chest/index.html";
    private String viewer;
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
        boolean live = saved == null ? getIntent().getBooleanExtra("live", false) : saved.getBoolean("live");
        viewer = live ? LIVE_URL : DEMO_URL;
        FrameLayout frame = new FrameLayout(this);
        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(17, 22, 34));
        frame.addView(web);
        status = new TextView(this);
        status.setGravity(Gravity.CENTER);
        status.setTextSize(23);
        status.setTextColor(Color.WHITE);
        status.setBackgroundColor(Color.rgb(17, 22, 34));
        status.setText(viewer.equals(LIVE_URL) ? "回声原野 · 连接训练家营地…" : "回声原野 · 载入离线演示…");
        frame.addView(status);
        setContentView(frame);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setAllowFileAccess(false); // Packaged android_asset resources remain readable.
        settings.setAllowUniversalAccessFromFileURLs(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setBlockNetworkLoads(viewer.equals(DEMO_URL));
        settings.setAllowContentAccess(false);
        settings.setCacheMode(WebSettings.LOAD_NO_CACHE);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !viewer.equals(request.getUrl().toString());
            }

            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                String url = uri.toString();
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
                if (request.isForMainFrame() && viewer.equals(request.getUrl().toString())) disconnected();
            }

            @Override public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse error) {
                if (request.isForMainFrame() && viewer.equals(request.getUrl().toString())) disconnected();
            }

            @Override public void onPageFinished(WebView view, String url) {
                if (viewer.equals(url) && !needsLoad) status.setVisibility(View.GONE);
            }
        });
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        String next = intent.getBooleanExtra("live", false) ? LIVE_URL : DEMO_URL;
        if (web == null || next.equals(viewer)) return;
        viewer = next;
        timer.removeCallbacks(retry);
        web.stopLoading();
        web.getSettings().setBlockNetworkLoads(next.equals(DEMO_URL));
        status.setText(next.equals(LIVE_URL) ? "回声原野 · 连接训练家营地…" : "回声原野 · 载入离线演示…");
        status.setVisibility(View.VISIBLE);
        needsLoad = true;
        loadViewer();
    }

    @Override protected void onSaveInstanceState(Bundle saved) {
        super.onSaveInstanceState(saved);
        saved.putBoolean("live", LIVE_URL.equals(viewer));
    }

    private void disconnected() {
        needsLoad = true;
        if (viewer.equals(DEMO_URL)) {
            status.setText("离线演示未能载入，请检查胸屏的 Android System WebView。");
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
        web.onResume();
        if (needsLoad) loadViewer();
    }

    @Override protected void onPause() {
        running = false;
        timer.removeCallbacks(retry);
        if (web != null) web.onPause();
        super.onPause();
    }

    @Override protected void onDestroy() {
        if (web != null) {
            ((FrameLayout) web.getParent()).removeView(web);
            web.destroy();
        }
        super.onDestroy();
    }
}
