package com.kirkic1.messenger;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;

import androidx.core.app.RemoteInput;

import org.json.JSONObject;

/** Handles actions from the shade notifications. */
public class NotifActionReceiver extends BroadcastReceiver {

    @Override
    public void onReceive(Context ctx, Intent intent) {
        if (intent == null) return;
        String a = intent.getAction();
        String chatId = intent.getStringExtra("chatId");
        if (chatId == null) chatId = "";

        if (CornNotifs.A_REPLY.equals(a)) {
            CharSequence cs = null;
            Bundle res = RemoteInput.getResultsFromIntent(intent);
            if (res != null) cs = res.getCharSequence(CornNotifs.REPLY_KEY);
            String text = cs == null ? "" : cs.toString().trim();
            CornNotifs.cancelMessage(ctx, chatId);
            if (!text.isEmpty()) dispatch(ctx, "send", chatId, text);
        } else if (CornNotifs.A_READ.equals(a)) {
            CornNotifs.cancelMessage(ctx, chatId);
            dispatch(ctx, "mark_read", chatId, null);
        } else if (CornNotifs.A_ANSWER.equals(a)) {
            CornNotifs.cancelCall(ctx);
            dispatch(ctx, "accept_call", chatId, null);
        } else if (CornNotifs.A_DECLINE.equals(a)) {
            CornNotifs.cancelCall(ctx);
            dispatch(ctx, "decline_call", chatId, null);
        }
    }

    /**
     * Prefer the live WebView (reply/read happen without opening the app, like
     * Telegram). If the process is gone, launch the activity with the action.
     */
    static void dispatch(Context ctx, String action, String chatId, String text) {
        JSONObject o = new JSONObject();
        try {
            o.put("action", action);
            if (chatId != null && !chatId.isEmpty()) o.put("chatId", chatId);
            if (text != null) o.put("text", text);
        } catch (Exception e) {
            return;
        }
        if (MainActivity.dispatchToPage(o.toString())) return;
        Intent i = new Intent(ctx, MainActivity.class);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        i.putExtra("msAction", action);
        if (chatId != null) i.putExtra("msChat", chatId);
        if (text != null) i.putExtra("msText", text);
        try { ctx.startActivity(i); } catch (Exception ignored) {}
    }
}
