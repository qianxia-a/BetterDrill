const { app, BrowserWindow, Menu, session, ipcMain, safeStorage, shell } = require('electron');
const path = require('node:path');
const { createSettingsStore } = require('./ai-settings.cjs');
const { createAiService } = require('./ai-service.cjs');
const providers = require('../shared/providers.json');
const { build: product } = require('../package.json');

app.setPath('userData', path.join(app.getPath('appData'), '拾题'));
app.setName(product.productName);
const hasLock = app.requestSingleInstanceLock();
let mainWindow;

if (!hasLock) app.quit();
else {
  app.on('second-instance', () => {
    if (mainWindow?.isMinimized()) mainWindow.restore();
    mainWindow?.focus();
  });

  app.whenReady().then(async () => {
    const settingsStore = await createSettingsStore(app.getPath('userData'), safeStorage);
    const aiService = createAiService(settingsStore);
    const trusted = event => mainWindow && event.sender === mainWindow.webContents && event.senderFrame === event.sender.mainFrame;
    ipcMain.handle('ai:get-settings', event => { if (!trusted(event)) throw new Error('请求来源有误'); return settingsStore.publicSettings(); });
    ipcMain.handle('ai:reveal-key', event => { if (!trusted(event)) throw new Error('请求来源有误'); return settingsStore.credentials().apiKey; });
    ipcMain.handle('ai:save-settings', (event, value) => { if (!trusted(event)) throw new Error('请求来源有误'); return settingsStore.save(value); });
    ipcMain.handle('ai:check-connection', event => trusted(event) ? aiService.checkConnection() : { ok: false, error: 'configuration' });
    ipcMain.handle('ai:list-models', event => trusted(event) ? aiService.listModels() : { ok: false, error: 'configuration' });
    ipcMain.handle('ai:open-provider-page', (event, providerId, page) => {
      if (!trusted(event) || !['docs', 'keys'].includes(page)) return;
      const provider = providers.find(item => item.id === providerId);
      if (provider?.[page]) return shell.openExternal(provider[page]);
    });
    ipcMain.handle('ai:run', (event, request) => trusted(event) ? aiService.run(request) : { ok: false, error: 'configuration' });
    ipcMain.handle('ai:cancel', (event, id) => { if (trusted(event) && typeof id === 'string') aiService.cancel(id); });
    Menu.setApplicationMenu(Menu.buildFromTemplate([
      { label: '编辑', submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做', accelerator: 'Ctrl+Y' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ] },
    ]));
    session.defaultSession.setPermissionRequestHandler((_webContents, _permission, callback) => callback(false));
    mainWindow = new BrowserWindow({
      title: product.productName,
      autoHideMenuBar: true,
      width: 1380,
      height: 960,
      minWidth: 960,
      minHeight: 680,
      backgroundColor: '#f3f4f6',
      icon: path.join(__dirname, '../dist/favicon.ico'),
      show: false,
      webPreferences: {
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
        spellcheck: false,
        preload: path.join(__dirname, 'preload.cjs'),
      },
    });
    mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
    mainWindow.once('ready-to-show', () => mainWindow.show());
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  });
  app.on('window-all-closed', () => app.quit());
}
