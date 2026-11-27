const { app, BrowserWindow, session, shell, Menu } = require('electron')

const SITE = 'https://kirkic1.github.io/messenger/'
let win = null

app.setAppUserModelId('com.kirkic1.messenger')

function createWindow() {
  win = new BrowserWindow({
    width: 1100,
    height: 820,
    minWidth: 380,
    minHeight: 520,
    title: 'Мессенджер',
    backgroundColor: '#0e0f12',
    autoHideMenuBar: true,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      spellcheck: true
    }
  })

  Menu.setApplicationMenu(null)
  win.loadURL(SITE)

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })

  win.webContents.on('did-fail-load', () => {
    setTimeout(() => { if (win) win.loadURL(SITE) }, 3000)
  })
}

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((wc, permission, callback) => {
    const allowed = ['media', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen']
    callback(allowed.includes(permission))
  })

  session.defaultSession.setPermissionCheckHandler((wc, permission) => {
    return ['media', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'].includes(permission)
  })

  createWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
    else if (win) win.show()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})