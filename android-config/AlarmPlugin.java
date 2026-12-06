package com.kirkic1.messenger;

import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * JS bridge for the smart alarm: receives the computed ring plan, writes it to
 * disk, tells AlarmManager about the next rings, and handles stop/snooze/test.
 */
@CapacitorPlugin(name = "Alarm")
public class AlarmPlugin extends Plugin {

    @Override
    public void load() {
        AlarmStore.ensureChannels(getContext());
    }

    @PluginMethod
    public void sync(PluginCall call) {
        JSObject config = call.getObject("config");
        JSArray rings = call.getArray("rings");
        AlarmStore.save(getContext(),
                config == null ? new JSONObject() : safeJson(config),
                rings == null ? new JSONArray() : safeArray(rings));
        call.resolve();
    }

    @PluginMethod
    public void stop(PluginCall call) {
        String id = call.getString("id", "");
        AlarmStore.cancelChain(getContext(), id);
        AlarmPlayerService.stop(getContext());
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(AlarmStore.NOTIF_ID);
        call.resolve();
    }

    @PluginMethod
    public void snooze(PluginCall call) {
        JSObject ring = call.getObject("ring");
        int minutes = call.getInt("minutes", 5);
        if (ring != null) {
            try {
                AlarmStore.snooze(getContext(), safeJson(ring), minutes);
            } catch (Exception ignored) {}
        }
        AlarmPlayerService.stop(getContext());
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm != null) nm.cancel(AlarmStore.NOTIF_ID);
        call.resolve();
    }

    @PluginMethod
    public void test(PluginCall call) {
        JSObject ring = call.getObject("ring");
        if (ring == null) {
            call.reject("no ring");
            return;
        }
        String json = ring.toString();
        Intent i = new Intent(getContext(), AlarmReceiver.class);
        i.setAction(AlarmReceiver.ACTION_FIRE);
        i.putExtra("ring", json);
        getContext().sendBroadcast(i);
        call.resolve();
    }

    @PluginMethod
    public void saveSound(PluginCall call) {
        String name = call.getString("name", "sound");
        String data = call.getString("data", "");
        if (data == null || data.isEmpty()) {
            call.reject("empty sound");
            return;
        }
        try {
            String path = AlarmStore.saveSound(getContext(), name, data);
            JSObject out = new JSObject();
            out.put("path", path);
            call.resolve(out);
        } catch (Exception e) {
            call.reject("could not save sound");
        }
    }

    @PluginMethod
    public void pending(PluginCall call) {
        String json = MainActivity.takePendingAlarm();
        JSObject out = new JSObject();
        out.put("ring", json == null ? "" : json);
        call.resolve(out);
    }

    /** Quiet notice (no full-screen) used when the schedule moved the wake-up. */
    @PluginMethod
    public void notice(PluginCall call) {
        String title = call.getString("title", "Будильник перенесён");
        String text = call.getString("text", "");
        try {
            Intent open = new Intent(getContext(), MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(getContext(), 9930, open, flags);
            androidx.core.app.NotificationCompat.Builder b = new androidx.core.app.NotificationCompat.Builder(getContext(), AlarmStore.CHANNEL_INFO)
                    .setSmallIcon(R.drawable.ic_stat_corn)
                    .setContentTitle(title)
                    .setContentText(text)
                    .setStyle(new androidx.core.app.NotificationCompat.BigTextStyle().bigText(text))
                    .setPriority(androidx.core.app.NotificationCompat.PRIORITY_DEFAULT)
                    .setAutoCancel(true)
                    .setContentIntent(pi);
            NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.notify(74100, b.build());
        } catch (Exception ignored) {}
        call.resolve();
    }

    @PluginMethod
    public void status(PluginCall call) {
        JSObject out = new JSObject();
        out.put("exact", AlarmStore.exactAllowed(getContext()));
        NotificationManager nm = (NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        out.put("notifications", nm != null && nm.areNotificationsEnabled());
        if (Build.VERSION.SDK_INT >= 34 && nm != null) {
            try { out.put("fullScreen", nm.canUseFullScreenIntent()); } catch (Exception ignored) {}
        }
        call.resolve(out);
    }

    /**
     * Ask Android for the two things an alarm cannot live without: exact alarm
     * scheduling and freedom from battery optimisation. Show the exact-alarm
     * screen first, because without it a wake-up can silently drift; the
     * battery screen is only opened when exact alarms are already allowed.
     */
    @PluginMethod
    public void prepare(PluginCall call) {
        Context ctx = getContext();
        boolean askedExact = false;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                android.app.AlarmManager am = (android.app.AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
                if (am != null && !am.canScheduleExactAlarms()) {
                    Intent i = new Intent(Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
                    i.setData(Uri.parse("package:" + ctx.getPackageName()));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    ctx.startActivity(i);
                    askedExact = true;
                }
            }
        } catch (Exception ignored) {}
        if (!askedExact) {
            try {
                Intent i = new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                ctx.startActivity(i);
            } catch (Exception ignored) {}
        }
        call.resolve();
    }

    private static JSONObject safeJson(JSObject o) {
        try {
            return new JSONObject(o.toString());
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    private static JSONArray safeArray(JSArray a) {
        try {
            return new JSONArray(a.toString());
        } catch (Exception e) {
            return new JSONArray();
        }
    }
}
