package com.bymonta.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    private static final Pattern YT_ID_PATTERN = Pattern.compile("^[A-Za-z0-9_-]{10,12}$");
    private static final long YT_CACHE_TTL_MS = 12L * 60L * 1000L;

    private static final String OCULUS_VR_UA =
        "com.google.android.apps.youtube.vr.oculus/1.65.10 (Linux; U; Android 12L; eureka-user Build/SQ3A.220605.009.A1) gzip";
    private static final String IOS_YT_UA =
        "com.google.ios.youtube/20.11.6 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X)";
    private static final String ANDROID_TEST_UA =
        "com.google.android.youtube/1.9 (Linux; U; Android 11) gzip";

    private static volatile WeakReference<MainActivity> activeInstance = new WeakReference<>(null);
    private static final Handler sharedMainHandler = new Handler(Looper.getMainLooper());

    private boolean serviceStarted = false;
    private boolean mediaPlaying = false;
    private volatile boolean activityInForeground = true;
    private long lastServicePushMs = 0L;
    private double lastPushedPosSec = 0.0;
    private String lastPushKey = "";
    private final ConcurrentHashMap<String, YtResolvedEntry> ytCache = new ConcurrentHashMap<>();

    private static final class YtResolvedEntry {
        final String url;
        final String mimeType;
        final String userAgent;
        final String contentLength;
        final long expiresAt;

        YtResolvedEntry(String url, String mimeType, String userAgent, String contentLength, long expiresAt) {
            this.url = url;
            this.mimeType = mimeType;
            this.userAgent = userAgent;
            this.contentLength = contentLength;
            this.expiresAt = expiresAt;
        }
    }

    public static void dispatchRemoteControl(String command) {
        if (command == null || command.isEmpty()) return;
        sharedMainHandler.post(() -> {
            MainActivity activity = activeInstance.get();
            if (activity == null || activity.bridge == null) return;
            WebView webView = activity.bridge.getWebView();
            if (webView == null) return;
            try {
                webView.onResume();
                webView.resumeTimers();
                String script = "window.__bymontaControl && window.__bymontaControl(" + JSONObject.quote(command) + ");";
                webView.evaluateJavascript(script, null);
            } catch (Exception ignored) {
            }
        });
    }

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        activeInstance = new WeakReference<>(this);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
                requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, 1001);
            }
        }
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            webView.addJavascriptInterface(new ByMontaNativeBridge(), "ByMontaNative");
            this.bridge.setWebViewClient(new BridgeWebViewClient(this.bridge) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    Uri uri = request != null ? request.getUrl() : null;
                    if (uri != null) {
                        String path = uri.getPath();
                        if ("/__bymonta_yt__".equals(path)) {
                            return handleLocalYtProxy(uri, request);
                        }
                        if ("/__bymonta_yt_resolve__".equals(path)) {
                            return handleLocalYtResolve(uri, request);
                        }
                    }
                    return super.shouldInterceptRequest(view, request);
                }
            });
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        activityInForeground = true;
        if (mediaPlaying && this.bridge != null && this.bridge.getWebView() != null) {
            try {
                this.bridge.getWebView().onResume();
                this.bridge.getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (!hasFocus && mediaPlaying && this.bridge != null && this.bridge.getWebView() != null) {
            try {
                this.bridge.getWebView().onResume();
                this.bridge.getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onPause() {
        super.onPause();
        if (mediaPlaying && this.bridge != null && this.bridge.getWebView() != null) {
            try {
                this.bridge.getWebView().onResume();
                this.bridge.getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onStop() {
        activityInForeground = false;
        super.onStop();
        if (mediaPlaying && this.bridge != null && this.bridge.getWebView() != null) {
            try {
                this.bridge.getWebView().onResume();
                this.bridge.getWebView().resumeTimers();
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onDestroy() {
        MainActivity current = activeInstance.get();
        if (current == this) {
            activeInstance = new WeakReference<>(null);
        }
        stopPlaybackServiceNow();
        super.onDestroy();
    }

    private void updatePlaybackService(
        boolean playing,
        String title,
        String artist,
        String artworkUrl,
        double positionSec,
        double durationSec
    ) {
        sharedMainHandler.post(() -> {
            String safeTitle = title != null ? title.trim() : "";
            String safeArtist = artist != null ? artist.trim() : "";
            String safeArt = artworkUrl != null ? artworkUrl.trim() : "";
            boolean hasTrack = !safeTitle.isEmpty();

            if (!hasTrack) {
                mediaPlaying = false;
                lastPushKey = "";
                stopPlaybackServiceNow();
                return;
            }

            long durSecRounded = Double.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec) : 0L;
            String stateKey = playing + "::" + safeTitle + "::" + safeArtist + "::" + safeArt + "::" + durSecRounded;
            long now = System.currentTimeMillis();
            double elapsedSec = lastServicePushMs > 0L ? (now - lastServicePushMs) / 1000.0 : 0.0;
            double expectedPos = playing ? lastPushedPosSec + elapsedSec : lastPushedPosSec;
            boolean seekJumped = Double.isFinite(positionSec) && Math.abs(positionSec - expectedPos) > 2.5;
            if (stateKey.equals(lastPushKey) && !seekJumped && (now - lastServicePushMs) < 3500L) {
                return;
            }

            lastPushKey = stateKey;
            lastServicePushMs = now;
            lastPushedPosSec = Double.isFinite(positionSec) && positionSec > 0 ? positionSec : 0.0;
            mediaPlaying = playing;

            long posMs = Double.isFinite(positionSec) && positionSec > 0 ? Math.round(positionSec * 1000.0) : 0L;
            long durMs = Double.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000.0) : 0L;

            try {
                Intent intent = new Intent(MainActivity.this, MediaPlaybackService.class);
                intent.putExtra(MediaPlaybackService.EXTRA_PLAYING, playing);
                intent.putExtra(MediaPlaybackService.EXTRA_TITLE, safeTitle);
                intent.putExtra(MediaPlaybackService.EXTRA_ARTIST, safeArtist);
                intent.putExtra(MediaPlaybackService.EXTRA_ARTWORK, safeArt);
                intent.putExtra(MediaPlaybackService.EXTRA_POSITION_MS, posMs);
                intent.putExtra(MediaPlaybackService.EXTRA_DURATION_MS, durMs);

                if (!serviceStarted && playing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
                serviceStarted = true;
            } catch (Exception ignored) {
            }
        });
    }

    private void stopPlaybackServiceNow() {
        if (!serviceStarted) return;
        try {
            stopService(new Intent(MainActivity.this, MediaPlaybackService.class));
        } catch (Exception ignored) {
        }
        serviceStarted = false;
    }

    private YtResolvedEntry resolveYouTubeEntry(String videoId, boolean bypassCache) {
        if (videoId == null || !YT_ID_PATTERN.matcher(videoId).matches()) {
            return null;
        }
        if (!bypassCache) {
            YtResolvedEntry cached = ytCache.get(videoId);
            if (cached != null && System.currentTimeMillis() < cached.expiresAt) {
                return cached;
            }
        }

        YtResolvedEntry resolved = tryPlayerClient(videoId, "ANDROID_VR", OCULUS_VR_UA, buildAndroidVrBody(videoId));
        if (resolved == null) {
            resolved = tryPlayerClient(videoId, "IOS", IOS_YT_UA, buildIosBody(videoId));
        }
        if (resolved == null) {
            resolved = tryPlayerClient(videoId, "ANDROID_TESTSUITE", ANDROID_TEST_UA, buildAndroidTestBody(videoId));
        }
        if (resolved != null) {
            ytCache.put(videoId, resolved);
        }
        return resolved;
    }

    private JSONObject buildAndroidVrBody(String videoId) {
        try {
            JSONObject client = new JSONObject()
                .put("clientName", "ANDROID_VR")
                .put("clientVersion", "1.65.10")
                .put("deviceMake", "Oculus")
                .put("deviceModel", "Quest 3")
                .put("osName", "Android")
                .put("osVersion", "12L")
                .put("androidSdkVersion", 32)
                .put("hl", "es")
                .put("gl", "ES");
            return new JSONObject()
                .put("context", new JSONObject().put("client", client))
                .put("videoId", videoId);
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject buildIosBody(String videoId) {
        try {
            JSONObject client = new JSONObject()
                .put("clientName", "IOS")
                .put("clientVersion", "20.11.6")
                .put("deviceMake", "Apple")
                .put("deviceModel", "iPhone16,2")
                .put("osName", "iOS")
                .put("osVersion", "18.3.2.22D82")
                .put("hl", "es")
                .put("gl", "ES");
            return new JSONObject()
                .put("context", new JSONObject().put("client", client))
                .put("videoId", videoId);
        } catch (Exception e) {
            return null;
        }
    }

    private JSONObject buildAndroidTestBody(String videoId) {
        try {
            JSONObject client = new JSONObject()
                .put("clientName", "ANDROID_TESTSUITE")
                .put("clientVersion", "1.9")
                .put("androidSdkVersion", 30)
                .put("hl", "es")
                .put("gl", "ES");
            return new JSONObject()
                .put("context", new JSONObject().put("client", client))
                .put("videoId", videoId);
        } catch (Exception e) {
            return null;
        }
    }

    private YtResolvedEntry tryPlayerClient(String videoId, String tag, String ua, JSONObject body) {
        if (body == null) return null;
        HttpURLConnection conn = null;
        try {
            URL url = new URL("https://www.youtube.com/youtubei/v1/player?prettyPrint=false");
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setConnectTimeout(4000);
            conn.setReadTimeout(4500);
            conn.setDoOutput(true);
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setRequestProperty("User-Agent", ua);
            if ("ANDROID_VR".equals(tag)) {
                conn.setRequestProperty("X-YouTube-Client-Name", "28");
                conn.setRequestProperty("X-YouTube-Client-Version", "1.65.10");
            } else if ("IOS".equals(tag)) {
                conn.setRequestProperty("X-YouTube-Client-Name", "5");
                conn.setRequestProperty("X-YouTube-Client-Version", "20.11.6");
            } else if ("ANDROID_TESTSUITE".equals(tag)) {
                conn.setRequestProperty("X-YouTube-Client-Name", "3");
                conn.setRequestProperty("X-YouTube-Client-Version", "1.9");
            }

            byte[] payloadBytes = body.toString().getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(payloadBytes);
            }

            if (conn.getResponseCode() != 200) return null;
            String rawJson = readAllUtf8(conn.getInputStream());
            JSONObject root = new JSONObject(rawJson);
            JSONObject playability = root.optJSONObject("playabilityStatus");
            if (playability == null || !"OK".equals(playability.optString("status"))) return null;

            JSONObject streaming = root.optJSONObject("streamingData");
            if (streaming == null) return null;
            JSONArray formats = streaming.optJSONArray("adaptiveFormats");
            if (formats == null) return null;

            String bestUrl = null;
            String bestLength = null;
            int bestScore = -1;

            for (int i = 0; i < formats.length(); i++) {
                JSONObject fmt = formats.optJSONObject(i);
                if (fmt == null) continue;
                String streamUrl = fmt.optString("url", "");
                String mimeType = fmt.optString("mimeType", "");
                if (streamUrl.isEmpty() || !mimeType.startsWith("audio/mp4")) continue;
                int itag = fmt.optInt("itag", 0);
                int bitrate = fmt.optInt("bitrate", 0);
                int score = (itag == 140 ? 10_000_000 : 0) + bitrate;
                if (score > bestScore) {
                    bestScore = score;
                    bestUrl = streamUrl;
                    bestLength = fmt.has("contentLength") ? fmt.optString("contentLength", "") : "";
                }
            }

            if (bestUrl == null || !probeStreamRange(bestUrl, ua)) return null;
            return new YtResolvedEntry(
                bestUrl,
                "audio/mp4",
                ua,
                bestLength,
                System.currentTimeMillis() + YT_CACHE_TTL_MS
            );
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private boolean probeStreamRange(String streamUrl, String ua) {
        HttpURLConnection probe = null;
        try {
            probe = (HttpURLConnection) new URL(streamUrl).openConnection();
            probe.setRequestMethod("GET");
            probe.setConnectTimeout(3500);
            probe.setReadTimeout(4000);
            probe.setInstanceFollowRedirects(true);
            probe.setRequestProperty("Range", "bytes=0-1");
            probe.setRequestProperty("User-Agent", ua);
            int code = probe.getResponseCode();
            return code != 403 && code != 404 && code != 410 && (code == 200 || code == 206);
        } catch (Exception ignored) {
            return true;
        } finally {
            if (probe != null) probe.disconnect();
        }
    }

    private WebResourceResponse handleLocalYtResolve(Uri uri, WebResourceRequest request) {
        Map<String, String> headers = new HashMap<>();
        headers.put("Access-Control-Allow-Origin", "*");
        headers.put("Access-Control-Allow-Methods", "GET, OPTIONS");
        headers.put("Cache-Control", "no-store");

        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return new WebResourceResponse(
                "text/plain",
                "utf-8",
                204,
                "No Content",
                headers,
                new ByteArrayInputStream(new byte[0])
            );
        }

        String videoId = uri.getQueryParameter("id");
        String bodyJson = "{\"url\":null,\"kind\":null,\"source\":\"none\"}";
        try {
            YtResolvedEntry resolved = resolveYouTubeEntry(videoId, false);
            if (resolved != null) {
                JSONObject out = new JSONObject();
                out.put("url", "https://localhost/__bymonta_yt__?id=" + Uri.encode(videoId));
                out.put("kind", "mp4");
                out.put("source", "android_native_yt");
                bodyJson = out.toString();
            }
        } catch (Exception ignored) {
        }

        return new WebResourceResponse(
            "application/json",
            "utf-8",
            200,
            "OK",
            headers,
            new ByteArrayInputStream(bodyJson.getBytes(StandardCharsets.UTF_8))
        );
    }

    private WebResourceResponse handleLocalYtProxy(Uri uri, WebResourceRequest request) {
        Map<String, String> corsHeaders = new HashMap<>();
        corsHeaders.put("Access-Control-Allow-Origin", "*");
        corsHeaders.put("Access-Control-Allow-Methods", "GET, OPTIONS");
        corsHeaders.put("Access-Control-Allow-Headers", "Range, Content-Type");
        corsHeaders.put("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Type");
        corsHeaders.put("Cache-Control", "no-store");

        if ("OPTIONS".equalsIgnoreCase(request.getMethod())) {
            return new WebResourceResponse(
                "text/plain",
                "utf-8",
                204,
                "No Content",
                corsHeaders,
                new ByteArrayInputStream(new byte[0])
            );
        }

        String videoId = uri.getQueryParameter("id");
        if (videoId == null || !YT_ID_PATTERN.matcher(videoId).matches()) {
            return new WebResourceResponse(
                "text/plain",
                "utf-8",
                400,
                "Bad Request",
                corsHeaders,
                new ByteArrayInputStream(new byte[0])
            );
        }

        String rangeHeader = null;
        Map<String, String> reqHeaders = request.getRequestHeaders();
        if (reqHeaders != null) {
            for (Map.Entry<String, String> entry : reqHeaders.entrySet()) {
                if ("range".equalsIgnoreCase(entry.getKey())) {
                    rangeHeader = entry.getValue();
                    break;
                }
            }
        }

        for (int attempt = 0; attempt < 2; attempt++) {
            YtResolvedEntry resolved = resolveYouTubeEntry(videoId, attempt > 0);
            if (resolved == null) break;
            HttpURLConnection conn = null;
            try {
                conn = (HttpURLConnection) new URL(resolved.url).openConnection();
                conn.setRequestMethod("GET");
                conn.setConnectTimeout(6000);
                conn.setReadTimeout(15000);
                conn.setInstanceFollowRedirects(true);
                conn.setRequestProperty("User-Agent", resolved.userAgent);
                if (rangeHeader != null && !rangeHeader.trim().isEmpty()) {
                    conn.setRequestProperty("Range", rangeHeader.trim());
                }

                int status = conn.getResponseCode();
                if ((status == 403 || status == 410) && attempt == 0) {
                    conn.disconnect();
                    ytCache.remove(videoId);
                    continue;
                }

                if (status != 200 && status != 206) {
                    conn.disconnect();
                    return new WebResourceResponse(
                        "text/plain",
                        "utf-8",
                        502,
                        "Bad Gateway",
                        corsHeaders,
                        new ByteArrayInputStream(new byte[0])
                    );
                }

                Map<String, String> outHeaders = new HashMap<>(corsHeaders);
                String contentType = conn.getContentType();
                if (contentType == null || contentType.isEmpty()) contentType = resolved.mimeType;
                outHeaders.put("Content-Type", contentType);
                outHeaders.put("Accept-Ranges", "bytes");

                String contentRange = conn.getHeaderField("Content-Range");
                if (contentRange != null && !contentRange.isEmpty()) {
                    outHeaders.put("Content-Range", contentRange);
                }
                String contentLength = conn.getHeaderField("Content-Length");
                if (contentLength != null && !contentLength.isEmpty()) {
                    outHeaders.put("Content-Length", contentLength);
                } else if (rangeHeader == null && resolved.contentLength != null && !resolved.contentLength.isEmpty()) {
                    outHeaders.put("Content-Length", resolved.contentLength);
                }

                String reason = status == 206 ? "Partial Content" : "OK";
                final HttpURLConnection activeConn = conn;
                InputStream bodyStream = new FilterInputStream(conn.getInputStream()) {
                    @Override
                    public void close() throws IOException {
                        try {
                            super.close();
                        } finally {
                            activeConn.disconnect();
                        }
                    }
                };
                return new WebResourceResponse(resolved.mimeType, null, status, reason, outHeaders, bodyStream);
            } catch (Exception ignored) {
                if (conn != null) conn.disconnect();
                ytCache.remove(videoId);
            }
        }

        return new WebResourceResponse(
            "text/plain",
            "utf-8",
            404,
            "Not Found",
            corsHeaders,
            new ByteArrayInputStream(new byte[0])
        );
    }

    private static String readAllUtf8(InputStream is) throws Exception {
        ByteArrayOutputStream baos = new ByteArrayOutputStream();
        byte[] buf = new byte[4096];
        int n;
        while ((n = is.read(buf)) != -1) {
            baos.write(buf, 0, n);
        }
        return baos.toString(StandardCharsets.UTF_8.name());
    }

    public class ByMontaNativeBridge {
        @JavascriptInterface
        public void notifyPlayback(boolean playing, String title, String artist) {
            updatePlaybackService(playing, title, artist, "", 0.0, 0.0);
        }

        @JavascriptInterface
        public void notifyPlaybackState(
            boolean playing,
            String title,
            String artist,
            String artworkUrl,
            double positionSec,
            double durationSec
        ) {
            updatePlaybackService(playing, title, artist, artworkUrl, positionSec, durationSec);
        }

        @JavascriptInterface
        public boolean isAppInBackground() {
            return !activityInForeground;
        }

        @JavascriptInterface
        public String resolveYouTubeAudio(String videoId) {
            try {
                YtResolvedEntry resolved = resolveYouTubeEntry(videoId, false);
                if (resolved == null) return "";
                JSONObject out = new JSONObject();
                out.put("url", "https://localhost/__bymonta_yt__?id=" + Uri.encode(videoId));
                out.put("kind", "mp4");
                out.put("source", "android_native_yt");
                return out.toString();
            } catch (Exception ignored) {
                return "";
            }
        }
    }
}
