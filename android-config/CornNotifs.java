package com.kirkic1.messenger;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.app.Person;
import androidx.core.app.RemoteInput;

/**
 * Rich shade notifications: Telegram-style message with inline reply, incoming
 * call with answer/decline, and the media player notification channel.
 */
public final class CornNotifs {

    static final String CH_MSG = "ms_messages_v2";
    static final String CH_CALL = "ms_calls_v2";
    static final String CH_MEDIA = "ms_media_v2";
    static final String REPLY_KEY = "ms_reply_text";
    static final String CALL_TAG = "ms_call";
    static final int CALL_ID = 7310;

    static final String A_REPLY = "ms.notif.reply";
    static final String A_READ = "ms.notif.read";
    static final String A_ANSWER = "ms.notif.answer";
    static final String A_DECLINE = "ms.notif.decline";

    static final String PREFS = "corn_notifs";

    private CornNotifs() {}

    // The web app knows which chats are muted; the Firebase service does not.
    static void setMuted(Context ctx, String csv, boolean all) {
        try {
            ctx.getSharedPreferences(PREFS, 0).edit()
                    .putString("muted", csv == null ? "" : csv)
                    .putBoolean("all", all)
                    .apply();
        } catch (Exception ignored) {}
    }

    static boolean isMuted(Context ctx, String chatId) {
        try {
            android.content.SharedPreferences p = ctx.getSharedPreferences(PREFS, 0);
            if (p.getBoolean("all", false)) return true;
            String csv = p.getString("muted", "");
            if (csv == null || csv.isEmpty() || chatId == null || chatId.isEmpty()) return false;
            for (String s : csv.split(",")) if (s.trim().equals(chatId)) return true;
        } catch (Exception ignored) {}
        return false;
    }

    static int hash(String s) {
        return Math.abs(String.valueOf(s).hashCode()) % 100000;
    }

    static int piFlags(boolean mutable) {
        int f = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23 && !mutable) f |= PendingIntent.FLAG_IMMUTABLE;
        if (Build.VERSION.SDK_INT >= 31 && mutable) f |= PendingIntent.FLAG_MUTABLE;
        return f;
    }

    static void channels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION).build();

        NotificationChannel msg = new NotificationChannel(CH_MSG, "Сообщения", NotificationManager.IMPORTANCE_HIGH);
        msg.setDescription("Новые сообщения CornGram");
        msg.enableVibration(true);
        msg.setVibrationPattern(new long[]{0, 70, 60, 70});
        msg.setShowBadge(true);
        try { msg.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION), attrs); } catch (Exception ignored) {}
        nm.createNotificationChannel(msg);

        NotificationChannel call = new NotificationChannel(CH_CALL, "Звонки", NotificationManager.IMPORTANCE_HIGH);
        call.setDescription("Входящие звонки CornGram");
        call.enableVibration(true);
        call.setVibrationPattern(new long[]{0, 600, 400, 600, 400, 600});
        call.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        try { call.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE), attrs); } catch (Exception ignored) {}
        nm.createNotificationChannel(call);

        NotificationChannel media = new NotificationChannel(CH_MEDIA, "Плеер", NotificationManager.IMPORTANCE_LOW);
        media.setDescription("Управление музыкой");
        media.setShowBadge(false);
        media.setSound(null, null);
        nm.createNotificationChannel(media);
    }

    private static PendingIntent openApp(Context ctx, String chatId) {
        Intent i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        if (chatId != null && !chatId.isEmpty()) {
            i.putExtra("msAction", "open_chat");
            i.putExtra("msChat", chatId);
        }
        int req = 70000 + hash("open:" + chatId) % 1000;
        return PendingIntent.getActivity(ctx, req, i, piFlags(false));
    }

    static void showMessage(Context ctx, String chatId, String title, String body) {
        if (isMuted(ctx, chatId)) return;
        channels(ctx);
        String tag = "chat:" + chatId;
        int id = 7400 + hash(tag) % 400;
        String who = title == null || title.isEmpty() ? "CornGram" : title;
        String text = body == null ? "" : body;

        Intent read = new Intent(ctx, NotifActionReceiver.class).setAction(A_READ).putExtra("chatId", chatId);
        PendingIntent readPi = PendingIntent.getBroadcast(ctx, 76000 + hash(tag) % 500, read, piFlags(false));
        Intent reply = new Intent(ctx, NotifActionReceiver.class).setAction(A_REPLY).putExtra("chatId", chatId);
        PendingIntent replyPi = PendingIntent.getBroadcast(ctx, 77000 + hash(tag) % 500, reply, piFlags(true));

        RemoteInput ri = new RemoteInput.Builder(REPLY_KEY).setLabel("Ответить…").build();
        NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
                R.drawable.ic_stat_reply, "Ответить", replyPi)
                .addRemoteInput(ri)
                .setAllowGeneratedReplies(true)
                .build();
        NotificationCompat.Action readAction = new NotificationCompat.Action.Builder(
                R.drawable.ic_stat_done, "Прочитать", readPi).build();

        Person me = new Person.Builder().setName("Вы").build();
        Person them = new Person.Builder().setName(who).build();
        NotificationCompat.MessagingStyle style = new NotificationCompat.MessagingStyle(me)
                .setConversationTitle(who)
                .addMessage(text, System.currentTimeMillis(), them);

        NotificationCompat.Builder b = new NotificationCompat.Builder(ctx, CH_MSG)
                .setSmallIcon(R.drawable.ic_stat_corn)
                .setStyle(style)
                .setContentTitle(who)
                .setContentText(text)
                .setContentIntent(openApp(ctx, chatId))
                .setAutoCancel(true)
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setGroup("ms_messages")
                .addAction(replyAction)
                .addAction(readAction);
        try { NotificationManagerCompat.from(ctx).notify(tag, id, b.build()); } catch (SecurityException ignored) {}
    }

    static void cancelMessage(Context ctx, String chatId) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel("chat:" + chatId, 7400 + hash("chat:" + chatId) % 400);
        } catch (Exception ignored) {}
    }

    static void showCall(Context ctx, String chatId, String name, boolean video) {
        if (isMuted(ctx, chatId)) return;
        channels(ctx);
        String who = name == null || name.isEmpty() ? "CornGram" : name;
        PendingIntent open = openApp(ctx, chatId);
        Intent answer = new Intent(ctx, NotifActionReceiver.class).setAction(A_ANSWER).putExtra("chatId", chatId);
        Intent decline = new Intent(ctx, NotifActionReceiver.class).setAction(A_DECLINE).putExtra("chatId", chatId);
        PendingIntent answerPi = PendingIntent.getBroadcast(ctx, 78001, answer, piFlags(false));
        PendingIntent declinePi = PendingIntent.getBroadcast(ctx, 78002, decline, piFlags(false));

        Notification.Builder nb = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(ctx, CH_CALL)
                : new Notification.Builder(ctx);
        nb.setSmallIcon(R.drawable.ic_stat_call)
                .setContentTitle(video ? "Видеозвонок" : "Входящий звонок")
                .setContentText(who)
                .setContentIntent(open)
                .setCategory(Notification.CATEGORY_CALL)
                .setOngoing(true)
                .setAutoCancel(false)
                .setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC);
        if (Build.VERSION.SDK_INT >= 26) nb.setTimeoutAfter(45000);
        try { nb.setFullScreenIntent(open, true); } catch (Exception ignored) {}
        if (Build.VERSION.SDK_INT >= 31) {
            android.app.Person person = new android.app.Person.Builder()
                    .setName(who)
                    .setImportant(true)
                    .build();
            nb.setStyle(Notification.CallStyle.forIncomingCall(person, declinePi, answerPi));
        } else {
            nb.addAction(new Notification.Action.Builder(
                    Icon.createWithResource(ctx, R.drawable.ic_stat_end), "Отклонить", declinePi).build());
            nb.addAction(new Notification.Action.Builder(
                    Icon.createWithResource(ctx, R.drawable.ic_stat_call), "Ответить", answerPi).build());
        }
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(CALL_TAG, CALL_ID, nb.build());
        } catch (Exception ignored) {}
    }

    static void cancelCall(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(CALL_TAG, CALL_ID);
        } catch (Exception ignored) {}
    }
}
