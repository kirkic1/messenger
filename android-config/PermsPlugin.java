package com.kirkic1.messenger;

import android.Manifest;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

@CapacitorPlugin(
    name = "Perms",
    permissions = {
        @Permission(strings = { Manifest.permission.RECORD_AUDIO }, alias = "microphone"),
        @Permission(strings = { Manifest.permission.CAMERA }, alias = "camera"),
        @Permission(strings = { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, alias = "location"),
        @Permission(strings = { "android.permission.POST_NOTIFICATIONS" }, alias = "notifications")
    }
)
public class PermsPlugin extends Plugin {

    @PluginMethod
    public void request(PluginCall call) {
        if (getPermissionState("microphone") != PermissionState.GRANTED
            || getPermissionState("camera") != PermissionState.GRANTED) {
            requestPermissionForAliases(new String[] { "microphone", "camera" }, call, "permsCallback");
        } else {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
        }
    }

    @PermissionCallback
    private void permsCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("microphone", getPermissionState("microphone") == PermissionState.GRANTED);
        ret.put("camera", getPermissionState("camera") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    // Location permission for the weather widget.
    @PluginMethod
    public void requestLocation(PluginCall call) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
        } else {
            requestPermissionForAlias("location", call, "locCallback");
        }
    }

    @PermissionCallback
    private void locCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", getPermissionState("location") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    // Native notification state. The WebView reports Notification.permission as
    // "default" on Android even when the app is allowed, so read the real value.
    @PluginMethod
    public void notifications(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", notificationsAllowed());
        ret.put("canRequest", Build.VERSION.SDK_INT >= 33);
        call.resolve(ret);
    }

    // Android 13+ runtime permission; older versions only have the system toggle.
    @PluginMethod
    public void requestNotifications(PluginCall call) {
        if (notificationsAllowed()) {
            JSObject ret = new JSObject();
            ret.put("granted", true);
            call.resolve(ret);
            return;
        }
        if (Build.VERSION.SDK_INT >= 33 && getPermissionState("notifications") != PermissionState.DENIED) {
            requestPermissionForAlias("notifications", call, "notifCallback");
            return;
        }
        JSObject ret = new JSObject();
        ret.put("granted", false);
        call.resolve(ret);
    }

    @PermissionCallback
    private void notifCallback(PluginCall call) {
        JSObject ret = new JSObject();
        ret.put("granted", notificationsAllowed());
        call.resolve(ret);
    }

    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        try {
            Intent i = new Intent(android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("settings: " + e.getMessage());
        }
    }

    private boolean notificationsAllowed() {
        Context ctx = getContext();
        if (Build.VERSION.SDK_INT >= 33) {
            return ctx.checkSelfPermission("android.permission.POST_NOTIFICATIONS")
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
        }
        return androidx.core.app.NotificationManagerCompat.from(ctx).areNotificationsEnabled();
    }

    // Opens a link in the system browser. window.open is unreliable in the
    // Capacitor WebView, which made buttons like "check connection" look dead.
    @PluginMethod
    public void openUrl(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("no url"); return; }
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(i);
            call.resolve();
        } catch (Exception e) {
            call.reject("open: " + e.getMessage());
        }
    }

    // Downloads an APK and opens the system installer. Used for in-app updates.
    @PluginMethod
    public void install(PluginCall call) {
        final String url = call.getString("url");
        if (url == null || url.isEmpty()) { call.reject("no url"); return; }
        try {
            java.net.URL u = new java.net.URL(url);
            if (!"https".equalsIgnoreCase(u.getProtocol())) { call.reject("insecure url"); return; }
            String host = u.getHost() == null ? "" : u.getHost().toLowerCase();
            if (!(host.endsWith("pages.dev") || host.endsWith("workers.dev") || host.endsWith("github.com") || host.endsWith("githubusercontent.com"))) {
                call.reject("untrusted host");
                return;
            }
        } catch (Exception e) {
            call.reject("bad url");
            return;
        }
        final Context ctx = getContext();
        new Thread(new Runnable() {
            @Override
            public void run() {
                File out = null;
                String err = null;
                try {
                    File dir = new File(ctx.getExternalFilesDir(null), "apk");
                    if (!dir.exists()) dir.mkdirs();
                    out = new File(dir, "messenger-update.apk");
                    File tmp = new File(dir, "messenger-update.part");
                    boolean ok = false;
                    int attempt = 0;
                    while (!ok && attempt < 3) {
                        attempt++;
                        err = null;
                        HttpURLConnection c = null;
                        try {
                            c = (HttpURLConnection) new URL(url).openConnection();
                            c.setInstanceFollowRedirects(true);
                            c.setUseCaches(false);
                            c.setConnectTimeout(20000);
                            c.setReadTimeout(60000);
                            c.setRequestProperty("Cache-Control", "no-cache");
                            c.setRequestProperty("Accept", "application/vnd.android.package-archive,*/*");
                            c.connect();
                            int code = c.getResponseCode();
                            if (code >= 400) throw new Exception("download " + code);
                            String ctype = c.getContentType();
                            if (ctype != null && ctype.toLowerCase().contains("text/html")) throw new Exception("html instead of apk");
                            long expected = -1;
                            try { expected = Long.parseLong(String.valueOf(c.getHeaderField("Content-Length"))); } catch (Exception ignored) {}
                            if (tmp.exists()) tmp.delete();
                            InputStream in = c.getInputStream();
                            FileOutputStream fo = new FileOutputStream(tmp);
                            byte[] buf = new byte[65536];
                            long written = 0;
                            int r;
                            while ((r = in.read(buf)) > 0) { fo.write(buf, 0, r); written += r; }
                            fo.flush();
                            fo.close();
                            in.close();
                            if (written < 10000) throw new Exception("too small " + written);
                            if (expected > 0 && written != expected) throw new Exception("short " + written + "/" + expected);
                            // A real APK is a zip; an HTML error page is not.
                            java.io.RandomAccessFile raf = new java.io.RandomAccessFile(tmp, "r");
                            int b0 = raf.read();
                            int b1 = raf.read();
                            raf.close();
                            if (b0 != 'P' || b1 != 'K') throw new Exception("not an apk");
                            if (out.exists() && !out.delete()) throw new Exception("cannot replace apk");
                            if (!tmp.renameTo(out)) throw new Exception("cannot save apk");
                            ok = true;
                        } catch (Exception e) {
                            err = "download: " + e.getMessage();
                            if (tmp.exists()) tmp.delete();
                            try { Thread.sleep(1200L * attempt); } catch (InterruptedException ignored) {}
                        } finally {
                            if (c != null) c.disconnect();
                        }
                    }
                    if (!ok) throw new Exception(err == null ? "download failed" : err);
                } catch (Exception e) {
                    err = "download: " + e.getMessage();
                }
                final File apk = out;
                final String error = err;
                getActivity().runOnUiThread(new Runnable() {
                    @Override
                    public void run() {
                        if (error != null) { call.reject(error); return; }
                        try {
                            Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
                            Intent i = new Intent(Intent.ACTION_VIEW);
                            i.setDataAndType(uri, "application/vnd.android.package-archive");
                            i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                            ctx.startActivity(i);
                            JSObject ret = new JSObject();
                            ret.put("ok", true);
                            call.resolve(ret);
                        } catch (Exception e) {
                            call.reject("install: " + e.getMessage());
                        }
                    }
                });
            }
        }).start();
    }
}
