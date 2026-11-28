import { writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs'

const dir = 'android/app/src/main/java/com/kirkic1/messenger'
mkdirSync(dir, { recursive: true })
copyFileSync('android-config/PermsPlugin.java', dir + '/PermsPlugin.java')
copyFileSync('android-config/GalleryPlugin.java', dir + '/GalleryPlugin.java')

const mainActivity = `package com.kirkic1.messenger;

import android.content.Intent;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

import org.json.JSONObject;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(PermsPlugin.class);
        registerPlugin(GalleryPlugin.class);
        super.onCreate(savedInstanceState);
        handleIntent(getIntent());
    }

    @Override
    public void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIntent(intent);
    }

    private void handleIntent(Intent intent) {
        if (intent == null) return;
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
        try {
            getBridge().eval("window.dispatchEvent(new CustomEvent('msAction', { detail: " + payload.toString() + " }))", null);
        } catch (Exception ignored) {
        }
    }
}
`
writeFileSync(dir + '/MainActivity.java', mainActivity)
console.log('MainActivity written')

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

if (!existsSync(dir + '/MainActivity.java')) console.log('ERROR: MainActivity missing')