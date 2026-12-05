package com.kirkic1.messenger;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import java.util.Map;

/**
 * Receives data-only pushes and turns them into rich shade notifications.
 * Also forwards the message to the Capacitor push plugin so the web app can
 * refresh while it is alive.
 */
public class CornMessagingService extends FirebaseMessagingService {

    @Override
    public void onMessageReceived(RemoteMessage message) {
        try {
            com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin.sendRemoteMessage(message);
        } catch (Throwable ignored) {}

        try {
            Map<String, String> d = message.getData();
            String type = d.get("type");
            String chatId = d.get("chatId") == null ? "" : d.get("chatId");
            // The in-app banner already handled it while the app is on screen.
            // Explicit test pushes must still be visible so the user can check
            // the shade without closing CornGram.
            boolean force = "1".equals(d.get("force"));
            // Only skip while the page is actually mounted: during a cold start
            // the activity exists but the WebView cannot show its banner yet.
            if (MainActivity.appVisible && MainActivity.pageReady && !force) return;

            if ("call".equals(type)) {
                String name = d.get("name");
                if (name == null || name.isEmpty()) name = d.get("body");
                if (name == null || name.isEmpty()) name = d.get("title");
                boolean video = "1".equals(d.get("video"))
                        || (d.get("title") != null && d.get("title").toLowerCase().contains("видео"));
                CornNotifs.showCall(this, chatId, name, video);
            } else {
                String title = d.get("title");
                String body = d.get("body");
                if (title == null || title.isEmpty()) title = "Сообщение";
                CornNotifs.showMessage(this, chatId, title, body == null ? "" : body);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onNewToken(String token) {
        try {
            com.capacitorjs.plugins.pushnotifications.PushNotificationsPlugin.onNewToken(token);
        } catch (Throwable ignored) {}
    }
}
