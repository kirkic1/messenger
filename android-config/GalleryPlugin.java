package com.kirkic1.messenger;

import android.Manifest;
import android.content.ContentUris;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.provider.MediaStore;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

@CapacitorPlugin(
    name = "Gallery",
    permissions = {
        @Permission(alias = "media", strings = {
            Manifest.permission.READ_MEDIA_IMAGES,
            Manifest.permission.READ_MEDIA_VIDEO
        }),
        @Permission(alias = "storage", strings = { Manifest.permission.READ_EXTERNAL_STORAGE })
    }
)
public class GalleryPlugin extends Plugin {

    private boolean granted(String p) {
        return ContextCompat.checkSelfPermission(getContext(), p) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasAccess() {
        if (Build.VERSION.SDK_INT >= 33) return granted(Manifest.permission.READ_MEDIA_IMAGES) || granted(Manifest.permission.READ_MEDIA_VIDEO);
        return granted(Manifest.permission.READ_EXTERNAL_STORAGE);
    }

    @PluginMethod
    public void list(PluginCall call) {
        if (!hasAccess()) {
            if (getPermissionState("media") != PermissionState.GRANTED) {
                requestPermissionForAlias("media", call, "afterPerm");
            } else if (getPermissionState("storage") != PermissionState.GRANTED) {
                requestPermissionForAlias("storage", call, "afterPerm");
            } else {
                doList(call);
            }
            return;
        }
        doList(call);
    }

    @PermissionCallback
    private void afterPerm(PluginCall call) {
        doList(call);
    }

    private void doList(PluginCall call) {
        int limit = call.getInt("limit", 150);
        JSArray items = new JSArray();
        Cursor c = null;
        try {
            Uri collection = MediaStore.Files.getContentUri("external");
            String[] projection = new String[] {
                MediaStore.Files.FileColumns._ID,
                MediaStore.Files.FileColumns.MEDIA_TYPE,
                MediaStore.MediaColumns.DISPLAY_NAME,
                MediaStore.MediaColumns.MIME_TYPE,
                MediaStore.MediaColumns.SIZE,
                MediaStore.MediaColumns.DATE_ADDED,
                MediaStore.MediaColumns.WIDTH,
                MediaStore.MediaColumns.HEIGHT,
                MediaStore.Video.Media.DURATION
            };
            String sel = MediaStore.Files.FileColumns.MEDIA_TYPE + "=? OR " + MediaStore.Files.FileColumns.MEDIA_TYPE + "=?";
            String[] args = new String[] {
                String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_IMAGE),
                String.valueOf(MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO)
            };
            c = getContext().getContentResolver().query(collection, projection, sel, args, MediaStore.MediaColumns.DATE_ADDED + " DESC");
            if (c != null) {
                int n = 0;
                while (c.moveToNext() && n < limit) {
                    long id = c.getLong(0);
                    int type = c.getInt(1);
                    String name = c.getString(2);
                    String mime = c.getString(3);
                    long size = c.getLong(4);
                    long added = c.getLong(5);
                    int w = c.getInt(6);
                    int h = c.getInt(7);
                    long dur = c.getLong(8);
                    Uri uri = ContentUris.withAppendedId(collection, id);
                    JSObject o = new JSObject();
                    o.put("uri", uri.toString());
                    o.put("name", name == null ? "" : name);
                    o.put("mime", mime == null ? "" : mime);
                    o.put("size", size);
                    o.put("added", added);
                    o.put("width", w);
                    o.put("height", h);
                    o.put("duration", dur);
                    o.put("kind", type == MediaStore.Files.FileColumns.MEDIA_TYPE_VIDEO ? "video" : "photo");
                    items.put(o);
                    n++;
                }
            }
        } catch (Exception e) {
            call.reject("gallery: " + e.getMessage());
            return;
        } finally {
            if (c != null) c.close();
        }
        JSObject ret = new JSObject();
        ret.put("items", items);
        ret.put("granted", hasAccess());
        call.resolve(ret);
    }

    @PluginMethod
    public void read(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null) { call.reject("no uri"); return; }
        try {
            InputStream is = getContext().getContentResolver().openInputStream(Uri.parse(uriStr));
            if (is == null) { call.reject("cannot open"); return; }
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int r;
            while ((r = is.read(buf)) > 0) bos.write(buf, 0, r);
            is.close();
            JSObject ret = new JSObject();
            ret.put("data", Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP));
            call.resolve(ret);
        } catch (Exception e) {
            call.reject("read: " + e.getMessage());
        }
    }
}
