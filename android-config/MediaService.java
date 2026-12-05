package com.kirkic1.messenger;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Build;
import android.os.IBinder;
import android.util.Base64;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

import android.support.v4.media.MediaMetadataCompat;
import android.support.v4.media.session.MediaSessionCompat;
import android.support.v4.media.session.PlaybackStateCompat;

import androidx.core.app.NotificationCompat;

/**
 * The media player in the shade. Music itself plays inside the WebView; this
 * service mirrors its state and keeps the process alive while playing.
 */
public class MediaService extends Service {

    static final int ID = 7500;
    static final String A_TOGGLE = "ms.media.toggle";
    static final String A_NEXT = "ms.media.next";
    static final String A_PREV = "ms.media.prev";
    static final String A_STOP = "ms.media.stop";

    private static MediaSessionCompat session;
    private static String title = "";
    private static String artist = "";
    private static boolean playing = false;
    private static long position = 0;
    private static long duration = 0;
    private static boolean started = false;
    private static Bitmap art = null;
    private static String artKey = "";

    static void update(Context ctx, String t, String a, boolean p, long pos, long dur, String artUrl) {
        Intent i = new Intent(ctx, MediaService.class);
        i.putExtra("title", t == null ? "" : t);
        i.putExtra("artist", a == null ? "" : a);
        i.putExtra("playing", p);
        i.putExtra("position", pos);
        i.putExtra("duration", dur);
        i.putExtra("art", artUrl == null ? "" : artUrl);
        try {
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Exception ignored) {}
    }

    static void stop(Context ctx) {
        try { ctx.stopService(new Intent(ctx, MediaService.class)); } catch (Exception ignored) {}
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(ID);
        } catch (Exception ignored) {}
    }

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public void onCreate() {
        super.onCreate();
        CornNotifs.channels(this);
        session = new MediaSessionCompat(this, "CornGram");
        session.setCallback(new MediaSessionCompat.Callback() {
            @Override public void onPlay() { send("media_play_pause"); }
            @Override public void onPause() { send("media_play_pause"); }
            @Override public void onSkipToNext() { send("media_next"); }
            @Override public void onSkipToPrevious() { send("media_prev"); }
            @Override public void onStop() { send("media_stop"); stopSelf(); }
            @Override public void onSeekTo(long pos) { sendPos(pos); }
        });
        session.setActive(true);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent == null) return START_NOT_STICKY;
        String a = intent.getAction();
        if (A_TOGGLE.equals(a)) { send("media_play_pause"); return START_STICKY; }
        if (A_NEXT.equals(a)) { send("media_next"); return START_STICKY; }
        if (A_PREV.equals(a)) { send("media_prev"); return START_STICKY; }
        if (A_STOP.equals(a)) { send("media_stop"); stopSelf(); return START_NOT_STICKY; }

        title = intent.getStringExtra("title") == null ? "" : intent.getStringExtra("title");
        artist = intent.getStringExtra("artist") == null ? "" : intent.getStringExtra("artist");
        playing = intent.getBooleanExtra("playing", false);
        position = intent.getLongExtra("position", 0);
        duration = intent.getLongExtra("duration", 0);
        if (duration < 0) duration = 0;
        ensureArt(intent.getStringExtra("art"));
        post();
        started = true;
        return START_STICKY;
    }

    private void post() {
        int pf = CornNotifs.piFlags(false);
        PendingIntent open = PendingIntent.getActivity(this, 7501,
                new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP), pf);
        PendingIntent prev = PendingIntent.getService(this, 7502, new Intent(this, MediaService.class).setAction(A_PREV), pf);
        PendingIntent toggle = PendingIntent.getService(this, 7503, new Intent(this, MediaService.class).setAction(A_TOGGLE), pf);
        PendingIntent next = PendingIntent.getService(this, 7504, new Intent(this, MediaService.class).setAction(A_NEXT), pf);
        PendingIntent stop = PendingIntent.getService(this, 7505, new Intent(this, MediaService.class).setAction(A_STOP), pf);

        NotificationCompat.Builder b = new NotificationCompat.Builder(this, CornNotifs.CH_MEDIA)
                .setSmallIcon(R.drawable.ic_stat_corn)
                .setContentTitle(title.isEmpty() ? "CornGram" : title)
                .setContentText(artist)
                .setContentIntent(open)
                .setOnlyAlertOnce(true)
                .setShowWhen(false)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setDeleteIntent(stop)
                .addAction(android.R.drawable.ic_media_previous, "Предыдущий", prev)
                .addAction(playing ? android.R.drawable.ic_media_pause : android.R.drawable.ic_media_play, playing ? "Пауза" : "Играть", toggle)
                .addAction(android.R.drawable.ic_media_next, "Следующий", next)
                .setStyle(new androidx.media.app.NotificationCompat.MediaStyle()
                        .setMediaSession(session.getSessionToken())
                        .setShowActionsInCompactView(0, 1, 2));

        if (art != null) b.setLargeIcon(art);
        Notification n = b.build();
        try {
            if (Build.VERSION.SDK_INT >= 29) startForeground(ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            else startForeground(ID, n);
        } catch (Exception ignored) {}

        try {
            MediaMetadataCompat.Builder meta = new MediaMetadataCompat.Builder()
                    .putString(MediaMetadataCompat.METADATA_KEY_TITLE, title)
                    .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, artist)
                    .putLong(MediaMetadataCompat.METADATA_KEY_DURATION, duration);
            if (art != null) meta.putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, art);
            session.setMetadata(meta.build());
            long actions = PlaybackStateCompat.ACTION_PLAY | PlaybackStateCompat.ACTION_PAUSE
                    | PlaybackStateCompat.ACTION_PLAY_PAUSE | PlaybackStateCompat.ACTION_SKIP_TO_NEXT
                    | PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS | PlaybackStateCompat.ACTION_SEEK_TO;
            session.setPlaybackState(new PlaybackStateCompat.Builder()
                    .setActions(actions)
                    .setState(playing ? PlaybackStateCompat.STATE_PLAYING : PlaybackStateCompat.STATE_PAUSED,
                            position, playing ? 1f : 0f)
                    .build());
        } catch (Exception ignored) {}
    }

    // Cover art: the web player passes a data: URL for downloaded tracks or a
    // normal https URL otherwise. Load it once per track, off the main thread,
    // and repost the notification when it is ready.
    private void ensureArt(final String url) {
        final String want = url == null ? "" : url;
        if (want.equals(artKey)) return;
        artKey = want;
        art = null;
        if (want.isEmpty()) return;
        new Thread(new Runnable() {
            @Override
            public void run() {
                final Bitmap bm = loadArt(want);
                if (!want.equals(artKey)) return;
                art = bm;
                android.os.Handler h = new android.os.Handler(getMainLooper());
                h.post(new Runnable() {
                    @Override
                    public void run() {
                        if (want.equals(artKey)) post();
                    }
                });
            }
        }).start();
    }

    private static Bitmap loadArt(String url) {
        try {
            byte[] data;
            if (url.startsWith("data:")) {
                int i = url.indexOf("base64,");
                if (i < 0) return null;
                data = Base64.decode(url.substring(i + 7), Base64.DEFAULT);
            } else {
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(8000);
                c.setReadTimeout(12000);
                c.setInstanceFollowRedirects(true);
                c.setRequestProperty("User-Agent", "CornGram/1.0");
                if (c.getResponseCode() >= 400) return null;
                InputStream in = c.getInputStream();
                ByteArrayOutputStream bo = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int r;
                int total = 0;
                while ((r = in.read(buf)) > 0 && total < 8 * 1024 * 1024) {
                    bo.write(buf, 0, r);
                    total += r;
                }
                in.close();
                data = bo.toByteArray();
            }
            BitmapFactory.Options probe = new BitmapFactory.Options();
            probe.inJustDecodeBounds = true;
            BitmapFactory.decodeByteArray(data, 0, data.length, probe);
            int scale = 1;
            while (probe.outWidth / scale > 512) scale *= 2;
            BitmapFactory.Options opts = new BitmapFactory.Options();
            opts.inSampleSize = scale;
            return BitmapFactory.decodeByteArray(data, 0, data.length, opts);
        } catch (Exception e) {
            return null;
        }
    }

    private void send(String action) {
        NotifActionReceiver.dispatch(this, action, null, null);
    }

    private void sendPos(long pos) {
        NotifActionReceiver.dispatch(this, "media_seek", null, String.valueOf(pos));
    }

    @Override
    public void onDestroy() {
        try { stopForeground(true); } catch (Exception ignored) {}
        try {
            if (session != null) { session.setActive(false); session.release(); }
        } catch (Exception ignored) {}
        session = null;
        playing = false;
        started = false;
        super.onDestroy();
    }
}
