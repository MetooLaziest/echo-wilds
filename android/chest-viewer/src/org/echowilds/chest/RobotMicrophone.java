package org.echowilds.chest;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.webkit.WebResourceResponse;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Collections;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

/** Foreground-only connection to the chassis microphone via its paired Orin. */
final class RobotMicrophone {
    private static final String BASE = "http://192.168.50.1:18768/robot-mic/";
    private final MainActivity activity;
    private final Object sessionChanges = new Object();
    private String active;
    private boolean foreground;
    private CountDownLatch permission;
    private boolean askingPermission;

    RobotMicrophone(MainActivity activity) { this.activity = activity; }

    synchronized void activate() { foreground = true; }

    synchronized boolean showingPermissionDialog() { return askingPermission; }

    synchronized void permissionResult() {
        askingPermission = false;
        if (permission != null) permission.countDown();
    }

    void deactivate() {
        final String id;
        synchronized (this) {
            foreground = false;
            id = active;
            active = null;
            if (permission != null) permission.countDown();
        }
        if (id != null) new Thread(() -> stopAtRobot(id), "stop-chest-mic").start();
    }

    WebResourceResponse handle(String path, Map<String, String> headers) {
        String id = null;
        for (Map.Entry<String, String> item : headers.entrySet()) {
            if ("X-Echo-Session".equalsIgnoreCase(item.getKey())) id = item.getValue();
        }
        if (id == null || !id.matches("[a-fA-F0-9]{8}(?:-[a-fA-F0-9]{4}){3}-[a-fA-F0-9]{12}"))
            return empty(400);
        switch (path) {
            case "/robot-mic/start": return start(id);
            case "/robot-mic/poll":
                if (!isActive(id)) return empty(409);
                return forward("poll", id);
            case "/robot-mic/stop":
                synchronized (this) {
                    if (!id.equals(active)) return empty(204);
                    active = null;
                    if (permission != null) permission.countDown();
                }
                return stopAtRobot(id);
            default: return empty(404);
        }
    }

    private synchronized boolean isActive(String id) { return foreground && id.equals(active); }

    private WebResourceResponse start(String id) {
        synchronized (this) {
            if (!foreground) return empty(403);
            if (active != null) return empty(409);
            active = id;
        }
        boolean started = false;
        try {
            if (!askPermission(id)) return empty(403);
            synchronized (sessionChanges) {
                if (!isActive(id)) return empty(409);
                WebResourceResponse result = forward("start", id);
                int code = result.getStatusCode();
                started = code >= 200 && code < 300;
                if (!started && code == 503) forward("stop", id); // The start response may have been lost.
                return result;
            }
        } finally {
            synchronized (this) {
                if (!started && id.equals(active)) active = null;
            }
        }
    }

    private boolean hasPermission() {
        return activity.checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean askPermission(String id) {
        if (hasPermission()) return true;
        final CountDownLatch result = new CountDownLatch(1);
        synchronized (this) {
            if (!isActive(id) || permission != null) return false;
            permission = result;
        }
        activity.runOnUiThread(() -> {
            synchronized (RobotMicrophone.this) {
                if (!isActive(id) || result != permission || askingPermission) { result.countDown(); return; }
                askingPermission = true;
            }
            activity.askMicrophonePermission();
        });
        try {
            return result.await(60, TimeUnit.SECONDS) && hasPermission();
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            return false;
        } finally {
            synchronized (this) { if (permission == result) permission = null; }
        }
    }

    private WebResourceResponse stopAtRobot(String id) {
        synchronized (sessionChanges) { return forward("stop", id); }
    }

    private WebResourceResponse forward(String operation, String id) {
        String token = activity.getSharedPreferences("robot_mic", Context.MODE_PRIVATE).getString("token", null);
        if (token == null) return empty(401);
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(BASE + operation).openConnection();
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout("start".equals(operation) ? 27000 : 13000);
            connection.setRequestMethod("poll".equals(operation) ? "GET" : "POST");
            connection.setUseCaches(false);
            connection.setRequestProperty("X-Echo-Token", token);
            connection.setRequestProperty("X-Echo-Session", id);
            if (!"poll".equals(operation)) {
                connection.setDoOutput(true);
                connection.setFixedLengthStreamingMode(0);
                connection.getOutputStream().close();
            }
            int code = connection.getResponseCode();
            if (code == 403) return empty(401); // Relay pairing failed; Android consent uses 403 locally.
            if (code < 200 || code >= 300) return empty(code >= 400 && code < 600 ? code : 503);
            if (!"poll".equals(operation) || code == 204) return empty(code);
            try (InputStream input = connection.getInputStream()) {
                ByteArrayOutputStream pcm = new ByteArrayOutputStream();
                byte[] block = new byte[8192];
                int size;
                while ((size = input.read(block)) != -1) {
                    if (pcm.size() + size > 262144) return empty(503);
                    pcm.write(block, 0, size);
                }
                if (!isActive(id)) return empty(409);
                return response(code, pcm.toByteArray());
            }
        } catch (IOException offline) { return empty(503); }
        finally { if (connection != null) connection.disconnect(); }
    }

    private static WebResourceResponse empty(int code) { return response(code, new byte[0]); }

    private static WebResourceResponse response(int code, byte[] bytes) {
        return new WebResourceResponse("application/octet-stream", null, code, code < 300 ? "OK" : "Error",
                Collections.singletonMap("Cache-Control", "no-store"), new ByteArrayInputStream(bytes));
    }
}
