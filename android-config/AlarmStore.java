package com.kirkic1.messenger;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.util.HashSet;
import java.util.Set;

/**
 * Persistent storage and scheduling for the smart alarm.
 *
 * The web layer computes the exact ring list (schedule-aware) and hands it over
 * with {@link #save}. Native side only has to sound and schedule; it also keeps
 * the last plan on disk so a reboot can restore every pending alarm without the
 * app being opened.
 */
public final class AlarmStore {

    static final String PREFS = "corn_alarm";
    static final String KEY_CONFIG = "config";
    static final String KEY_RINGS = "rings";
    static final String KEY_SCHEDULED = "scheduled";
    static final String CHANNEL = "corn_alarm";
    static final String CHANNEL_PLAYER = "corn_alarm_player";
    static final String CHANNEL_INFO = "corn_alarm_info";
    static final int NOTIF_ID = 74021;

    private AlarmStore() {}

    static SharedPreferences prefs(Context c) {
        return storageContext(c).getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /**
     * Device-protected storage is readable before the first unlock, which is
     * what makes an alarm restored after a night reboot still work. On older
     * Android it simply falls back to regular storage.
     */
    static Context storageContext(Context c) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            try { return c.createDeviceProtectedStorageContext(); } catch (Exception ignored) {}
        }
        return c;
    }

    static void save(Context c, JSONObject config, JSONArray rings) {
        JSONArray merged = mergeSnoozes(c, rings);
        prefs(c).edit()
                .putString(KEY_CONFIG, config == null ? "{}" : config.toString())
                .putString(KEY_RINGS, merged.toString())
                .apply();
        ensureChannels(c);
        reschedule(c);
    }

    /**
     * A snooze copy exists only on the native side: the web plan knows nothing
     * about it. Keep such copies across JS syncs, otherwise any schedule
     * refresh would silently cancel the postponed wake-up.
     */
    private static JSONArray mergeSnoozes(Context c, JSONArray incoming) {
        JSONArray out = new JSONArray();
        Set<String> ids = new HashSet<>();
        if (incoming != null) {
            for (int i = 0; i < incoming.length(); i++) {
                JSONObject r = incoming.optJSONObject(i);
                if (r == null) continue;
                out.put(r);
                ids.add(r.optString("id", ""));
            }
        }
        long now = System.currentTimeMillis();
        JSONArray old = rings(c);
        for (int i = 0; i < old.length(); i++) {
            JSONObject r = old.optJSONObject(i);
            if (r == null) continue;
            String id = r.optString("id", "");
            if (id.contains("-sn") && r.optLong("at", 0) > now + 2000 && !ids.contains(id)) {
                out.put(r);
            }
        }
        return out;
    }

    static JSONObject config(Context c) {
        try {
            return new JSONObject(prefs(c).getString(KEY_CONFIG, "{}"));
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    static JSONArray rings(Context c) {
        try {
            return new JSONArray(prefs(c).getString(KEY_RINGS, "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    static void ensureChannels(Context c) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        android.app.NotificationManager nm = c.getSystemService(android.app.NotificationManager.class);
        if (nm == null) return;

        android.app.NotificationChannel alarm = new android.app.NotificationChannel(
                CHANNEL, "Будильник", android.app.NotificationManager.IMPORTANCE_HIGH);
        alarm.setDescription("Умный будильник и сигналы на отключение");
        alarm.enableVibration(true);
        alarm.setBypassDnd(true);
        alarm.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        alarm.setSound(null, null);
        nm.createNotificationChannel(alarm);

        android.app.NotificationChannel player = new android.app.NotificationChannel(
                CHANNEL_PLAYER, "Сигнал будильника", android.app.NotificationManager.IMPORTANCE_LOW);
        player.setSound(null, null);
        player.setShowBadge(false);
        nm.createNotificationChannel(player);

        android.app.NotificationChannel info = new android.app.NotificationChannel(
                CHANNEL_INFO, "Изменения расписания", android.app.NotificationManager.IMPORTANCE_DEFAULT);
        info.setDescription("Тихое уведомление, если время пробуждения перенеслось");
        info.setSound(null, null);
        info.setShowBadge(false);
        nm.createNotificationChannel(info);
    }

    static boolean exactAllowed(Context c) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            return am == null || am.canScheduleExactAlarms();
        }
        return true;
    }

    static void reschedule(Context c) {
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        cancelScheduled(c, am);
        JSONArray rings = rings(c);
        long now = System.currentTimeMillis();
        Set<String> codes = new HashSet<>();
        for (int i = 0; i < rings.length(); i++) {
            JSONObject ring = rings.optJSONObject(i);
            if (ring == null) continue;
            long at = wallTime(ring, ring.optLong("at", 0));
            if (at < now + 3000) continue;
            scheduleOne(c, am, ring, at);
            codes.add(String.valueOf(codeFor(ring.optString("id", String.valueOf(i)))));
        }
        prefs(c).edit().putString(KEY_SCHEDULED, android.text.TextUtils.join(",", codes)).apply();
    }

    /**
     * The plan carries the intended local wall-clock time (date + HH:mm), so a
     * timezone or DST change does not shift the alarm to a random hour. Fall
     * back to the stored epoch when those fields are missing.
     */
    private static long wallTime(JSONObject ring, long fallback) {
        if (ring == null) return fallback;
        String date = ring.optString("wallDate", ring.optString("date", ""));
        String wall = ring.optString("wall", "");
        if (date.isEmpty() || !wall.matches("\\d{2}:\\d{2}")) return fallback;
        try {
            java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("yyyy-MM-dd HH:mm", java.util.Locale.US);
            f.setLenient(false);
            java.util.Date d = f.parse(date + " " + wall);
            if (d != null) return d.getTime();
        } catch (Exception ignored) {}
        return fallback;
    }

    static void cancelScheduled(Context c, AlarmManager am) {
        String raw = prefs(c).getString(KEY_SCHEDULED, "");
        if (raw == null || raw.isEmpty()) return;
        for (String s : raw.split(",")) {
            try {
                int code = Integer.parseInt(s.trim());
                PendingIntent pi = ringIntent(c, code, null);
                if (pi != null) am.cancel(pi);
            } catch (Exception ignored) {}
        }
        prefs(c).edit().putString(KEY_SCHEDULED, "").apply();
    }

    private static int codeFor(String id) {
        int h = id == null ? 0 : id.hashCode();
        return h & 0x7fffffff;
    }

    private static PendingIntent ringIntent(Context c, int code, JSONObject ring) {
        Intent i = new Intent(c, AlarmReceiver.class);
        i.setAction(AlarmReceiver.ACTION_FIRE);
        if (ring != null) i.putExtra("ring", ring.toString());
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getBroadcast(c, code, i, flags);
    }

    private static PendingIntent showIntent(Context c) {
        Intent i = new Intent(c, MainActivity.class);
        i.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        return PendingIntent.getActivity(c, 9911, i, flags);
    }

    static void scheduleOne(Context c, AlarmManager am, JSONObject ring, long at) {
        if (ring == null) return;
        int code = codeFor(ring.optString("id", ""));
        PendingIntent pi = ringIntent(c, code, ring);
        if (pi == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
                AlarmManager.AlarmClockInfo info = new AlarmManager.AlarmClockInfo(at, showIntent(c));
                am.setAlarmClock(info, pi);
            } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
                am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
            }
        } catch (SecurityException se) {
            // Exact alarms were revoked: still fire approximately rather than
            // losing the wake-up completely.
            try {
                am.set(AlarmManager.RTC_WAKEUP, at, pi);
            } catch (Exception ignored) {}
        } catch (Exception ignored) {}
    }

    /**
     * Snooze: silence the whole chain and add one postponed copy. The copy is
     * written into the stored plan, so a reboot or an app sync keeps it.
     */
    static void snooze(Context c, JSONObject ring, int minutes) {
        if (ring == null) return;
        try {
            AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
            String baseId = ring.optString("baseId", ring.optString("id", ""));
            JSONArray rings = rings(c);
            JSONArray keep = new JSONArray();
            for (int i = 0; i < rings.length(); i++) {
                JSONObject r = rings.optJSONObject(i);
                if (r == null) continue;
                String bid = r.optString("baseId", r.optString("id", ""));
                if (bid.equals(baseId)) {
                    if (am != null) {
                        try {
                            PendingIntent pi = ringIntent(c, codeFor(r.optString("id", "")), null);
                            if (pi != null) am.cancel(pi);
                        } catch (Exception ignored) {}
                    }
                } else {
                    keep.put(r);
                }
            }
            long at = System.currentTimeMillis() + Math.max(1, minutes) * 60000L;
            JSONObject copy = new JSONObject(ring.toString());
            copy.put("at", at);
            copy.put("id", baseId + "-sn" + at);
            copy.put("baseId", baseId);
            copy.put("chainIndex", 0);
            java.util.Date d = new java.util.Date(at);
            copy.put("wall", String.format(java.util.Locale.US, "%02d:%02d", d.getHours(), d.getMinutes()));
            copy.put("wallDate", new java.text.SimpleDateFormat("yyyy-MM-dd", java.util.Locale.US).format(d));
            keep.put(copy);
            prefs(c).edit().putString(KEY_RINGS, keep.toString()).apply();
            reschedule(c);
        } catch (Exception ignored) {}
    }

    /** Stop a whole chain (baseId) so follow-up rings do not sound. */
    static void cancelChain(Context c, String baseId) {
        if (baseId == null || baseId.isEmpty()) return;
        AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
        if (am == null) return;
        JSONArray rings = rings(c);
        JSONArray keep = new JSONArray();
        for (int i = 0; i < rings.length(); i++) {
            JSONObject r = rings.optJSONObject(i);
            if (r == null) continue;
            String bid = r.optString("baseId", r.optString("id", ""));
            if (bid.equals(baseId) || r.optString("id", "").equals(baseId)) {
                try {
                    PendingIntent pi = ringIntent(c, codeFor(r.optString("id", "")), null);
                    if (pi != null) am.cancel(pi);
                } catch (Exception ignored) {}
            } else {
                keep.put(r);
            }
        }
        prefs(c).edit().putString(KEY_RINGS, keep.toString()).apply();
        cancelScheduled(c, am);
        reschedule(c);
    }

    static String saveSound(Context c, String name, String base64) throws Exception {
        byte[] data = Base64.decode(base64, Base64.DEFAULT);
        File dir = new File(storageContext(c).getFilesDir(), "alarm");
        if (!dir.exists()) dir.mkdirs();
        File f = new File(dir, "sound-" + System.currentTimeMillis() + ".audio");
        FileOutputStream out = new FileOutputStream(f);
        try {
            out.write(data);
        } finally {
            out.close();
        }
        return f.getAbsolutePath();
    }
}
