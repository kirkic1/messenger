package com.kirkic1.messenger;

import android.app.Notification;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;

import androidx.core.app.NotificationCompat;

/**
 * Entry point for every alarm: boots, time changes and the actual ring.
 * The full-screen notification is what reliably wakes a locked phone and opens
 * the ringing screen, while a foreground service owns the sound itself.
 */
public class AlarmReceiver extends BroadcastReceiver {

    static final String ACTION_FIRE = "com.kirkic1.messenger.ALARM_FIRE";
    static final String ACTION_STOP = "com.kirkic1.messenger.ALARM_STOP";
    static final String ACTION_SNOOZE = "com.kirkic1.messenger.ALARM_SNOOZE";

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();

        if (ACTION_STOP.equals(action)) {
            String json = intent.getStringExtra("ring");
            if (json != null && !json.isEmpty()) {
                try {
                    org.json.JSONObject r = new org.json.JSONObject(json);
                    String baseId = r.optString("baseId", r.optString("id", ""));
                    AlarmStore.cancelChain(ctx, baseId);
                } catch (Exception ignored) {}
            }
            AlarmPlayerService.stop(ctx);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(AlarmStore.NOTIF_ID);
            return;
        }

        if (ACTION_SNOOZE.equals(action)) {
            String json = intent.getStringExtra("ring");
            if (json != null && !json.isEmpty()) {
                try {
                    org.json.JSONObject r = new org.json.JSONObject(json);
                    int minutes = intent.getIntExtra("minutes", r.optInt("snooze", 5));
                    AlarmStore.snooze(ctx, r, minutes);
                } catch (Exception ignored) {}
            }
            AlarmPlayerService.stop(ctx);
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(AlarmStore.NOTIF_ID);
            return;
        }

        if (Intent.ACTION_BOOT_COMPLETED.equals(action)
                || "android.intent.action.LOCKED_BOOT_COMPLETED".equals(action)
                || Intent.ACTION_TIME_CHANGED.equals(action)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(action)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
                || "android.intent.action.DATE_CHANGED".equals(action)) {
            // Restore every pending ring from the stored plan. Works without
            // opening CornGram, and after a reboot.
            AlarmStore.ensureChannels(ctx);
            AlarmStore.reschedule(ctx);
            return;
        }

        if (!ACTION_FIRE.equals(action)) return;

        String json = intent.getStringExtra("ring");
        if (json == null || json.isEmpty()) return;

        AlarmStore.ensureChannels(ctx);
        MainActivity.deliverAlarm(json);
        startPlayer(ctx, json);
        postFullScreen(ctx, json);
    }

    private static void startPlayer(Context ctx, String json) {
        Intent svc = new Intent(ctx, AlarmPlayerService.class);
        svc.setAction(AlarmPlayerService.ACTION_START);
        svc.putExtra("ring", json);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) ctx.startForegroundService(svc);
            else ctx.startService(svc);
        } catch (Exception ignored) {}
    }

    private static void postFullScreen(Context ctx, String json) {
        String title = "Будильник";
        String text = "Пора вставать";
        int snoozeMin = 5;
        try {
            org.json.JSONObject r = new org.json.JSONObject(json);
            if (!r.optString("title").isEmpty()) title = r.optString("title");
            if (!r.optString("text").isEmpty()) text = r.optString("text");
            // The web screen expands these placeholders itself; the shade
            // notification used to show the raw "{time}" template.
            text = text
                    .replace("{time}", r.optString("lessonTime", ""))
                    .replace("{lesson}", r.optString("lessonTitle", ""))
                    .replace("{group}", r.optString("group", ""));
            snoozeMin = Math.max(0, r.optInt("snooze", 5));
        } catch (Exception ignored) {}

        Intent full = new Intent(ctx, MainActivity.class);
        full.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        full.putExtra("alarmRing", json);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent fullPi = PendingIntent.getActivity(ctx, 9912, full, flags);

        Intent stop = new Intent(ctx, AlarmReceiver.class).setAction(ACTION_STOP).putExtra("ring", json);
        PendingIntent stopPi = PendingIntent.getBroadcast(ctx, 9913, stop, flags);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, AlarmStore.CHANNEL)
                .setSmallIcon(R.drawable.ic_stat_corn)
                .setContentTitle(title)
                .setContentText(text)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
                .setPriority(NotificationCompat.PRIORITY_MAX)
                .setCategory(NotificationCompat.CATEGORY_ALARM)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setOngoing(true)
                .setAutoCancel(false)
                .setFullScreenIntent(fullPi, true)
                .setContentIntent(fullPi)
                .addAction(0, "Отключить", stopPi);

        if (snoozeMin > 0) {
            Intent sn = new Intent(ctx, AlarmReceiver.class).setAction(ACTION_SNOOZE)
                    .putExtra("ring", json).putExtra("minutes", snoozeMin);
            PendingIntent snPi = PendingIntent.getBroadcast(ctx, 9914, sn, flags);
            b.addAction(0, "Отложить на " + snoozeMin + " мин", snPi);
        }

        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) {
            Notification n = b.build();
            n.flags |= Notification.FLAG_INSISTENT;
            nm.notify(AlarmStore.NOTIF_ID, n);
        }
    }
}
