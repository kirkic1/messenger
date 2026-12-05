package com.kirkic1.messenger;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public class ScheduleWidget extends AppWidgetProvider {

    static final String TICK = "ms.WIDGET_TICK";
    static final String REFRESH = "ms.WIDGET_REFRESH";
    static final String PREFS = "ms_widget";

    // The schedule changes rarely, so a 5 minute network refresh is plenty.
    // When the day rolls over we retry a bit faster until today's data arrives.
    private static final long REFRESH_MS = 5 * 60 * 1000L;
    private static final long RETRY_MS = 2 * 60 * 1000L;
    private static final Object LOCK = new Object();
    private static boolean fetching = false;

    static void updateAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, ScheduleWidget.class);
        int[] ids = m.getAppWidgetIds(cn);
        for (int id : ids) update(ctx, m, id);
        // Data (rows) changed: rebuild the list adapter. Doing this only here
        // keeps the user's scroll position while the clock ticks every minute.
        try { if (ids.length > 0) m.notifyAppWidgetViewDataChanged(ids, R.id.widget_list); } catch (Exception ignored) {}
    }

    static void updateStatusAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, ScheduleWidget.class);
        int[] ids = m.getAppWidgetIds(cn);
        for (int id : ids) {
            try { m.partiallyUpdateAppWidget(id, statusViews(ctx)); }
            catch (Exception e) { update(ctx, m, id); }
        }
    }

    private static String dayKey(Date d) {
        return new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(d);
    }

    private static String dayLabel(Date d) {
        return new SimpleDateFormat("d MMMM, EEE", new Locale("ru", "RU")).format(d);
    }

    private static String dayKeyOf(String raw) {
        if (raw == null) return "";
        String s = raw.trim();
        if (s.matches("\\d{4}-\\d{2}-\\d{2}.*")) return s.substring(0, 10);
        String[] patterns = { "dd.MM.yyyy", "yyyy/MM/dd", "d MMMM yyyy" };
        for (String p : patterns) {
            try {
                Date d = new SimpleDateFormat(p, new Locale("ru", "RU")).parse(s);
                if (d != null) return dayKey(d);
            } catch (Exception ignored) {}
        }
        return "";
    }

    private static int toMin(String t) {
        if (t == null || t.length() < 5) return -1;
        try {
            return Integer.parseInt(t.substring(0, 2)) * 60 + Integer.parseInt(t.substring(3, 5));
        } catch (Exception e) {
            return -1;
        }
    }

    private static String fmt(int min) {
        int m = Math.max(0, min);
        if (m < 60) return m + " мин";
        return (m / 60) + " ч " + (m % 60) + " мин";
    }

    // Status + progress only. Used every minute so the clock stays fresh
    // without re-inflating the whole widget (and resetting the list scroll).
    private static RemoteViews statusViews(Context ctx) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_schedule);
        fillStatus(ctx, sp, v);
        return v;
    }

    private static void fillStatus(Context ctx, SharedPreferences sp, RemoteViews v) {
        int rowCount = Math.max(0, sp.getInt("rowCount", 0));
        boolean isToday = dayKey(new Date()).equals(sp.getString("dateKey", ""));

        v.setViewVisibility(R.id.widget_prog, View.GONE);
        String status = "";
        if (isToday && rowCount > 0) {
            Calendar cal = Calendar.getInstance();
            int nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
            int curIdx = -1;
            int nextIdx = -1;
            for (int i = 0; i < rowCount; i++) {
                int s = sp.getInt("row" + i + "_start", -1);
                int e = sp.getInt("row" + i + "_end", -1);
                if (s < 0) continue;
                if (e < 0) e = s + 90;
                if (nowMin >= s && nowMin < e) curIdx = i;
                else if (nowMin < s && nextIdx < 0) nextIdx = i;
            }
            if (curIdx >= 0) {
                int s = sp.getInt("row" + curIdx + "_start", -1);
                int e = sp.getInt("row" + curIdx + "_end", -1);
                if (e < 0) e = s + 90;
                int total = Math.max(1, e - s);
                int pct = Math.max(0, Math.min(100, (int) Math.round(100.0 * (nowMin - s) / total)));
                status = "Сейчас · " + pct + "% · осталось " + fmt(e - nowMin);
                v.setViewVisibility(R.id.widget_prog, View.VISIBLE);
                v.setProgressBar(R.id.widget_prog, 100, pct, false);
            } else if (nextIdx >= 0) {
                int s = sp.getInt("row" + nextIdx + "_start", -1);
                boolean had = false;
                for (int i = 0; i < rowCount; i++) {
                    int e = sp.getInt("row" + i + "_end", -1);
                    if (e >= 0 && nowMin >= e) had = true;
                }
                status = (had ? "Перемена · до пары " : "До первой пары · ") + fmt(s - nowMin);
            } else {
                status = "Пары на сегодня закончились";
            }
        }

        if (status.isEmpty()) {
            v.setViewVisibility(R.id.widget_status, View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_status, View.VISIBLE);
            v.setTextViewText(R.id.widget_status, status);
        }
    }

    static void update(Context ctx, AppWidgetManager m, int id) {
        SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        int rowCount = Math.max(0, sp.getInt("rowCount", 0));
        boolean isToday = dayKey(new Date()).equals(sp.getString("dateKey", ""));
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_schedule);
        v.setTextViewText(R.id.widget_group, sp.getString("group", "Расписание"));
        v.setTextViewText(R.id.widget_date, isToday ? sp.getString("date", "") : dayLabel(new Date()));

        fillStatus(ctx, sp, v);

        boolean showRows = isToday && rowCount > 0;
        if (showRows) {
            Intent svc = new Intent(ctx, ScheduleWidgetService.class);
            svc.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
            v.setRemoteAdapter(R.id.widget_list, svc);
            v.setViewVisibility(R.id.widget_list, View.VISIBLE);
            v.setViewVisibility(R.id.widget_empty, View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_list, View.GONE);
            v.setViewVisibility(R.id.widget_empty, View.VISIBLE);
            if (!isToday) {
                v.setTextViewText(R.id.widget_empty, "Обновляю расписание на сегодня…");
            } else {
                v.setTextViewText(R.id.widget_empty, sp.getString("empty", "На сегодня пар нет"));
            }
        }

        String ch = sp.getString("changes", "");
        if (isToday && ch != null && !ch.isEmpty()) {
            v.setViewVisibility(R.id.widget_changes, View.VISIBLE);
            v.setTextViewText(R.id.widget_changes, ch);
        } else {
            v.setViewVisibility(R.id.widget_changes, View.GONE);
        }

        Intent open = new Intent(ctx, MainActivity.class);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getActivity(ctx, 0, open, flags);
        v.setOnClickPendingIntent(R.id.widget_root, pi);
        v.setPendingIntentTemplate(R.id.widget_list, pi);
        m.updateAppWidget(id, v);
    }

    // Back-to-back one-minute alarms keep the "now" line and progress bar
    // accurate while the app is closed. setAndAllowWhileIdle survives Doze
    // (the system stretches it there, but never drops it completely).
    static void scheduleNext(Context ctx) {
        try {
            AppWidgetManager m = AppWidgetManager.getInstance(ctx);
            int[] ids = m.getAppWidgetIds(new ComponentName(ctx, ScheduleWidget.class));
            if (ids.length == 0) return;
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent i = new Intent(ctx, ScheduleWidget.class);
            i.setAction(TICK);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, i, flags);
            long at = System.currentTimeMillis() + 60 * 1000L;
            if (Build.VERSION.SDK_INT >= 23) am.setAndAllowWhileIdle(AlarmManager.RTC, at, pi);
            else am.set(AlarmManager.RTC, at, pi);
        } catch (Exception ignored) {}
    }

    private static boolean shouldRefresh(SharedPreferences sp, boolean force, boolean staleDay) {
        if (force) return true;
        long lastTry = sp.getLong("lastTry", 0);
        long wait = staleDay ? RETRY_MS : REFRESH_MS;
        return System.currentTimeMillis() - lastTry >= wait;
    }

    static void maybeRefresh(final Context ctx, boolean force) {
        final Context app = ctx.getApplicationContext();
        final SharedPreferences sp = app.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        final String gid = sp.getString("groupId", "");
        final String gname = sp.getString("group", "");
        final boolean validGid = gid != null && gid.matches("\\d{1,12}");
        // Even an old install without a saved group id can recover: the widget
        // resolves the group by its name from the public campuses list.
        if (!validGid && (gname == null || gname.trim().isEmpty())) return;
        final boolean staleDay = !dayKey(new Date()).equals(sp.getString("dateKey", ""));
        if (!shouldRefresh(sp, force, staleDay)) return;
        synchronized (LOCK) {
            if (fetching) return;
            fetching = true;
        }
        sp.edit().putLong("lastTry", System.currentTimeMillis()).apply();
        new Thread(new Runnable() {
            @Override public void run() {
                boolean changed = false;
                try {
                    String id = gid;
                    if (!validGid) {
                        id = resolveGroupId(gname);
                        if (id != null && !id.isEmpty()) sp.edit().putString("groupId", id).apply();
                    }
                    if (id != null && !id.isEmpty()) changed = fetch(app, sp, id);
                } catch (Throwable ignored) {
                } finally {
                    synchronized (LOCK) { fetching = false; }
                }
                if (changed) updateAll(app);
                // Keep the optional shade card in sync with the widget cache.
                try { CornNotifs.showScheduleFromWidget(app); } catch (Exception ignored) {}
            }
        }, "ms-widget-refresh").start();
    }

    private static String normGroup(String s) {
        return s == null ? "" : s.toUpperCase(new Locale("ru", "RU")).replaceAll("[^A-ZА-Я0-9]", "");
    }

    private static String resolveGroupId(String name) throws Exception {
        String norm = normGroup(name);
        if (norm.isEmpty()) return "";
        HttpURLConnection c = null;
        try {
            URL u = new URL("https://api.thisishyum.ru/schedule_api/tyumen/colleges/1/campuses");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(9000);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("User-Agent", "CornGram-Widget");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) return "";
            JSONArray arr = new JSONArray(readBody(c));
            String prefix = "";
            for (int i = 0; i < arr.length(); i++) {
                JSONObject campus = arr.optJSONObject(i);
                if (campus == null) continue;
                JSONArray groups = campus.optJSONArray("groups");
                if (groups == null) continue;
                for (int j = 0; j < groups.length(); j++) {
                    JSONObject g = groups.optJSONObject(j);
                    if (g == null) continue;
                    String gn = normGroup(g.optString("name", ""));
                    int id = g.optInt("studentGroupId", 0);
                    if (id <= 0 || gn.isEmpty()) continue;
                    if (gn.equals(norm)) return String.valueOf(id);
                    if (prefix.isEmpty() && gn.startsWith(norm)) prefix = String.valueOf(id);
                }
            }
            return prefix;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String readBody(HttpURLConnection c) throws Exception {
        StringBuilder sb = new StringBuilder();
        BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
        try {
            String line;
            while ((line = r.readLine()) != null) sb.append(line);
        } finally {
            r.close();
        }
        return sb.toString();
    }

    // Pulls the same public schedule the app uses, so the widget works for
    // weeks without opening CornGram. Returns true when today's rows changed.
    private static boolean fetch(Context ctx, SharedPreferences sp, String gid) throws Exception {
        HttpURLConnection c = null;
        try {
            URL u = new URL("https://api.thisishyum.ru/schedule_api/tyumen/groups/" + gid + "/schedules?week=current");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(6000);
            c.setReadTimeout(9000);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("User-Agent", "CornGram-Widget");
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) return false;

            String today = dayKey(new Date());
            JSONObject day = null;
            JSONArray arr = new JSONArray(readBody(c));
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                if (today.equals(dayKeyOf(o.optString("date", "")))) { day = o; break; }
            }
            return applyDay(sp, day, today);
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static boolean applyDay(SharedPreferences sp, JSONObject day, String today) {
        StringBuilder sig = new StringBuilder(today);
        java.util.ArrayList<String[]> rows = new java.util.ArrayList<String[]>();
        if (day != null) {
            JSONArray ls = day.optJSONArray("lessons");
            if (ls != null) {
                for (int i = 0; i < ls.length() && rows.size() < 40; i++) {
                    JSONObject l = ls.optJSONObject(i);
                    if (l == null) continue;
                    String st = l.optString("startTime", "");
                    String en = l.optString("endTime", "");
                    String time = st.length() >= 5 ? st.substring(0, 5) : st;
                    if (en.length() >= 5) time = (time.isEmpty() ? "" : time + "–") + en.substring(0, 5);
                    String teacher = l.optString("teacher", "");
                    String cab = l.optString("cabinet", "");
                    StringBuilder sub = new StringBuilder();
                    if (!time.isEmpty()) sub.append(time);
                    if (!teacher.isEmpty()) { if (sub.length() > 0) sub.append(" · "); sub.append(teacher); }
                    if (!cab.isEmpty()) { if (sub.length() > 0) sub.append(" · "); sub.append("каб. ").append(cab); }
                    String title = l.optString("title", "—");
                    int order = l.optInt("order", rows.size() + 1);
                    sig.append('|').append(order).append('~').append(title).append('~').append(sub);
                    rows.add(new String[] {
                        String.valueOf(order), title, sub.toString(),
                        String.valueOf(toMin(st)), String.valueOf(toMin(en))
                    });
                }
            }
        }
        // Same schedule as before: keep the widget (and the list scroll) as is.
        // Compare the visible rows, not only the signature, because the app
        // may have pushed the same data in a slightly different shape.
        if (today.equals(sp.getString("dateKey", "")) && sameRows(sp, rows)) {
            sp.edit().putString("sig", sig.toString()).putLong("lastFetch", System.currentTimeMillis()).apply();
            return false;
        }
        SharedPreferences.Editor e = sp.edit();
        // A new day starts with no change list; the app will push the fresh
        // one the next time it is opened.
        if (!today.equals(sp.getString("dateKey", ""))) e.putString("changes", "");
        for (int i = 0; i < rows.size(); i++) {
            String[] r = rows.get(i);
            e.putString("row" + i + "_n", r[0]);
            e.putString("row" + i + "_t", r[1]);
            e.putString("row" + i + "_s", r[2]);
            e.putInt("row" + i + "_start", Integer.parseInt(r[3]));
            e.putInt("row" + i + "_end", Integer.parseInt(r[4]));
        }
        e.putInt("rowCount", rows.size());
        e.putString("dateKey", today);
        e.putString("date", dayLabel(new Date()));
        e.putString("empty", rows.isEmpty() ? "На сегодня пар нет" : "");
        e.putString("sig", sig.toString());
        e.putLong("lastFetch", System.currentTimeMillis());
        e.apply();
        return true;
    }

    private static boolean sameRows(SharedPreferences sp, java.util.ArrayList<String[]> rows) {
        int n = sp.getInt("rowCount", -1);
        if (n != rows.size()) return false;
        for (int i = 0; i < n; i++) {
            String[] r = rows.get(i);
            if (!r[0].equals(sp.getString("row" + i + "_n", "\u0000"))) return false;
            if (!r[1].equals(sp.getString("row" + i + "_t", "\u0000"))) return false;
            if (!r[2].equals(sp.getString("row" + i + "_s", "\u0000"))) return false;
            if (Integer.parseInt(r[3]) != sp.getInt("row" + i + "_start", -2)) return false;
            if (Integer.parseInt(r[4]) != sp.getInt("row" + i + "_end", -2)) return false;
        }
        return true;
    }

    private static int markerCode(SharedPreferences sp) {
        int count = Math.max(0, sp.getInt("rowCount", 0));
        if (!dayKey(new Date()).equals(sp.getString("dateKey", ""))) return -1;
        Calendar cal = Calendar.getInstance();
        int nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
        int cur = -1;
        int next = -1;
        for (int i = 0; i < count; i++) {
            int s = sp.getInt("row" + i + "_start", -1);
            int e = sp.getInt("row" + i + "_end", -1);
            if (s < 0) continue;
            if (e < 0) e = s + 90;
            if (nowMin >= s && nowMin < e) cur = i;
            else if (nowMin < s && next < 0) next = i;
        }
        return (cur + 1) * 100 + (next + 1);
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        String a = intent != null ? intent.getAction() : null;
        if (TICK.equals(a)) {
            SharedPreferences sp = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            boolean staleDay = !dayKey(new Date()).equals(sp.getString("dateKey", ""));
            int marker = markerCode(sp);
            // The list paints "сейчас"/"далее" on its rows; rebind it only when
            // that marker actually moves (a pair starts or ends), so scrolling
            // stays put the rest of the time.
            if (staleDay || marker != sp.getInt("marker", -1)) {
                sp.edit().putInt("marker", marker).apply();
                updateAll(ctx);
            } else {
                updateStatusAll(ctx);
            }
            maybeRefresh(ctx, false);
            scheduleNext(ctx);
        } else if (REFRESH.equals(a)) {
            updateAll(ctx);
            maybeRefresh(ctx, true);
            scheduleNext(ctx);
        } else if (Intent.ACTION_BOOT_COMPLETED.equals(a)
                || Intent.ACTION_TIME_CHANGED.equals(a)
                || Intent.ACTION_TIMEZONE_CHANGED.equals(a)
                || Intent.ACTION_DATE_CHANGED.equals(a)
                || Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) {
            updateAll(ctx);
            maybeRefresh(ctx, true);
            scheduleNext(ctx);
        }
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) update(ctx, m, id);
        maybeRefresh(ctx, false);
        scheduleNext(ctx);
    }

    @Override
    public void onEnabled(Context ctx) {
        scheduleNext(ctx);
        maybeRefresh(ctx, false);
    }

    @Override
    public void onDisabled(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent i = new Intent(ctx, ScheduleWidget.class);
            i.setAction(TICK);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, i, flags);
            am.cancel(pi);
        } catch (Exception ignored) {}
    }
}
