package com.kirkic1.messenger;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/** JS bridge for native shade notifications and the media player. */
@CapacitorPlugin(name = "Notif")
public class NotifPlugin extends Plugin {

    @Override
    public void load() {
        CornNotifs.channels(getContext());
    }

    @PluginMethod
    public void ready(PluginCall call) {
        MainActivity.pageReady = true;
        MainActivity.flushPending();
        call.resolve();
    }

    @PluginMethod
    public void setVisible(PluginCall call) {
        Boolean v = call.getBoolean("visible", false);
        MainActivity.appVisible = v != null && v;
        call.resolve();
    }

    @PluginMethod
    public void notifyMessage(PluginCall call) {
        if (MainActivity.appVisible) { call.resolve(); return; }
        CornNotifs.showMessage(getContext(),
                call.getString("chatId", ""),
                call.getString("title", "Сообщение"),
                call.getString("body", ""));
        call.resolve();
    }

    @PluginMethod
    public void cancelMessage(PluginCall call) {
        CornNotifs.cancelMessage(getContext(), call.getString("chatId", ""));
        call.resolve();
    }

    @PluginMethod
    public void notifyCall(PluginCall call) {
        if (MainActivity.appVisible) { call.resolve(); return; }
        Boolean video = call.getBoolean("video", false);
        CornNotifs.showCall(getContext(),
                call.getString("chatId", ""),
                call.getString("name", "CornGram"),
                video != null && video);
        call.resolve();
    }

    @PluginMethod
    public void cancelCall(PluginCall call) {
        CornNotifs.cancelCall(getContext());
        call.resolve();
    }

    @PluginMethod
    public void schedule(PluginCall call) {
        Boolean on = call.getBoolean("enabled", false);
        boolean enabled = on != null && on;
        CornNotifs.setScheduleOn(getContext(), enabled);
        if (!enabled) {
            CornNotifs.cancelSchedule(getContext());
        } else {
            String text = call.getString("text", "");
            String big = call.getString("big", "");
            // No data from the web app yet: rebuild from the native widget
            // cache, which refreshes on its own and after a reboot.
            if (text == null || text.isEmpty()) {
                CornNotifs.showScheduleFromWidget(getContext());
            } else {
                CornNotifs.showSchedule(getContext(),
                        call.getString("title", "Расписание"),
                        text,
                        big);
            }
        }
        call.resolve();
    }

    @PluginMethod
    public void mediaUpdate(PluginCall call) {
        Double pos = call.getDouble("position", 0d);
        Double dur = call.getDouble("duration", 0d);
        Boolean playing = call.getBoolean("playing", false);
        MediaService.update(getContext(),
                call.getString("title", ""),
                call.getString("artist", ""),
                playing != null && playing,
                pos == null ? 0 : pos.longValue(),
                dur == null ? 0 : dur.longValue(),
                call.getString("art", ""));
        call.resolve();
    }

    @PluginMethod
    public void mediaStop(PluginCall call) {
        MediaService.stop(getContext());
        call.resolve();
    }

    @PluginMethod
    public void setMuted(PluginCall call) {
        StringBuilder sb = new StringBuilder();
        try {
            com.getcapacitor.JSArray ids = call.getArray("ids");
            if (ids != null) {
                for (int i = 0; i < ids.length(); i++) {
                    String s = ids.getString(i);
                    if (s != null && !s.isEmpty()) {
                        if (sb.length() > 0) sb.append(',');
                        sb.append(s);
                    }
                }
            }
        } catch (Exception ignored) {}
        Boolean all = call.getBoolean("all", false);
        CornNotifs.setMuted(getContext(), sb.toString(), all != null && all);
        call.resolve();
    }

    @PluginMethod
    public void test(PluginCall call) {
        CornNotifs.showMessage(getContext(), "test", "Проверка",
                "Так выглядит сообщение. Можно ответить или отметить прочитанным прямо здесь.");
        CornNotifs.showCall(getContext(), "test", "Проверка звонка", false);
        call.resolve();
    }
}
