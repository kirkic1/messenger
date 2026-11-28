import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs'

const dir = 'android/app/src/main/java/com/kirkic1/messenger'
mkdirSync(dir, { recursive: true })
copyFileSync('android-config/PermsPlugin.java', dir + '/PermsPlugin.java')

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