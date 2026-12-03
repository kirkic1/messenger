package com.kirkic1.messenger;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.view.View;
import android.widget.RemoteViews;

public class ScheduleWidget extends AppWidgetProvider {

    private static final int[] ROWS = { R.id.widget_row_1, R.id.widget_row_2, R.id.widget_row_3, R.id.widget_row_4, R.id.widget_row_5, R.id.widget_row_6, R.id.widget_row_7 };
    private static final int[] NUMS = { R.id.widget_num_1, R.id.widget_num_2, R.id.widget_num_3, R.id.widget_num_4, R.id.widget_num_5, R.id.widget_num_6, R.id.widget_num_7 };
    private static final int[] TITLES = { R.id.widget_t_1, R.id.widget_t_2, R.id.widget_t_3, R.id.widget_t_4, R.id.widget_t_5, R.id.widget_t_6, R.id.widget_t_7 };
    private static final int[] SUBS = { R.id.widget_s_1, R.id.widget_s_2, R.id.widget_s_3, R.id.widget_s_4, R.id.widget_s_5, R.id.widget_s_6, R.id.widget_s_7 };

    static void updateAll(Context ctx) {
        AppWidgetManager m = AppWidgetManager.getInstance(ctx);
        ComponentName cn = new ComponentName(ctx, ScheduleWidget.class);
        int[] ids = m.getAppWidgetIds(cn);
        for (int id : ids) update(ctx, m, id);
    }

    static void update(Context ctx, AppWidgetManager m, int id) {
        SharedPreferences sp = ctx.getSharedPreferences("ms_widget", Context.MODE_PRIVATE);
        int rowCount = sp.getInt("rowCount", 0);
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_schedule);
        v.setTextViewText(R.id.widget_group, sp.getString("group", "Расписание"));
        v.setTextViewText(R.id.widget_date, sp.getString("date", ""));
        for (int i = 0; i < ROWS.length; i++) {
            if (i < rowCount) {
                v.setViewVisibility(ROWS[i], View.VISIBLE);
                v.setTextViewText(NUMS[i], sp.getString("row" + i + "_n", ""));
                v.setTextViewText(TITLES[i], sp.getString("row" + i + "_t", ""));
                v.setTextViewText(SUBS[i], sp.getString("row" + i + "_s", ""));
            } else {
                v.setViewVisibility(ROWS[i], View.GONE);
            }
        }
        v.setViewVisibility(R.id.widget_empty, rowCount > 0 ? View.GONE : View.VISIBLE);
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

    @Override
    public void onUpdate(Context ctx, AppWidgetManager m, int[] ids) {
        for (int id : ids) update(ctx, m, id);
    }
}
