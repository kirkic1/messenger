package com.kirkic1.messenger;

import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.text.SimpleDateFormat;
import java.util.Calendar;
import java.util.Date;
import java.util.Locale;

// Backs the scrollable lesson list. Every pair of the day is in here, so the
// widget can stay small and still reach the whole schedule.
public class ScheduleWidgetService extends RemoteViewsService {

    @Override
    public RemoteViewsFactory onGetViewFactory(Intent intent) {
        int id = AppWidgetManager.INVALID_APPWIDGET_ID;
        if (intent != null) id = intent.getIntExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        return new Factory(getApplicationContext(), id);
    }

    static class Factory implements RemoteViewsService.RemoteViewsFactory {
        private final Context ctx;
        private final int widgetId;

        Factory(Context ctx, int widgetId) {
            this.ctx = ctx;
            this.widgetId = widgetId;
        }

        private SharedPreferences prefs() {
            return ctx.getSharedPreferences(ScheduleWidget.PREFS, Context.MODE_PRIVATE);
        }

        @Override public void onCreate() {}
        @Override public void onDataSetChanged() {}
        @Override public void onDestroy() {}

        @Override
        public int getCount() {
            return Math.max(0, prefs().getInt("rowCount", 0));
        }

        @Override
        public RemoteViews getViewAt(int position) {
            SharedPreferences sp = prefs();
            int count = Math.max(0, sp.getInt("rowCount", 0));
            if (position < 0 || position >= count) return null;

            RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_item);
            String num = sp.getString("row" + position + "_n", "");
            String title = sp.getString("row" + position + "_t", "");
            String sub = sp.getString("row" + position + "_s", "");

            int curIdx = -1;
            int nextIdx = -1;
            String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date());
            if (today.equals(sp.getString("dateKey", ""))) {
                Calendar cal = Calendar.getInstance();
                int nowMin = cal.get(Calendar.HOUR_OF_DAY) * 60 + cal.get(Calendar.MINUTE);
                for (int i = 0; i < count; i++) {
                    int s = sp.getInt("row" + i + "_start", -1);
                    int e = sp.getInt("row" + i + "_end", -1);
                    if (s < 0) continue;
                    if (e < 0) e = s + 90;
                    if (nowMin >= s && nowMin < e) curIdx = i;
                    else if (nowMin < s && nextIdx < 0) nextIdx = i;
                }
            }

            if (position == curIdx) {
                sub = sub + "  • сейчас";
                v.setTextColor(R.id.widget_item_title, Color.parseColor("#7ee2a8"));
            } else if (position == nextIdx) {
                sub = sub + "  • далее";
                v.setTextColor(R.id.widget_item_title, Color.parseColor("#9ecbff"));
            } else {
                v.setTextColor(R.id.widget_item_title, Color.parseColor("#e8ecf4"));
            }

            v.setTextViewText(R.id.widget_item_num, num);
            v.setTextViewText(R.id.widget_item_title, title);
            v.setTextViewText(R.id.widget_item_sub, sub);

            Intent fill = new Intent();
            fill.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, widgetId);
            v.setOnClickFillInIntent(R.id.widget_item_root, fill);
            return v;
        }

        @Override public RemoteViews getLoadingView() { return null; }
        @Override public int getViewTypeCount() { return 1; }
        @Override public long getItemId(int position) { return position; }
        @Override public boolean hasStableIds() { return false; }
    }
}
