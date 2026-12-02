package com.bymonta.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.drawable.Icon;
import android.media.MediaMetadata;
import android.media.session.MediaSession;
import android.media.session.PlaybackState;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;
import android.util.LruCache;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MediaPlaybackService extends Service {
    public static final String EXTRA_PLAYING = "playing";
    public static final String EXTRA_TITLE = "title";
    public static final String EXTRA_ARTIST = "artist";
    public static final String EXTRA_ARTWORK = "artwork";
    public static final String EXTRA_POSITION_MS = "position_ms";
    public static final String EXTRA_DURATION_MS = "duration_ms";

    public static final String ACTION_PREV = "com.bymonta.app.action.PREV";
    public static final String ACTION_TOGGLE = "com.bymonta.app.action.TOGGLE";
    public static final String ACTION_NEXT = "com.bymonta.app.action.NEXT";
    public static final String ACTION_STOP = "com.bymonta.app.action.STOP";

    private static final String CHANNEL_ID = "bymonta_media_controls";
    private static final int NOTIFICATION_ID = 4107;

    private PowerManager.WakeLock wakeLock;
    private WifiManager.WifiLock wifiLock;
    private MediaSession mediaSession;
    private NotificationManager notificationManager;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService artExecutor = Executors.newSingleThreadExecutor();
    private final LruCache<String, Bitmap> artworkCache = new LruCache<>(24);

    private Bitmap fallbackArtwork;
    private Bitmap currentArtworkBitmap;
    private String currentArtworkUrl = "";
    private String lastNotificationKey = "";

    private boolean isPlaying = false;
    private String currentTitle = "BY MONTA";
    private String currentArtist = "Tu música, a tu manera";
    private long currentPositionMs = 0L;
    private long currentDurationMs = 0L;

    @Override
    @SuppressWarnings("deprecation")
    public void onCreate() {
        super.onCreate();
        notificationManager = getSystemService(NotificationManager.class);
        createChannel();

        try {
            fallbackArtwork = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
            currentArtworkBitmap = fallbackArtwork;
        } catch (Exception ignored) {
        }

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "bymonta:PlaybackWakeLock");
            wakeLock.setReferenceCounted(false);
        }

        WifiManager wm = (WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE);
        if (wm != null) {
            int mode = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                ? WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                : WifiManager.WIFI_MODE_FULL_HIGH_PERF;
            wifiLock = wm.createWifiLock(mode, "bymonta:PlaybackWifiLock");
            wifiLock.setReferenceCounted(false);
        }

        mediaSession = new MediaSession(this, "ByMontaMediaSession");
        mediaSession.setFlags(
            MediaSession.FLAG_HANDLES_MEDIA_BUTTONS | MediaSession.FLAG_HANDLES_TRANSPORT_CONTROLS
        );
        mediaSession.setCallback(new MediaSession.Callback() {
            @Override
            public void onPlay() {
                MainActivity.dispatchRemoteControl("play");
            }

            @Override
            public void onPause() {
                MainActivity.dispatchRemoteControl("pause");
            }

            @Override
            public void onSkipToNext() {
                MainActivity.dispatchRemoteControl("next");
            }

            @Override
            public void onSkipToPrevious() {
                MainActivity.dispatchRemoteControl("prev");
            }

            @Override
            public void onStop() {
                MainActivity.dispatchRemoteControl("pause");
            }

            @Override
            public void onSeekTo(long pos) {
                currentPositionMs = Math.max(0L, pos);
                updateMediaSessionState();
                MainActivity.dispatchRemoteControl("seek:" + (currentPositionMs / 1000.0));
            }
        });
        mediaSession.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && intent.getAction() != null) {
            String action = intent.getAction();
            if (ACTION_PREV.equals(action)) {
                MainActivity.dispatchRemoteControl("prev");
                return START_STICKY;
            }
            if (ACTION_TOGGLE.equals(action)) {
                MainActivity.dispatchRemoteControl("toggle");
                return START_STICKY;
            }
            if (ACTION_NEXT.equals(action)) {
                MainActivity.dispatchRemoteControl("next");
                return START_STICKY;
            }
            if (ACTION_STOP.equals(action)) {
                MainActivity.dispatchRemoteControl("pause");
                releaseLocks();
                if (mediaSession != null) {
                    mediaSession.setActive(false);
                }
                stopSelf();
                return START_NOT_STICKY;
            }
        }

        boolean nextPlaying = intent == null || intent.getBooleanExtra(EXTRA_PLAYING, true);
        String nextTitle = intent != null ? intent.getStringExtra(EXTRA_TITLE) : null;
        String nextArtist = intent != null ? intent.getStringExtra(EXTRA_ARTIST) : null;
        String nextArtwork = intent != null ? intent.getStringExtra(EXTRA_ARTWORK) : null;
        long nextPosMs = intent != null ? Math.max(0L, intent.getLongExtra(EXTRA_POSITION_MS, currentPositionMs)) : currentPositionMs;
        long nextDurMs = intent != null ? Math.max(0L, intent.getLongExtra(EXTRA_DURATION_MS, currentDurationMs)) : currentDurationMs;

        if (nextTitle == null || nextTitle.trim().isEmpty()) {
            nextTitle = "BY MONTA";
        }
        if (nextArtist == null || nextArtist.trim().isEmpty()) {
            nextArtist = "Tu música, a tu manera";
        }
        if (nextArtwork == null) {
            nextArtwork = "";
        }

        boolean trackChanged = !nextTitle.equals(currentTitle) || !nextArtist.equals(currentArtist);
        boolean playChanged = nextPlaying != isPlaying;
        boolean artChanged = !nextArtwork.equals(currentArtworkUrl);
        boolean durationChanged = Math.abs(nextDurMs - currentDurationMs) >= 1000L;

        isPlaying = nextPlaying;
        currentTitle = nextTitle;
        currentArtist = nextArtist;
        currentPositionMs = nextPosMs;
        currentDurationMs = nextDurMs;

        if (artChanged) {
            currentArtworkUrl = nextArtwork;
            currentArtworkBitmap = resolveCachedOrFallbackArtwork(nextArtwork);
            if (nextArtwork.startsWith("http://") || nextArtwork.startsWith("https://")) {
                if (artworkCache.get(nextArtwork) == null) {
                    fetchArtworkAsync(nextArtwork);
                }
            }
        }

        if (isPlaying) {
            acquireLocks();
            if (mediaSession != null && !mediaSession.isActive()) {
                mediaSession.setActive(true);
            }
        } else {
            releaseLocks();
        }

        if (trackChanged || artChanged || durationChanged || mediaSession != null) {
            updateMediaSessionMetadata();
        }
        updateMediaSessionState();

        String notifKey = currentTitle + "::" + currentArtist + "::" + isPlaying + "::" + currentArtworkUrl;
        if (isPlaying) {
            if (playChanged || trackChanged || artChanged || lastNotificationKey.isEmpty()) {
                lastNotificationKey = notifKey;
                Notification notification = buildNotification();
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                    startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
                } else {
                    startForeground(NOTIFICATION_ID, notification);
                }
            }
        } else {
            if (playChanged || trackChanged || artChanged || !notifKey.equals(lastNotificationKey)) {
                lastNotificationKey = notifKey;
                stopForeground(STOP_FOREGROUND_DETACH);
                if (notificationManager != null) {
                    notificationManager.notify(NOTIFICATION_ID, buildNotification());
                }
            }
        }

        return START_STICKY;
    }

    @Override
    public void onTaskRemoved(Intent rootIntent) {
        stopSelf();
        super.onTaskRemoved(rootIntent);
    }

    @Override
    public void onDestroy() {
        releaseLocks();
        if (mediaSession != null) {
            try {
                mediaSession.setActive(false);
                mediaSession.release();
            } catch (Exception ignored) {
            }
            mediaSession = null;
        }
        artExecutor.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private void acquireLocks() {
        if (wakeLock != null && !wakeLock.isHeld()) {
            try {
                wakeLock.acquire();
            } catch (Exception ignored) {
            }
        }
        if (wifiLock != null && !wifiLock.isHeld()) {
            try {
                wifiLock.acquire();
            } catch (Exception ignored) {
            }
        }
    }

    private void releaseLocks() {
        if (wakeLock != null && wakeLock.isHeld()) {
            try {
                wakeLock.release();
            } catch (Exception ignored) {
            }
        }
        if (wifiLock != null && wifiLock.isHeld()) {
            try {
                wifiLock.release();
            } catch (Exception ignored) {
            }
        }
    }

    private Bitmap resolveCachedOrFallbackArtwork(String artUrl) {
        if (artUrl != null && !artUrl.isEmpty()) {
            Bitmap hit = artworkCache.get(artUrl);
            if (hit != null && !hit.isRecycled()) {
                return hit;
            }
        }
        return fallbackArtwork;
    }

    private void fetchArtworkAsync(String artUrl) {
        artExecutor.execute(() -> {
            Bitmap loaded = downloadBitmap(artUrl);
            if (loaded == null) return;
            artworkCache.put(artUrl, loaded);
            mainHandler.post(() -> {
                if (!artUrl.equals(currentArtworkUrl)) return;
                currentArtworkBitmap = loaded;
                updateMediaSessionMetadata();
                if (notificationManager != null) {
                    notificationManager.notify(NOTIFICATION_ID, buildNotification());
                }
            });
        });
    }

    private static Bitmap downloadBitmap(String rawUrl) {
        HttpURLConnection conn = null;
        try {
            conn = (HttpURLConnection) new URL(rawUrl).openConnection();
            conn.setConnectTimeout(3500);
            conn.setReadTimeout(4500);
            conn.setInstanceFollowRedirects(true);
            conn.setRequestProperty("User-Agent", "Mozilla/5.0");
            if (conn.getResponseCode() != 200) return null;
            try (InputStream is = conn.getInputStream()) {
                Bitmap decoded = BitmapFactory.decodeStream(is);
                if (decoded == null) return null;
                int maxDim = 512;
                int w = decoded.getWidth();
                int h = decoded.getHeight();
                if (w > maxDim || h > maxDim) {
                    float scale = Math.min((float) maxDim / w, (float) maxDim / h);
                    Bitmap scaled = Bitmap.createScaledBitmap(
                        decoded,
                        Math.max(1, Math.round(w * scale)),
                        Math.max(1, Math.round(h * scale)),
                        true
                    );
                    if (scaled != decoded) decoded.recycle();
                    return scaled;
                }
                return decoded;
            }
        } catch (Exception ignored) {
            return null;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    private void updateMediaSessionMetadata() {
        if (mediaSession == null) return;
        MediaMetadata.Builder meta = new MediaMetadata.Builder()
            .putString(MediaMetadata.METADATA_KEY_TITLE, currentTitle)
            .putString(MediaMetadata.METADATA_KEY_ARTIST, currentArtist)
            .putString(MediaMetadata.METADATA_KEY_ALBUM, "BY MONTA");
        if (currentDurationMs > 0) {
            meta.putLong(MediaMetadata.METADATA_KEY_DURATION, currentDurationMs);
        }
        if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
            meta.putBitmap(MediaMetadata.METADATA_KEY_ALBUM_ART, currentArtworkBitmap);
            meta.putBitmap(MediaMetadata.METADATA_KEY_ART, currentArtworkBitmap);
        }
        mediaSession.setMetadata(meta.build());
    }

    private void updateMediaSessionState() {
        if (mediaSession == null) return;
        long actions = PlaybackState.ACTION_PLAY
            | PlaybackState.ACTION_PAUSE
            | PlaybackState.ACTION_PLAY_PAUSE
            | PlaybackState.ACTION_SKIP_TO_NEXT
            | PlaybackState.ACTION_SKIP_TO_PREVIOUS
            | PlaybackState.ACTION_SEEK_TO
            | PlaybackState.ACTION_STOP;
        int state = isPlaying ? PlaybackState.STATE_PLAYING : PlaybackState.STATE_PAUSED;
        float speed = isPlaying ? 1.0f : 0.0f;
        PlaybackState pbState = new PlaybackState.Builder()
            .setActions(actions)
            .setState(state, Math.max(0L, currentPositionMs), speed)
            .build();
        mediaSession.setPlaybackState(pbState);
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && notificationManager != null) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "Controles de reproducción",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Muestra controles en la pantalla de bloqueo y mantiene la música en segundo plano.");
            channel.setShowBadge(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            notificationManager.createNotificationChannel(channel);
        }
    }

    private PendingIntent actionPendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, MediaPlaybackService.class);
        intent.setAction(action);
        return PendingIntent.getService(
            this,
            requestCode,
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );
    }

    private Notification buildNotification() {
        Intent launchIntent = new Intent(this, MainActivity.class);
        launchIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent contentIntent = PendingIntent.getActivity(
            this,
            0,
            launchIntent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE
        );

        PendingIntent prevIntent = actionPendingIntent(ACTION_PREV, 101);
        PendingIntent toggleIntent = actionPendingIntent(ACTION_TOGGLE, 102);
        PendingIntent nextIntent = actionPendingIntent(ACTION_NEXT, 103);
        PendingIntent deleteIntent = actionPendingIntent(ACTION_STOP, 104);

        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            ? new Notification.Builder(this, CHANNEL_ID)
            : new Notification.Builder(this);

        builder
            .setContentTitle(currentTitle)
            .setContentText(currentArtist)
            .setSubText("BY MONTA")
            .setSmallIcon(R.drawable.ic_stat_bymonta)
            .setContentIntent(contentIntent)
            .setDeleteIntent(deleteIntent)
            .setOngoing(isPlaying)
            .setOnlyAlertOnce(true)
            .setShowWhen(false)
            .setColor(0xFFE11D48)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(Notification.VISIBILITY_PUBLIC);

        if (currentArtworkBitmap != null && !currentArtworkBitmap.isRecycled()) {
            builder.setLargeIcon(currentArtworkBitmap);
        }

        builder.addAction(
            new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_media_previous),
                "Anterior",
                prevIntent
            ).build()
        );
        builder.addAction(
            new Notification.Action.Builder(
                Icon.createWithResource(
                    this,
                    isPlaying ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play
                ),
                isPlaying ? "Pausar" : "Reproducir",
                toggleIntent
            ).build()
        );
        builder.addAction(
            new Notification.Action.Builder(
                Icon.createWithResource(this, android.R.drawable.ic_media_next),
                "Siguiente",
                nextIntent
            ).build()
        );

        if (mediaSession != null) {
            builder.setStyle(
                new Notification.MediaStyle()
                    .setMediaSession(mediaSession.getSessionToken())
                    .setShowActionsInCompactView(0, 1, 2)
            );
        }

        return builder.build();
    }
}
