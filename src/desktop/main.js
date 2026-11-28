import { app, BrowserWindow, ipcMain, dialog, Menu, utilityProcess, powerMonitor, screen } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDashboardServer } from '../features/dashboard/server.js';
import { DesktopRuntime } from './runtime.js';
import { prepareData, findPython } from './data.js';
import { nextStartDelay } from '../core/bot-schedule.js';
import { readJson, writeJson } from '../core/json-store.js';

const here = path.dirname(fileURLToPath(import.meta.url));
app.setName('DashUSS');
// Chromium cache is disposable and separate from configuration and Baileys auth.
const browserData = path.join(app.getPath('userData'), 'browser-cache');
mkdirSync(browserData, { recursive: true });
app.setPath('sessionData', browserData);
let window;
let tvWindow;
let server;
let runtime;
let origin;
let quitting = false;
const lock = app.requestSingleInstanceLock();
if (!lock) app.quit();
else {
    app.on('second-instance', () => {
        if (window) { if (window.isMinimized()) window.restore(); window.focus(); }
    });
    app.whenReady().then(launch).catch(error => {
        dialog.showErrorBox('No se pudo iniciar DashUSS', error.message);
        app.quit();
    });
}

function createWindow(isTv = false) {
    const { width, height } = screen.getPrimaryDisplay().workAreaSize;
    const view = new BrowserWindow({
        title: isTv ? 'DashUSS · Vista TV' : 'DashUSS', width: isTv ? 1440 : 1320,
        height: Math.min(900, height), minWidth: Math.min(1280, width), minHeight: Math.min(900, height),
        backgroundColor: '#0A0A0A', icon: path.join(app.getAppPath(), 'ico.ico'),
        ...(!isTv ? { titleBarStyle: 'hidden',
            titleBarOverlay: { color: '#171717', symbolColor: '#DADADA', height: 60 } } : {}),
        webPreferences: { preload: isTv ? undefined : path.join(here, 'preload.cjs'),
            contextIsolation: true, nodeIntegration: false, sandbox: true, backgroundThrottling: false, offscreen: Boolean(!app.isPackaged && process.env.DASHUSS_SMOKE_TEST) },
        show: false,
    });
    view.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    view.webContents.on('will-navigate', (event, url) => {
        if (new URL(url).origin !== origin) event.preventDefault();
    });
    if (app.isPackaged || !process.env.DASHUSS_SMOKE_TEST) view.once('ready-to-show', () => { view.maximize(); view.show(); });
    view.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        if (input.key === 'F11') { event.preventDefault(); view.setFullScreen(!view.isFullScreen()); }
        if (input.key === 'Escape' && view.isFullScreen()) { event.preventDefault(); view.setFullScreen(false); view.maximize(); }
    });
    view.loadURL(origin + (isTv ? '/tv' : '/'));
    return view;
}

function trusted(event) {
    if (event.sender !== window?.webContents || event.senderFrame !== window.webContents.mainFrame
        || new URL(event.senderFrame.url).origin !== origin) throw new Error('Solicitud no permitida');
}

async function launch() {
    const appRoot = app.getAppPath();
    const dataDir = process.env.DASHUSS_DESKTOP_DATA_DIR || app.getPath('userData');
    await prepareData(appRoot, dataDir);
    const python = await findPython(appRoot, process.resourcesPath);
    server = createDashboardServer({ coreDir: path.join(dataDir, 'core'),
        onRecovery: message => runtime?.log('panel', message, 'error') });
    await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(0, '127.0.0.1', resolve);
    });
    origin = `http://127.0.0.1:${server.address().port}`;
    runtime = new DesktopRuntime({ appRoot, dataDir, python,
        createBot: (script, env) => utilityProcess.fork(script, [], {
            cwd: appRoot, env, stdio: 'pipe', serviceName: 'DashUSS WhatsApp',
        }),
        createMonitor: (command, script, env) => spawn(command, [script], {
            cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
        }),
    });
    ipcMain.handle('desktop:state', event => { trusted(event); return runtime.snapshot(); });
    let changing = false;
    ipcMain.handle('desktop:service', async (event, action, service) => {
        trusted(event);
        if (!['bot', 'monitor'].includes(service) || !['start', 'stop'].includes(action)) throw new Error('Acción inválida');
        if (changing) throw new Error('Espera a que termine la operación actual');
        changing = true;
        try {
            if (action === 'start') { runtime.attempts.delete(service); runtime.start(service); }
            else await runtime.stop(service);
            return runtime.snapshot();
        } finally { changing = false; }
    });
    ipcMain.handle('desktop:relink', async event => {
        trusted(event);
        if (changing) throw new Error('Espera a que termine la operación actual');
        changing = true;
        try {
            const result = await dialog.showMessageBox(window, { type: 'question',
                title: 'Vincular WhatsApp', message: '¿Generar un QR para volver a vincular WhatsApp?',
                detail: 'Se cerrará la conexión actual y se conservará una copia de la sesión anterior.',
                buttons: ['Cancelar', 'Generar QR'], defaultId: 0, cancelId: 0 });
            if (result.response === 1) await runtime.relink();
            return runtime.snapshot();
        } finally { changing = false; }
    });
    ipcMain.handle('desktop:tv', event => {
        trusted(event);
        if (tvWindow && !tvWindow.isDestroyed()) { tvWindow.focus(); return; }
        tvWindow = createWindow(true);
        tvWindow.on('closed', () => { tvWindow = null; });
    });
    runtime.on('state', state => {
        if (window && !window.isDestroyed()) window.webContents.send('desktop:state-update', state);
    });
    Menu.setApplicationMenu(null);
    window = createWindow();
    window.on('closed', () => { window = null; if (tvWindow) tvWindow.close(); app.quit(); });
    if (!app.isPackaged && process.env.DASHUSS_SMOKE_TEST) {
        const { smoke } = await import('./smoke.js');
        await smoke({ window, runtime, dataDir });
    }
    powerMonitor.on('resume', () => {
        try { runtime.children.get('bot')?.postMessage({ type: 'check-shift' }); }
        catch (error) { runtime.log('bot', error.message, 'error'); }
    });
    runtime.start('bot');
    runtime.start('monitor');
    const usuarios = path.join(dataDir, 'core/storage/users.json');
    // Quienes abren no son quienes cerraron: el turno arranca sin funcionarios.
    scheduleBotStart(async () => {
        try {
            await writeJson(usuarios, (await readJson(usuarios)).map(u => ({ ...u, de_turno: false })));
        } catch (error) {
            runtime.log('bot', `No se pudo reiniciar el turno: ${error.message}`, 'error');
        }
        if (!runtime.children.has('bot')) runtime.start('bot');
    });
}

// El turno corta a las 22:00: con la app abierta, el bot vuelve a las 07:30 de un día hábil.
function scheduleBotStart(arrancar) {
    setTimeout(() => {
        if (!quitting) arrancar().catch(error => runtime.log('bot', error.message, 'error'));
        scheduleBotStart(arrancar);
    }, nextStartDelay());
}

app.on('before-quit', event => {
    if (quitting || !runtime) return;
    event.preventDefault();
    quitting = true;
    runtime.close().finally(() => {
        if (server) { server.close(); server.closeAllConnections(); }
        app.quit();
    });
});
app.on('window-all-closed', () => app.quit());
