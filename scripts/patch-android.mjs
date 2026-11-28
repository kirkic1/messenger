import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync, rmSync } from 'node:fs'

const dir = 'android/app/src/main/java/com/kirkic1/messenger'
mkdirSync(dir, { recursive: true })
copyFileSync('android-config/PermsPlugin.java', dir + '/PermsPlugin.java')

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

const main = dir + '/MainActivity.java'
if (existsSync(main)) {
  let src = readFileSync(main, 'utf8')
  if (!src.includes('PermsPlugin')) {
    src = src.replace(
      /public class MainActivity extends BridgeActivity \{/,
      'public class MainActivity extends BridgeActivity {\n  @Override\n  public void onCreate(android.os.Bundle savedInstanceState) {\n    registerPlugin(PermsPlugin.class);\n    super.onCreate(savedInstanceState);\n  }\n'
    )
    writeFileSync(main, src)
    console.log('patched MainActivity')
  } else {
    console.log('MainActivity already patched')
  }
} else {
  console.log('MainActivity not found:', main)
}