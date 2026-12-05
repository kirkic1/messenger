package com.kirkic1.messenger;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Receives today's schedule from the web app and stores it for the widget,
// which cannot read the WebView data by itself. The widget also refreshes
// from the public schedule API on its own, so this is mostly a fast path
// while the app is open.
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void setSchedule(PluginCall call) {
        Context ctx = getContext();
        SharedPreferences.Editor e = ctx.getSharedPreferences(ScheduleWidget.PREFS, Context.MODE_PRIVATE).edit();
        e.putString("group", call.getString("group", "Расписание"));
        e.putString("groupId", call.getString("groupId", ""));
        e.putString("date", call.getString("date", ""));
        e.putString("dateKey", call.getString("dateKey", ""));
        e.putString("changes", call.getString("changes", ""));
        e.putString("empty", call.getString("empty", ""));
        int n = 0;
        try {
            JSArray rows = call.getArray("rows");
            if (rows != null) {
                for (int i = 0; i < rows.length() && i < 40; i++) {
                    JSObject r = JSObject.fromJSONObject(rows.getJSONObject(i));
                    e.putString("row" + i + "_n", r.getString("n", ""));
                    e.putString("row" + i + "_t", r.getString("t", ""));
                    e.putString("row" + i + "_s", r.getString("s", ""));
                    e.putInt("row" + i + "_start", r.optInt("start", -1));
                    e.putInt("row" + i + "_end", r.optInt("end", -1));
                    n++;
                }
            }
        } catch (Exception ignored) {}
        e.putInt("rowCount", n);
        e.apply();
        try { ScheduleWidget.updateAll(ctx); } catch (Exception ignored) {}
        try { CornNotifs.showScheduleFromWidget(ctx); } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
