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
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

public class ScheduleWidget extends AppWidgetProvider {

    private static final int[] ROWS = { R.id.widget_row_1, R.id.widget_row_2, R.id.widget_row_3, R.id.widget_row_4, R.id.widget_row_5, R.id.widget_row_6, R.id.widget_row_7 };
    private static final int[] NUMS = { R.id.widget_num_1, R.id.widget_num_2, R.id.widget_num_3, R.id.widget_num_4, R.id.widget_num_5, R.id.widget_num_6, R.id.widget_num_7 };
    private static final int[] TITLES = { R.id.widget_t_1, R.id.widget_t_2, R.id.widget_t_3, R.id.widget_t_4, R.id.widget_t_5, R.id.widget_t_6, R.id.widget_t_7 };
    private static final int[] SUBS = { R.id.widget_s_1, R.id.widget_s_2, R.id.widget_s_3, R.id.widget_s_4, R.id.widget_s_5, R.id.widget_s_6, R.id.widget_s_7 };
    private static final String TICK = "ms.WIDGET_TICK";

    static void updateAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, ScheduleWidget.class);
        int[] ids = m.getAppWidgetIds(cn);
        for (int id : ids) update(ctx, m, id);
    }

    private static String fmt(int min) {
        int m = Math.max(0, min);
        if (m < 60) return m + " мин";
        return (m / 60) + " ч " + (m % 60) + " мин";
    }

    static void update(Context ctx, AppWidgetManager m, int id) {
        SharedPreferences sp = ctx.getSharedPreferences("ms_widget", Context.MODE_PRIVATE);
        int rowCount = sp.getInt("rowCount", 0);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_schedule);
        v.setTextViewText(R.id.widget_group, sp.getString("group", "Расписание"));
        v.setTextViewText(R.id.widget_date, sp.getString("date", ""));

        String dateKey = sp.getString("dateKey", "");
        String todayKey = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
        boolean isToday = dateKey != null && dateKey.equals(todayKey);

        Calendar cal = Calendar.getInstance();
        int nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);

        int curIdx = -1;
        int nextIdx = -1;
        String status = "";
        v.setViewVisibility(R.id.widget_prog, View.GONE);
        if (rowCount > 0 && isToday) {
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
                status = "Сейчас: " + sp.getString("row" + curIdx + "_t", "пара") + " · " + pct + "% · осталось " + fmt(e - nowMin);
                v.setViewVisibility(R.id.widget_prog, View.VISIBLE);
                v.setProgressBar(R.id.widget_prog, 100, pct, false);
            } else if (nextIdx >= 0) {
                int s = sp.getInt("row" + nextIdx + "_start", -1);
                boolean had = false;
                for (int i = 0; i < rowCount; i++) {
                    int e = sp.getInt("row" + i + "_end", -1);
                    if (e >= 0 && nowMin >= e) had = true;
                }
                status = (had ? "Перемена" : "До первой пары") + " · " + fmt(s - nowMin) + " до пары";
            } else {
                status = "Пары на сегодня закончились";
            }
        } else if (rowCount > 0) {
            status = "Расписание на сегодня — откройте CornGram";
        }

        if (status.isEmpty()) {
            v.setViewVisibility(R.id.widget_status, View.GONE);
        } else {
            v.setViewVisibility(R.id.widget_status, View.VISIBLE);
            v.setTextViewText(R.id.widget_status, status);
        }

        for (int i = 0; i < ROWS.length; i++) {
            if (i < rowCount) {
                v.setViewVisibility(ROWS[i], View.VISIBLE);
                v.setTextViewText(NUMS[i], sp.getString("row" + i + "_n", ""));
                v.setTextViewText(TITLES[i], sp.getString("row" + i + "_t", ""));
                String sub = sp.getString("row" + i + "_s", "");
                if (i == curIdx) sub = sub + "  • сейчас";
                else if (i == nextIdx) sub = sub + "  • далее";
                v.setTextViewText(SUBS[i], sub);
                v.setTextColor(TITLES[i], i == curIdx ? Color.parseColor("#7ee2a8") : Color.parseColor("#e8ecf4"));
            } else {
                v.setViewVisibility(ROWS[i], View.GONE);
            }
        }
        v.setViewVisibility(R.id.widget_empty, rowCount > 0 ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.widget_empty, sp.getString("empty", "Откройте CornGram — виджет подтянет расписание на сегодня."));
        String ch = sp.getString("changes", "");
        if (ch != null && !ch.isEmpty()) {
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
        m.updateAppWidget(id, v);
    }

    // Refresh the "now" status even when the app is closed.
    static void scheduleNext(Context ctx) {
        try {
            AlarmManager am = (AlarmManager) ctx.getSystemService(Context.ALARM_SERVICE);
            Intent i = new Intent(ctx, ScheduleWidget.class);
            i.setAction(TICK);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) flags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getBroadcast(ctx, 1, i, flags);
            am.set(AlarmManager.RTC, System.currentTimeMillis() + 5 * 60 * 1000, pi);
        } catch (Exception ignored) {}
    }

    @Override
    public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (intent != null && TICK.equals(intent.getAction())) {
            updateAll(ctx);
            scheduleNext(ctx);
        }
    }

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) update(ctx, m, id);
        scheduleNext(ctx);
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
