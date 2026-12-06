import { writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync, readFileSync } from 'node:fs'

const dir = 'android/app/src/main/java/com/kirkic1/messenger'
mkdirSync(dir, { recursive: true })
copyFileSync('android-config/PermsPlugin.java', dir + '/PermsPlugin.java')
copyFileSync('android-config/GalleryPlugin.java', dir + '/GalleryPlugin.java')
copyFileSync('android-config/WidgetPlugin.java', dir + '/WidgetPlugin.java')
copyFileSync('android-config/ScheduleWidget.java', dir + '/ScheduleWidget.java')
copyFileSync('android-config/ScheduleWidgetService.java', dir + '/ScheduleWidgetService.java')
// Rich shade notifications: Firebase receiver, notification builder, inline
// reply/read/call actions and the media-player notification bridge.
copyFileSync('android-config/CornNotifs.java', dir + '/CornNotifs.java')
copyFileSync('android-config/CornMessagingService.java', dir + '/CornMessagingService.java')
copyFileSync('android-config/NotifActionReceiver.java', dir + '/NotifActionReceiver.java')
copyFileSync('android-config/NotifPlugin.java', dir + '/NotifPlugin.java')
copyFileSync('android-config/MediaService.java', dir + '/MediaService.java')
// Smart alarm: exact scheduling, foreground sound service, ring receiver and
// persistent plan storage that survives a reboot.
copyFileSync('android-config/AlarmStore.java', dir + '/AlarmStore.java')
copyFileSync('android-config/AlarmPlugin.java', dir + '/AlarmPlugin.java')
copyFileSync('android-config/AlarmReceiver.java', dir + '/AlarmReceiver.java')
copyFileSync('android-config/AlarmPlayerService.java', dir + '/AlarmPlayerService.java')

// Home-screen widget resources.
mkdirSync('android/app/src/main/res/layout', { recursive: true })
copyFileSync('android-config/widget_schedule.xml', 'android/app/src/main/res/layout/widget_schedule.xml')
copyFileSync('android-config/widget_item.xml', 'android/app/src/main/res/layout/widget_item.xml')
mkdirSync('android/app/src/main/res/xml', { recursive: true })
copyFileSync('android-config/widget_info.xml', 'android/app/src/main/res/xml/widget_info.xml')
mkdirSync('android/app/src/main/res/drawable', { recursive: true })
for (const d of ['widget_bg.xml', 'widget_badge.xml', 'widget_dot.xml', 'widget_changes_bg.xml', 'widget_status_bg.xml', 'widget_prog.xml', 'ic_stat_corn.xml', 'ic_stat_reply.xml', 'ic_stat_done.xml', 'ic_stat_call.xml', 'ic_stat_end.xml']) {
  copyFileSync('android-config/' + d, 'android/app/src/main/res/drawable/' + d)
}

const mainActivity = `package com.kirkic1.messenger;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

import java.util.ArrayDeque;

public class MainActivity extends BridgeActivity {

    // Native notifications need to know whether the page is on screen and ready
    // to receive actions (mark-read / inline reply) without opening the app.
    public static volatile boolean appVisible = false;
    public static volatile boolean pageReady = false;
    private static MainActivity instance;
    private static final ArrayDeque<String> pending = new ArrayDeque<>();
    private static final ArrayDeque<String> pendingAlarms = new ArrayDeque<>();

    @Override
    public void onCreate(Bundle savedInstanceState) {
        instance = this;
        registerPlugin(PermsPlugin.class);
        registerPlugin(GalleryPlugin.class);
        registerPlugin(WidgetPlugin.class);
        registerPlugin(NotifPlugin.class);
        registerPlugin(AlarmPlugin.class);
        super.onCreate(savedInstanceState);
        handleIntent(getIntent());
    }

    @Override
    public void onResume() {
        super.onResume();
        appVisible = true;
    }

    @Override
    public void onPause() {
        appVisible = false;
        super.onPause();
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    @Override
    public void onDestroy() {
        if (instance == this) instance = null;
        pageReady = false;
        super.onDestroy();
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
        String alarm = intent.getStringExtra("alarmRing");
        if (alarm != null && !alarm.isEmpty()) {
            deliverAlarm(alarm);
            intent.removeExtra("alarmRing");
        }
        String action = intent.getStringExtra("msAction");
        if (action == null) return;
        JSONObject payload = new JSONObject();
        try {
            payload.put("action", action);
            String text = intent.getStringExtra("msText");
            if (text != null) payload.put("text", text);
            String chatId = intent.getStringExtra("msChat");
            if (chatId != null) payload.put("chatId", chatId);
        } catch (Exception ignored) {
        }
        deliver(payload.toString());
    }

    // Queue an action until the page has mounted its msAction listener.
    static void deliver(String json) {
        MainActivity a = instance;
        if (a == null || !pageReady) {
            synchronized (pending) {
                if (pending.size() >= 20) pending.removeFirst();
                pending.addLast(json);
            }
            return;
        }
        a.eval(json);
    }

    static boolean dispatchToPage(String json) {
        MainActivity a = instance;
        if (a == null || !pageReady) return false;
        a.eval(json);
        return true;
    }

    static void flushPending() {
        MainActivity a = instance;
        if (a == null) return;
        while (true) {
            String json;
            synchronized (pending) {
                json = pending.pollFirst();
            }
            if (json == null) break;
            a.eval(json);
        }
    }

    private void eval(String json) {
        try {
            getBridge().eval("window.dispatchEvent(new CustomEvent('msAction', { detail: " + json + " }))", null);
        } catch (Exception ignored) {
        }
    }

    // The alarm screen lives in the web layer. Native only forwards the ring
    // that AlarmReceiver already sounded; if the page is not mounted yet the
    // ring is queued and picked up through Alarm.pending() on startup.
    static void deliverAlarm(String json) {
        MainActivity a = instance;
        if (a == null || !pageReady) {
            synchronized (pendingAlarms) {
                // Receiver and the full-screen intent both report the same ring;
                // queue it once so dismissing it does not bring it back.
                if (pendingAlarms.contains(json)) return;
                if (pendingAlarms.size() >= 5) pendingAlarms.removeFirst();
                pendingAlarms.addLast(json);
            }
            return;
        }
        a.evalAlarm(json);
    }

    static synchronized String takePendingAlarm() {
        synchronized (pendingAlarms) {
            return pendingAlarms.pollFirst();
        }
    }

    private void evalAlarm(String json) {
        try {
            getBridge().eval("window.dispatchEvent(new CustomEvent('msAlarm', { detail: " + json + " }))", null);
        } catch (Exception ignored) {
        }
    }
}
`

writeFileSync(dir + '/MainActivity.java', mainActivity)
console.log('MainActivity written')

// FileProvider so the in-app updater can hand the downloaded APK to the installer.
const xmlDir = 'android/app/src/main/res/xml'
mkdirSync(xmlDir, { recursive: true })
writeFileSync(
  xmlDir + '/file_paths.xml',
  `<?xml version="1.0" encoding="utf-8"?>
<paths>
  <external-files-path name="apk" path="." />
  <cache-path name="cache" path="." />
  <files-path name="files" path="." />
</paths>
`
)
console.log('file_paths.xml written')

try {
  const manifestPath = 'android/app/src/main/AndroidManifest.xml'
  let m = readFileSync(manifestPath, 'utf8')
  if (!m.includes('FileProvider')) {
    const provider =
      `    <provider
      android:name="androidx.core.content.FileProvider"
      android:authorities="\${applicationId}.fileprovider"
      android:exported="false"
      android:grantUriPermissions="true">
      <meta-data
        android:name="android.support.FILE_PROVIDER_PATHS"
        android:resource="@xml/file_paths" />
    </provider>
`
    m = m.replace('</application>', provider + '  </application>')
    writeFileSync(manifestPath, m)
    console.log('FileProvider added to manifest')
  } else {
    console.log('FileProvider already present')
  }
} catch (e) {
  console.log('manifest patch failed:', e.message)
}

// Register the home-screen schedule widget.
try {
  const manifestPath = 'android/app/src/main/AndroidManifest.xml'
  let m = readFileSync(manifestPath, 'utf8')

  if (!m.includes('RECEIVE_BOOT_COMPLETED')) {
    m = m.replace('<application', '    <uses-permission android:name="android.permission.RECEIVE_BOOT_COMPLETED" />\n\n    <application')
  }

  const svc = `    <service
      android:name=".ScheduleWidgetService"
      android:permission="android.permission.BIND_REMOTEVIEWS"
      android:exported="false" />
`
  const receiver = `    <receiver android:name=".ScheduleWidget" android:exported="false">
      <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
        <action android:name="android.intent.action.BOOT_COMPLETED" />
        <action android:name="android.intent.action.TIME_SET" />
        <action android:name="android.intent.action.TIMEZONE_CHANGED" />
        <action android:name="android.intent.action.DATE_CHANGED" />
        <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
      </intent-filter>
      <meta-data android:name="android.appwidget.provider" android:resource="@xml/widget_info" />
    </receiver>
`
  // Always drop and re-add both blocks. Checking for the substring
  // "ScheduleWidget" was not enough: the service name already contains it,
  // so on a fresh Capacitor manifest the receiver block was never inserted
  // and the APK shipped with no widget provider at all.
  const hadService = /<service\s+android:name="\.ScheduleWidgetService"[\s\S]*?\/>/.test(m)
  const hadReceiver = /<receiver\s+android:name="\.ScheduleWidget"[\s\S]*?<\/receiver>/.test(m)
  m = m.replace(/\s*<service\s+android:name="\.ScheduleWidgetService"[\s\S]*?\/>/, '')
  m = m.replace(/\s*<receiver\s+android:name="\.ScheduleWidget"[\s\S]*?<\/receiver>/, '')
  m = m.replace('</application>', svc + receiver + '  </application>')
  writeFileSync(manifestPath, m)
  console.log(`ScheduleWidget provider registered (service ${hadService ? 'refreshed' : 'added'}, receiver ${hadReceiver ? 'refreshed' : 'added'})`)

  const check = readFileSync(manifestPath, 'utf8')
  if (!check.includes('<receiver android:name=".ScheduleWidget"')
    || !check.includes('android.appwidget.action.APPWIDGET_UPDATE')
    || !check.includes('<service\n      android:name=".ScheduleWidgetService"')) {
    console.log('ERROR: widget receiver/service missing from AndroidManifest.xml')
    process.exitCode = 1
  }
} catch (e) {
  console.log('widget manifest patch failed:', e.message)
}

const mipmaps = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 }
for (const name of Object.keys(mipmaps)) {
  const target = `android/app/src/main/res/mipmap-${name}`
  mkdirSync(target, { recursive: true })
  copyFileSync(`android-config/icons/ic_launcher_${name}.png`, `${target}/ic_launcher.png`)
  copyFileSync(`android-config/icons/ic_launcher_round_${name}.png`, `${target}/ic_launcher_round.png`)
}
try {
  rmSync('android/app/src/main/res/mipmap-anydpi-v26', { recursive: true, force: true })
  console.log('adaptive icon folder removed')
} catch {}

// Rich shade notifications + media player notification. The Capacitor push
// plugin registers its own Firebase service, which ignores our rich layout, so
// it is removed and replaced by CornMessagingService.
try {
  const manifestPath = 'android/app/src/main/AndroidManifest.xml'
  let m = readFileSync(manifestPath, 'utf8')
  if (!m.includes('xmlns:tools')) {
    m = m.replace('<manifest ', '<manifest xmlns:tools="http://schemas.android.com/tools" ')
  }
  for (const perm of ['POST_NOTIFICATIONS', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_MEDIA_PLAYBACK', 'USE_FULL_SCREEN_INTENT']) {
    if (!m.includes('android.permission.' + perm)) {
      m = m.replace('<application', '    <uses-permission android:name="android.permission.' + perm + '" />\n\n    <application')
    }
  }
  m = m.replace(/\s*<service\s+android:name="\.CornMessagingService"[\s\S]*?<\/service>/, '')
  m = m.replace(/\s*<service\s+android:name="\.MediaService"[\s\S]*?\/>/, '')
  m = m.replace(/\s*<receiver\s+android:name="\.NotifActionReceiver"[\s\S]*?\/>/, '')
  const notif = `    <service
      android:name=".CornMessagingService"
      android:exported="false">
      <intent-filter>
        <action android:name="com.google.firebase.MESSAGING_EVENT" />
      </intent-filter>
    </service>
    <service
      android:name=".MediaService"
      android:exported="false"
      android:foregroundServiceType="mediaPlayback" />
    <receiver android:name=".NotifActionReceiver" android:exported="false" />
`
  const removeDefault = `    <service
      android:name="com.capacitorjs.plugins.pushnotifications.MessagingService"
      android:exported="false"
      tools:node="remove" />
`
  if (!/MessagingService[\s\S]{0,200}tools:node="remove"/.test(m)) {
    m = m.replace('</application>', removeDefault + '  </application>')
  }
  m = m.replace('</application>', notif + '  </application>')
  writeFileSync(manifestPath, m)
  const check = readFileSync(manifestPath, 'utf8')
  if (!check.includes('.CornMessagingService') || !check.includes('.MediaService') || !check.includes('.NotifActionReceiver')) {
    console.log('ERROR: notification components missing from AndroidManifest.xml')
    process.exitCode = 1
  } else {
    console.log('Rich notifications registered in manifest')
  }
} catch (e) {
  console.log('notification manifest patch failed:', e.message)
  process.exitCode = 1
}

try {
  const manifestPath = 'android/app/src/main/AndroidManifest.xml'
  let m = readFileSync(manifestPath, 'utf8')

  for (const perm of ['SCHEDULE_EXACT_ALARM', 'USE_EXACT_ALARM', 'WAKE_LOCK', 'VIBRATE', 'MODIFY_AUDIO_SETTINGS', 'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS']) {
    if (!m.includes('android.permission.' + perm)) {
      m = m.replace('<application', '    <uses-permission android:name="android.permission.' + perm + '" />\n\n    <application')
    }
  }

  // Wake the screen and show the ringing screen over the lock screen.
  if (!m.includes('android:showWhenLocked')) {
    m = m.replace('android:name=".MainActivity"',
      'android:name=".MainActivity"\n            android:showWhenLocked="true"\n            android:turnScreenOn="true"')
  }

  m = m.replace(/\s*<receiver\s+android:name="\.AlarmReceiver"[\s\S]*?<\/receiver>/, '')
  m = m.replace(/\s*<service\s+android:name="\.AlarmPlayerService"[\s\S]*?\/>/, '')
  const alarmParts = `    <service
      android:name=".AlarmPlayerService"
      android:exported="false"
      android:directBootAware="true"
      android:foregroundServiceType="mediaPlayback" />
    <receiver android:name=".AlarmReceiver" android:exported="false" android:directBootAware="true">
      <intent-filter>
        <action android:name="android.intent.action.BOOT_COMPLETED" />
        <action android:name="android.intent.action.LOCKED_BOOT_COMPLETED" />
        <action android:name="android.intent.action.TIME_SET" />
        <action android:name="android.intent.action.TIMEZONE_CHANGED" />
        <action android:name="android.intent.action.DATE_CHANGED" />
        <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
      </intent-filter>
    </receiver>
`
  m = m.replace('</application>', alarmParts + '  </application>')
  writeFileSync(manifestPath, m)
  const check = readFileSync(manifestPath, 'utf8')
  if (!check.includes('.AlarmReceiver') || !check.includes('.AlarmPlayerService') || !check.includes('android:showWhenLocked')) {
    console.log('ERROR: alarm components missing from AndroidManifest.xml')
    process.exitCode = 1
  } else {
    console.log('Smart alarm registered in manifest')
  }
} catch (e) {
  console.log('alarm manifest patch failed:', e.message)
  process.exitCode = 1
}

try {
  const gradlePath = 'android/app/build.gradle'
  let g = readFileSync(gradlePath, 'utf8')
  if (!g.includes('androidx.media:media')) {
    g = g.replace(/dependencies\s*\{/, 'dependencies {\n    implementation "androidx.media:media:1.7.0"')
    console.log('androidx.media dependency added')
  } else {
    console.log('androidx.media already present')
  }
  // The push plugin keeps firebase-messaging as an internal (implementation)
  // dependency, so the app cannot see FirebaseMessagingService at compile time.
  // CornMessagingService needs it directly.
  if (!g.includes('com.google.firebase:firebase-messaging')) {
    g = g.replace(/dependencies\s*\{/, 'dependencies {\n    implementation "com.google.firebase:firebase-messaging:25.0.1"')
    console.log('firebase-messaging dependency added')
  } else {
    console.log('firebase-messaging already present')
  }
  writeFileSync(gradlePath, g)
} catch (e) {
  console.log('gradle patch failed:', e.message)
  process.exitCode = 1
}

if (!existsSync(dir + '/MainActivity.java')) console.log('ERROR: MainActivity missing')