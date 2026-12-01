import fs from 'node:fs'
import path from 'node:path'
import { app, BrowserWindow, Menu, nativeImage, net, protocol, session, Tray } from 'electron'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getWindowBgColor } from '../shared/appearance'
import type { CloseBehavior, PaperBgPreset } from '../shared/types'
import { LibraryDatabase } from './db'
import { importLocalFiles, registerIpcHandlers } from './ipc'
import { LlmGateway } from './llm'
import { getAppPaths } from './paths'
import { SettingsStore } from './settings'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'moonbeam-asset',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true
    }
  }
])

const SUPPORTED_EXTS = new Set(['.pdf', '.md', '.markdown', '.docx', '.txt'])

function normalizeIncomingFileArg(arg: string): string | null {
  if (!arg || arg.startsWith('-')) return null
  let target = arg
  if (arg.startsWith('file://')) {
    try {
      target = fileURLToPath(arg)
    } catch {
      return null
    }
  }
  const ext = path.extname(target).toLowerCase()
  if (SUPPORTED_EXTS.has(ext) && fs.existsSync(target)) {
    return target
  }
  return null
}

function extractOpenFilePaths(argv: string[]): string[] {
  const paths: string[] = []
  for (const arg of argv.slice(1)) {
    const resolved = normalizeIncomingFileArg(arg)
    if (resolved) {
      paths.push(resolved)
    }
  }
  return paths
}

function resolveResourcePath(fileName: string): string {
  const candidates = [
    path.join(__dirname, '../../resources', fileName),
    path.join(process.resourcesPath || '', fileName),
    path.join(app.getAppPath(), 'resources', fileName)
  ]
  for (const p of candidates) {
    if (p && fs.existsSync(p)) return p
  }
  return candidates[0]
}

let mainWindow: BrowserWindow | null = null
let tray: Tray | null = null
let rendererReady = false
let isQuitting = false
let pendingShowAfterReady = false
const pendingExternalFiles: string[] = extractOpenFilePaths(process.argv)

let dbInstance: LibraryDatabase | null = null
let settingsInstance: SettingsStore | null = null
let llmInstance: LlmGateway | null = null

function flushPendingExternalFiles(): void {
  if (!rendererReady || !mainWindow || mainWindow.isDestroyed() || !dbInstance) return
  if (pendingExternalFiles.length === 0) return

  const batch = pendingExternalFiles.splice(0, pendingExternalFiles.length)
  const paths = getAppPaths()
  const result = importLocalFiles(batch, dbInstance, paths)
  if (result.imported.length > 0) {
    mainWindow.webContents.send('app:open-document', result.imported[0])
  }
}

function applyWindowTheme(
  win: BrowserWindow | null,
  theme: 'light' | 'dark',
  paperBgPreset: PaperBgPreset = 'default'
): void {
  if (!win || win.isDestroyed()) return
  const bgColor = getWindowBgColor(theme, paperBgPreset)
  win.setBackgroundColor(bgColor)
}

function revealWindow(win: BrowserWindow | null): void {
  if (!win || win.isDestroyed()) return
  win.setSkipTaskbar(false)
  if (!win.isVisible()) win.show()
  if (win.isMinimized()) win.restore()
  win.moveTop()
  win.setAlwaysOnTop(true)
  win.focus()
  setTimeout(() => {
    if (!win.isDestroyed()) {
      win.setAlwaysOnTop(false)
    }
  }, 120).unref()
}

function showMainWindow(): void {
  if (!app.isReady()) {
    pendingShowAfterReady = true
    return
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow()
  }
  revealWindow(mainWindow)
}

function quitApp(): void {
  isQuitting = true
  llmInstance?.abortAll()
  if (tray) {
    tray.destroy()
    tray = null
  }
  if (dbInstance) {
    try {
      dbInstance.close()
    } catch {
      // ignore close error
    }
    dbInstance = null
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.destroy()
    mainWindow = null
  }
  app.quit()
  // Safety net on Windows so no stray renderer/worker process hangs in background
  setTimeout(() => {
    app.exit(0)
  }, 500).unref()
}

function destroyTray(): void {
  if (tray) {
    tray.destroy()
    tray = null
  }
}

function syncTrayForCloseBehavior(behavior: CloseBehavior): void {
  if (process.platform === 'linux' && behavior !== 'tray') {
    destroyTray()
    return
  }
  createTray()
}

function createTray(): void {
  if (tray) return
  const iconPath = resolveResourcePath('icon.png')
  const img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 })
  tray = new Tray(img)
  tray.setToolTip('MoonBeam')

  const contextMenu = Menu.buildFromTemplate([
    {
      label: '打开 MoonBeam',
      click: () => showMainWindow()
    },
    {
      label: '导入文档',
      click: () => {
        showMainWindow()
        setTimeout(() => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('app:trigger-import')
          }
        }, 180)
      }
    },
    { type: 'separator' },
    {
      label: '退出 MoonBeam',
      click: () => quitApp()
    }
  ])

  tray.setContextMenu(contextMenu)
  tray.on('click', () => showMainWindow())
  tray.on('double-click', () => showMainWindow())
}

function createWindow(): BrowserWindow {
  const settings = settingsInstance?.getPublicSettings()
  const bgColor = getWindowBgColor(settings?.theme ?? 'light', settings?.paperBgPreset ?? 'default')

  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 900,
    minHeight: 640,
    show: true,
    autoHideMenuBar: true,
    backgroundColor: bgColor,
    titleBarStyle: 'hidden',
    title: 'MoonBeam',
    icon: resolveResourcePath('icon.png'),
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  })

  win.once('ready-to-show', () => {
    revealWindow(win)
  })

  win.webContents.once('did-finish-load', () => {
    if (!win.isDestroyed() && (!win.isVisible() || win.isMinimized())) {
      revealWindow(win)
    }
  })

  win.on('enter-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('window:fullscreen-changed', true)
  })

  win.on('leave-full-screen', () => {
    if (!win.isDestroyed()) win.webContents.send('window:fullscreen-changed', false)
  })

  win.on('maximize', () => {
    if (!win.isDestroyed()) win.webContents.send('window:maximize-changed', true)
  })

  win.on('unmaximize', () => {
    if (!win.isDestroyed()) win.webContents.send('window:maximize-changed', false)
  })

  win.on('close', (event) => {
    if (isQuitting) return
    const closeBehavior = settingsInstance?.getPublicSettings().closeBehavior ?? 'tray'
    if (closeBehavior === 'tray') {
      event.preventDefault()
      win.hide()
    } else {
      event.preventDefault()
      quitApp()
    }
  })

  win.on('closed', () => {
    llmInstance?.abortAll()
    if (mainWindow === win) {
      mainWindow = null
      rendererReady = false
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) {
    void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  } else {
    void win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  return win
}

const gotLock = app.requestSingleInstanceLock()
if (!gotLock) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    const incoming = extractOpenFilePaths(argv)
    if (incoming.length > 0) {
      pendingExternalFiles.push(...incoming)
      flushPendingExternalFiles()
    }
    showMainWindow()
  })

  app.on('before-quit', () => {
    isQuitting = true
  })

  app.whenReady().then(() => {
    const paths = getAppPaths()

    // Grant local-fonts permission for user custom font enumeration in Settings
    session.defaultSession.setPermissionCheckHandler((_webContents, permission) => {
      if ((permission as string) === 'local-fonts') return true
      return true
    })
    session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
      callback((permission as string) === 'local-fonts')
    })

    // Serve local capture PNGs safely via moonbeam-asset://captures/<id>.png
    protocol.handle('moonbeam-asset', (request) => {
      try {
        const parsed = new URL(request.url)
        const rel = decodeURIComponent(`${parsed.hostname}${parsed.pathname}`).replace(/^\/+/, '')
        const abs = path.resolve(paths.rootDir, rel)
        if (!abs.startsWith(paths.capturesDir)) {
          return new Response('Forbidden', { status: 403 })
        }
        if (!fs.existsSync(abs)) {
          return new Response('Not Found', { status: 404 })
        }
        return net.fetch(pathToFileURL(abs).toString())
      } catch {
        return new Response('Bad Request', { status: 400 })
      }
    })

    dbInstance = new LibraryDatabase(paths.dbPath, paths.rootDir)
    settingsInstance = new SettingsStore(paths.settingsPath)
    llmInstance = new LlmGateway(settingsInstance, paths.rootDir)

    registerIpcHandlers({
      db: dbInstance,
      paths,
      settingsStore: settingsInstance,
      llm: llmInstance,
      getMainWindow: () => mainWindow,
      onRendererReady: () => {
        rendererReady = true
        flushPendingExternalFiles()
      },
      onThemeChanged: (theme, paperBgPreset) => applyWindowTheme(mainWindow, theme, paperBgPreset),
      onCloseBehaviorChanged: (behavior) => syncTrayForCloseBehavior(behavior)
    })

    mainWindow = createWindow()
    revealWindow(mainWindow)
    syncTrayForCloseBehavior(settingsInstance.getPublicSettings().closeBehavior)

    if (pendingShowAfterReady) {
      pendingShowAfterReady = false
      revealWindow(mainWindow)
    }

    app.on('activate', () => {
      showMainWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (
      isQuitting ||
      (process.platform !== 'darwin' &&
        settingsInstance?.getPublicSettings().closeBehavior === 'quit')
    ) {
      quitApp()
    }
  })
}
