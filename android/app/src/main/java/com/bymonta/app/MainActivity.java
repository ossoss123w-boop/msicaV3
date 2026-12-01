package com.bymonta.app;

import android.content.Intent;
import android.os.Build;
import android.os.Bundle;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private boolean serviceRunning = false;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            WebSettings settings = webView.getSettings();
            settings.setMediaPlaybackRequiresUserGesture(false);
            settings.setDomStorageEnabled(true);
            settings.setDatabaseEnabled(true);
            webView.addJavascriptInterface(new ByMontaNativeBridge(), "ByMontaNative");
        }
    }

    @Override
    public void onDestroy() {
        stopPlaybackService();
        super.onDestroy();
    }

    private void updatePlaybackService(boolean playing, String title, String artist) {
        runOnUiThread(() -> {
            if (!playing) {
                stopPlaybackService();
                return;
            }
            try {
                Intent intent = new Intent(MainActivity.this, MediaPlaybackService.class);
                intent.putExtra(MediaPlaybackService.EXTRA_TITLE, title);
                intent.putExtra(MediaPlaybackService.EXTRA_ARTIST, artist);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(intent);
                } else {
                    startService(intent);
                }
                serviceRunning = true;
            } catch (Exception ignored) {
            }
        });
    }

    private void stopPlaybackService() {
        if (!serviceRunning) return;
        try {
            stopService(new Intent(MainActivity.this, MediaPlaybackService.class));
        } catch (Exception ignored) {
        }
        serviceRunning = false;
    }

    public class ByMontaNativeBridge {
        @JavascriptInterface
        public void notifyPlayback(boolean playing, String title, String artist) {
            updatePlaybackService(playing, title, artist);
        }
    }
}
