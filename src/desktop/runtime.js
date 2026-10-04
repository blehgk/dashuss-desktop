import { EventEmitter } from 'node:events';
import path from 'node:path';
import fs from 'node:fs/promises';
import QRCode from 'qrcode';
import { randomUUID } from 'node:crypto';
import { MAX_RESTARTS, recentRestarts, restartDelay } from '../core/restart-policy.js';

export class DesktopRuntime extends EventEmitter {
    constructor({ appRoot, dataDir, python, createBot, createMonitor }) {
        super();
        Object.assign(this, { appRoot, dataDir, python, createBot, createMonitor });
        this.children = new Map();
        this.timers = new Map();
        this.attempts = new Map();
        this.closing = false;
        this.alertToken = randomUUID();
        this.qrGeneration = 0;
        this.state = { whatsapp: { status: 'stopped', qr: null, error: null },
            services: { bot: 'stopped', monitor: python ? 'stopped' : 'unavailable' },
            pythonAvailable: Boolean(python), dataDir, activity: [] };
    }
    snapshot() { return structuredClone(this.state); }
    publish() { this.emit('state', this.snapshot()); }
    env() {
        return { ...process.env, DASHUSS_DATA_DIR: this.dataDir,
            DASHUSS_ALERT_TOKEN: this.alertToken,
            ...(this.python ? { DASHUSS_PYTHON: this.python } : {}),
            PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', DASHUSS_DESKTOP: '1' };
    }
    start(id) {
        if (!['bot', 'monitor'].includes(id)) throw new Error('Servicio inválido');
        if (this.closing || this.children.has(id)) return;
        clearTimeout(this.timers.get(id));
        this.timers.delete(id);
        if (id === 'monitor' && !this.python) {
            this.state.services.monitor = 'unavailable';
            this.publish();
            return;
        }
        if (id === 'bot') this.state.whatsapp = { status: 'connecting', qr: null, error: null };
        this.state.services[id] = 'starting';
        this.publish();
        let child;
        try {
            child = id === 'bot' ? this.createBot(path.join(this.appRoot, 'src/features/bot/whatsapp.js'), this.env())
                : this.createMonitor(this.python, path.join(this.appRoot, 'src/features/monitor/monitor.py'), this.env());
        } catch (error) {
            this.state.services[id] = 'error';
            if (id === 'bot') this.state.whatsapp = { status: 'error', qr: null, error: error.message };
            this.publish();
            return;
        }
        this.children.set(id, child);
        child.once('spawn', () => {
            if (this.children.get(id) !== child) return;
            this.state.services[id] = 'running';
            this.publish();
        });
        child.on('message', message => {
            if (id === 'bot' && this.children.get(id) === child) {
                this.onBotMessage(message).catch(error => {
                    this.state.whatsapp = { status: 'error', qr: null, error: error.message };
                    this.publish();
                });
            }
        });
        child.on('error', error => {
            if (this.children.get(id) !== child) return;
            this.state.services[id] = 'error';
            if (id === 'bot') this.state.whatsapp = { status: 'error', qr: null, error: error.message || String(error) };
            this.publish();
        });
        // Los registros no incluyen ni exponen el QR o las credenciales.
        for (const [stream, level] of [[child.stderr, 'error'], [child.stdout, 'info']]) {
            stream?.on('data', data => this.log(id, data.toString(), level));
        }
        const event = id === 'bot' ? 'exit' : 'close';
        child.once(event, code => {
            if (this.children.get(id) !== child) return;
            this.children.delete(id);
            this.state.services[id] = code === 0 ? 'stopped' : 'error';
            if (id === 'bot') {
                this.qrGeneration++;
                if (!['auth_failure', 'error', 'shift_ended'].includes(this.state.whatsapp.status)) {
                    this.state.whatsapp = { status: 'stopped', qr: null, error: null };
                } else this.state.whatsapp.qr = null;
            }
            this.publish();
            if (code !== 0 && !this.closing) {
                const now = Date.now();
                const attempts = recentRestarts(this.attempts.get(id) || [], now);
                attempts.push(now);
                this.attempts.set(id, attempts);
                if (attempts.length <= MAX_RESTARTS) {
                    this.state.services[id] = 'restarting';
                    this.publish();
                    this.timers.set(id, setTimeout(() => this.start(id), restartDelay(attempts.length)));
                }
            }
        });
    }
    log(service, text, level = 'info') {
        const clean = text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '').trim().slice(0, 2000);
        if (!clean) return;
        this.state.activity.push({ service, level, text: clean, at: new Date().toISOString() });
        this.state.activity = this.state.activity.slice(-150);
        this.publish();
    }
    async onBotMessage(message) {
        if (message?.type !== 'whatsapp') return;
        const generation = ++this.qrGeneration;
        const states = ['connecting', 'qr', 'connected', 'reconnecting', 'auth_failure', 'error', 'shift_ended', 'stopped'];
        if (!states.includes(message.status)) return;
        const image = message.status === 'qr' && typeof message.qr === 'string'
            ? await QRCode.toDataURL(message.qr, { width: 320, margin: 3, errorCorrectionLevel: 'M' }) : null;
        if (generation !== this.qrGeneration || this.closing) return;
        if (message.status === 'connected') {
            const refresh = path.join(this.dataDir, 'core/storage/monitor_refresh.json');
            await fs.mkdir(path.dirname(refresh), { recursive: true });
            await fs.writeFile(`${refresh}.bot.tmp`, JSON.stringify({ id: `connected-${Date.now()}` }));
            await fs.rename(`${refresh}.bot.tmp`, refresh);
        }
        if (generation !== this.qrGeneration || this.closing) return;
        this.state.whatsapp = { status: message.status, qr: image, expiresAt: image ? Date.now() + 55000 : null, error: message.error || null };
        this.publish();
    }
    async stop(id) {
        clearTimeout(this.timers.get(id));
        this.timers.delete(id);
        const child = this.children.get(id);
        // Quitar la referencia antes de cerrar impide un reinicio voluntario.
        this.children.delete(id);
        if (id === 'bot') {
            this.qrGeneration++;
            this.state.whatsapp = { status: 'stopped', qr: null, error: null };
        }
        this.state.services[id] = id === 'monitor' && !this.python ? 'unavailable' : 'stopped';
        this.publish();
        if (!child) return;
        await new Promise(resolve => {
            let timer;
            const done = () => { clearTimeout(timer); resolve(); };
            child.once(id === 'bot' ? 'exit' : 'close', done);
            timer = setTimeout(() => { child.kill(); done(); }, 4000);
            if (id === 'bot') {
                try { child.postMessage({ type: 'stop' }); }
                catch { child.kill(); done(); }
            } else child.kill();
        });
    }
    async relink() {
        await this.stop('bot');
        const auth = path.join(this.dataDir, '.baileys_auth');
        try { await fs.rename(auth, `${auth}.backup-${Date.now()}`); }
        catch (error) { if (error.code !== 'ENOENT') throw error; }
        this.attempts.delete('bot');
        this.start('bot');
    }
    async close() {
        this.closing = true;
        await Promise.all([this.stop('bot'), this.stop('monitor')]);
    }
}
