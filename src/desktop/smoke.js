import fs from 'node:fs/promises';
import { app } from 'electron';

export async function smoke({ window, runtime, dataDir }) {
    const trace = { steps: [], errors: [] };
    window.webContents.on('console-message', (_event, details) => {
        if (details.level === 'error') trace.errors.push(details.message);
    });
    const finished = new Promise(resolve => window.webContents.once('did-finish-load', resolve));
    const timeout = setTimeout(() => finish(new Error('No se recibió QR en 45 segundos')), 45000);
    let running = false;
    async function finish(error) {
        clearTimeout(timeout);
        if (error) trace.error = error.message;
        await fs.writeFile(`${dataDir}/smoke-result.json`, JSON.stringify(trace, null, 2));
        await runtime.close();
        app.exit(error ? 1 : 0);
    }
    runtime.on('state', async state => {
        if (running || state.whatsapp.status !== 'qr' || !state.whatsapp.qr) return;
        running = true;
        try {
            await finished;
            await new Promise(resolve => setTimeout(resolve, 350));
            const result = await window.webContents.executeJavaScript(`(async () => {
                const state = await window.dashussDesktop.getState();
                document.getElementById('desktop-tab').click();
                document.getElementById('tab-whatsapp').style.animation = 'none';
                const image = document.getElementById('whatsapp-qr');
                return { status: state.whatsapp.status, qrVisible: !image.hidden && image.naturalWidth > 0,
                    isolated: typeof require === 'undefined', monitor: state.services.monitor,
                    python: state.pythonAvailable,
                    tab: document.getElementById('tab-whatsapp').classList.contains('active-content') };
            })()`);
            trace.steps.push(result);
            if (!result.qrVisible || !result.isolated || !result.tab || !result.python) throw new Error('La pantalla QR o el entorno de escritorio no pasó la comprobación');
            await new Promise(resolve => setTimeout(resolve, 450));
            await fs.writeFile(`${dataDir}/smoke-qr.png`, (await window.webContents.capturePage()).toPNG());
            const query = await window.webContents.executeJavaScript(`(async () => {
                const before = await (await fetch('/api/datos')).json();
                const response = await apiFetch('/api/consultar', { method: 'POST' });
                const request = await response.json();
                const deadline = Date.now() + 20000;
                while (Date.now() < deadline) {
                    await new Promise(resolve => setTimeout(resolve, 500));
                    const data = await (await fetch('/api/datos')).json();
                    if (data.refresh_request === request.id) return { freshQuery: true, changed: data.updated_at !== before.updated_at,
                        activityVisible: document.getElementById('desktop-activity').children.length > 0 };
                }
                return { freshQuery: false };
            })()`);
            trace.steps.push(query);
            if (!query.freshQuery || !query.changed || !query.activityVisible) throw new Error('Falló consulta real o actividad visible');
            await window.webContents.executeJavaScript("window.dashussDesktop.stop('bot')");
            const stopped = await window.webContents.executeJavaScript("window.dashussDesktop.getState()");
            trace.steps.push({ stopped: stopped.services.bot, qrCleared: stopped.whatsapp.qr === null });
            if (stopped.services.bot !== 'stopped' || stopped.whatsapp.qr !== null) throw new Error('No se pudo detener el bot y limpiar el QR');
            await window.webContents.executeJavaScript("window.dashussDesktop.openTv()");
            trace.steps.push({ tvOpened: true });
            await finish();
        } catch (error) { await finish(error); }
    });
}
