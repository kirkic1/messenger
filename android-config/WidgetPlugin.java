package com.kirkic1.messenger;

import android.content.Context;
import android.content.SharedPreferences;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

// Receives the "today" schedule text from the web app and pushes it into the
// home-screen widget (which cannot read the WebView data by itself).
@CapacitorPlugin(name = "Widget")
public class WidgetPlugin extends Plugin {

    @PluginMethod
    public void setSchedule(PluginCall call) {
        String title = call.getString("title", "Расписание");
        String text = call.getString("text", "");
        Context ctx = getContext();
        SharedPreferences sp = ctx.getSharedPreferences("ms_widget", Context.MODE_PRIVATE);
        sp.edit()
          .putString("title", title)
          .putString("text", text)
          .putLong("at", System.currentTimeMillis())
          .apply();
        try { ScheduleWidget.updateAll(ctx); } catch (Exception ignored) {}
        JSObject ret = new JSObject();
        ret.put("ok", true);
        call.resolve(ret);
    }
}
