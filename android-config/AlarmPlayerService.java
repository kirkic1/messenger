package com.kirkic1.messenger;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.ToneGenerator;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.speech.tts.TextToSpeech;

import androidx.core.app.NotificationCompat;

import org.json.JSONObject;

/**
 * Foreground service that actually sounds the alarm: built-in beeps, volume
 * ramp, vibration and custom audio. Kept separate from the screen so the sound
 * keeps playing if the activity has not come up yet.
 */
public class AlarmPlayerService extends Service {

    static final String ACTION_START = "com.kirkic1.messenger.ALARM_PLAY";
    static final String ACTION_STOP = "com.kirkic1.messenger.ALARM_PLAY_STOP";
    static final int PLAYER_NOTIF = 74022;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private ToneGenerator tone;
    private MediaPlayer player;
    private Vibrator vibrator;
    private TextToSpeech tts;
    private AudioManager audio;
    private int originalVolume = -1;
    private int targetVolume = 70;
    private int durationMs = 45000;
    private long startedAt = 0;
    private boolean ramp = true;
    private int toneType = ToneGenerator.TONE_PROP_BEEP;
    private long beepGap = 1500;
    private Runnable beeper;
    private Runnable stopper;
    private Runnable ramper;

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (intent != null && ACTION_STOP.equals(intent.getAction())) {
            stopSelf();
            return START_NOT_STICKY;
        }
        String json = intent == null ? null : intent.getStringExtra("ring");
        if (json == null || json.isEmpty()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        try {
            begin(json);
        } catch (Exception e) {
            stopSelf();
        }
        return START_STICKY;
    }

    private void begin(String json) throws Exception {
        JSONObject r = new JSONObject(json);
        String melody = r.optString("melody", "soft");
        targetVolume = Math.max(0, Math.min(100, r.optInt("volume", 70)));
        durationMs = Math.max(5, Math.min(300, r.optInt("duration", 45))) * 1000;
        ramp = r.optBoolean("ramp", true);
        startedAt = SystemClock.elapsedRealtime();

        pickTone(melody);
        startForeground(PLAYER_NOTIF, playerNotification(r.optString("title", "Будильник"), r.optString("lessonTime", "")));

        audio = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
        if (audio != null) {
            try { originalVolume = audio.getStreamVolume(AudioManager.STREAM_ALARM); } catch (Exception ignored) {}
        }

        String custom = r.optString("sound", "");
        if (!custom.isEmpty() && new java.io.File(custom).exists()) playFile(custom);
        else playTone();

        applyVolume(ramp ? Math.max(8, targetVolume / 4) : targetVolume);
        if (ramp) scheduleRamp();
        if (r.optBoolean("vibrate", true)) startVibration(r.optString("vibe", "medium"));

        String voice = r.optString("voice", "");
        if (!voice.isEmpty()) speak(voice);

        stopper = this::stopSelf;
        handler.postDelayed(stopper, durationMs);
    }

    /** Optional spoken greeting; Russian when the phone has the voice pack. */
    private void speak(String text) {
        try {
            tts = new TextToSpeech(this, status -> {
                try {
                    if (status == TextToSpeech.SUCCESS && tts != null) {
                        int res = tts.setLanguage(new java.util.Locale("ru", "RU"));
                        if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                            tts.setLanguage(java.util.Locale.getDefault());
                        }
                        tts.speak(text, TextToSpeech.QUEUE_FLUSH, null, "corn-alarm");
                    }
                } catch (Exception ignored) {}
            });
        } catch (Exception ignored) {}
    }

    private void pickTone(String melody) {
        switch (melody == null ? "" : melody) {
            case "sunrise":
                toneType = ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD;
                beepGap = 1400;
                break;
            case "classic":
                toneType = ToneGenerator.TONE_CDMA_ABBR_ALERT;
                beepGap = 1300;
                break;
            case "urgent":
                toneType = ToneGenerator.TONE_CDMA_EMERGENCY_RINGBACK;
                beepGap = 850;
                break;
            case "system":
                toneType = ToneGenerator.TONE_PROP_BEEP2;
                beepGap = 1200;
                break;
            default:
                toneType = ToneGenerator.TONE_PROP_BEEP;
                beepGap = 1600;
        }
    }

    private Notification playerNotification(String title, String lesson) {
        Intent open = new Intent(this, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(this, 9920, open, flags);
        Intent stop = new Intent(this, AlarmReceiver.class).setAction(AlarmReceiver.ACTION_STOP);
        PendingIntent stopPi = PendingIntent.getBroadcast(this, 9921, stop, flags);
        String sub = lesson.isEmpty() ? "Пора вставать" : "Первая пара в " + lesson;
        return new NotificationCompat.Builder(this, AlarmStore.CHANNEL_PLAYER)
                .setSmallIcon(R.drawable.ic_stat_corn)
                .setContentTitle(title)
                .setContentText(sub)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setOngoing(true)
                .setContentIntent(pi)
                .addAction(0, "Отключить", stopPi)
                .build();
    }

    private void playTone() {
        try {
            tone = new ToneGenerator(AudioManager.STREAM_ALARM, 100);
        } catch (RuntimeException e) {
            return;
        }
        beeper = new Runnable() {
            @Override public void run() {
                try { if (tone != null) tone.startTone(toneType, 700); } catch (Exception ignored) {}
                handler.postDelayed(this, beepGap);
            }
        };
        handler.post(beeper);
    }

    private void playFile(String path) {
        try {
            player = new MediaPlayer();
            player.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_ALARM)
                    .setContentType(AudioAttributes.CONTENT_TYPE_MUSIC)
                    .build());
            player.setDataSource(path);
            player.setLooping(true);
            player.prepare();
            player.start();
        } catch (Exception e) {
            player = null;
            playTone();
        }
    }

    private void scheduleRamp() {
        ramper = new Runnable() {
            @Override public void run() {
                long elapsed = SystemClock.elapsedRealtime() - startedAt;
                if (elapsed >= durationMs) return;
                int pct = (int) (Math.min(1.0, elapsed / 45000.0) * targetVolume);
                applyVolume(Math.max(8, pct));
                handler.postDelayed(this, 4000);
            }
        };
        handler.postDelayed(ramper, 4000);
        handler.postDelayed(() -> applyVolume(targetVolume), Math.min(45000, durationMs));
    }

    private void applyVolume(int pct) {
        if (audio == null) return;
        try {
            int max = audio.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            int idx = Math.round(Math.max(0, Math.min(100, pct)) / 100f * max);
            audio.setStreamVolume(AudioManager.STREAM_ALARM, idx, 0);
        } catch (Exception ignored) {}
        if (player != null) {
            try { player.setVolume(Math.min(1f, Math.max(0.02f, pct / 100f)), Math.min(1f, Math.max(0.02f, pct / 100f))); } catch (Exception ignored) {}
        }
    }

    private void startVibration(String vibe) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm == null ? null : vm.getDefaultVibrator();
            } else {
                vibrator = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;
            long[] pattern;
            switch (vibe == null ? "" : vibe) {
                case "short": pattern = new long[]{0, 280, 500}; break;
                case "long": pattern = new long[]{0, 900, 350, 900}; break;
                case "heartbeat": pattern = new long[]{0, 180, 120, 180, 650}; break;
                default: pattern = new long[]{0, 500, 320, 500, 320};
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
            } else {
                vibrator.vibrate(pattern, 0);
            }
        } catch (Exception ignored) {}
    }

    static void stop(Context ctx) {
        try {
            Intent i = new Intent(ctx, AlarmPlayerService.class).setAction(ACTION_STOP);
            ctx.startService(i);
        } catch (Exception ignored) {}
    }

    @Override
    public void onDestroy() {
        try {
            if (beeper != null) handler.removeCallbacks(beeper);
            if (stopper != null) handler.removeCallbacks(stopper);
            if (ramper != null) handler.removeCallbacks(ramper);
            handler.removeCallbacksAndMessages(null);
        } catch (Exception ignored) {}
        try { if (tone != null) { tone.stopTone(); tone.release(); } } catch (Exception ignored) {}
        try { if (player != null) { player.stop(); player.release(); } } catch (Exception ignored) {}
        try { if (vibrator != null) vibrator.cancel(); } catch (Exception ignored) {}
        try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Exception ignored) {}
        if (audio != null && originalVolume >= 0) {
            try { audio.setStreamVolume(AudioManager.STREAM_ALARM, originalVolume, 0); } catch (Exception ignored) {}
        }
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) { nm.cancel(PLAYER_NOTIF); nm.cancel(AlarmStore.NOTIF_ID); }
        } catch (Exception ignored) {}
        stopForeground(true);
        super.onDestroy();
    }
}
