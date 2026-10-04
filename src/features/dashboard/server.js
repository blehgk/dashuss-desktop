import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { readJson, writeJson } from '../../core/json-store.js';
import { fileURLToPath } from 'node:url';

const directory = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(directory, 'public');
const CORE_DIR = path.resolve(directory, '../../core');
const MIME_TYPES = {
    html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8',
    js: 'application/javascript; charset=utf-8', json: 'application/json; charset=utf-8',
    ico: 'image/x-icon', png: 'image/png', jpg: 'image/jpeg', svg: 'image/svg+xml',
    woff: 'font/woff', woff2: 'font/woff2',
};

function json(res, status, data) {
    res.writeHead(status, { 'Content-Type': MIME_TYPES.json, 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(data));
}

async function readJsonBody(req) {
    const chunks = [];
    let size = 0;
    let oversized = false;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > 256 * 1024) {
            oversized = true;
            continue;
        }
        chunks.push(chunk);
    }
    if (oversized) throw Object.assign(new Error('Solicitud demasiado grande'), { status: 413 });
    try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
    catch { throw Object.assign(new Error('JSON inválido'), { status: 400 }); }
}

function validObject(value) {
    return value && typeof value === 'object' && !Array.isArray(value);
}

export function validateConfig(route, data) {
    let valid = false;
    if (route === '/api/operarios') {
        valid = Array.isArray(data) && data.every(user => validObject(user)
            && typeof user.nombre === 'string' && user.nombre.trim()
            && /^\d{7,15}$/.test(String(user.numero ?? ''))
            && (user.de_turno === undefined || typeof user.de_turno === 'boolean'));
    } else if (route === '/api/tv-config') {
        valid = validObject(data) && ['default', 'amoled', 'light'].includes(data.theme)
            && [2, 3, 4].includes(data.columns) && ['normal', 'large'].includes(data.zoom)
            && typeof data.show_stats === 'boolean';
    } else if (route === '/api/impresoras') {
        valid = validObject(data) && validObject(data.devices) && validObject(data.trays)
            && typeof data.community === 'string' && data.community.length > 0
            && Buffer.byteLength(data.community, 'utf8') <= 64
            && Number.isFinite(data.alerts_threshold_paper)
            && data.alerts_threshold_paper >= 0 && data.alerts_threshold_paper <= 100
            && data.bot_api_url === 'http://127.0.0.1:3001/alerta'
            && Object.entries(data.trays).every(([id, name]) => /^\d+$/.test(id)
                && typeof name === 'string' && name.trim())
            && Object.entries(data.devices).every(([ip, device]) => {
                const parts = ip.split('.');
                return parts.length === 4 && parts.every(part => /^\d{1,3}$/.test(part)
                    && Number(part) <= 255) && validObject(device)
                    && typeof device.nombre === 'string' && device.nombre.trim()
                    && (device.aliases === undefined || (Array.isArray(device.aliases)
                        && device.aliases.every(alias => typeof alias === 'string')))
                    && ['monitorear_papel', 'monitorear_toner'].every(key =>
                        device[key] === undefined || typeof device[key] === 'boolean');
            });
    }
    if (!valid) throw Object.assign(new Error('Configuración inválida; no se guardaron cambios'), { status: 400 });
}

export function createDashboardServer({ coreDir = CORE_DIR, publicDir = PUBLIC_DIR, onRecovery } = {}) {
    const routes = {
        '/api/datos': 'storage/printers_state.json',
        '/api/impresoras': 'config/printers.json',
        '/api/operarios': 'storage/users.json',
        '/api/tv-config': 'storage/tv_config.json',
        '/api/alertas': 'storage/alert_deliveries.json',
        '/api/episodios': 'storage/alert_episodes.json',
    };
    const writes = new Map();
    const token = randomUUID();
    function save(file, data) {
        const job = (writes.get(file) || Promise.resolve()).catch(() => {}).then(async () => {
            await writeJson(file, data);
        });
        writes.set(file, job);
        return job;
    }
    return http.createServer(async (req, res) => {
        try {
            const expectedHost = `127.0.0.1:${req.socket.localPort}`;
            const expectedOrigin = `http://${expectedHost}`;
            if (req.headers.host !== expectedHost || (req.headers.origin && req.headers.origin !== expectedOrigin)
                || req.headers['sec-fetch-site'] === 'cross-site') return json(res, 403, { error: 'Origen no permitido' });
            res.setHeader('X-Content-Type-Options', 'nosniff');
            res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'");
            const url = req.url.split('?')[0];
            if (url === '/api/session' && req.method === 'GET') return json(res, 200, { token });
            const writable = ['/api/consultar', '/api/operarios', '/api/impresoras', '/api/tv-config'];
            if (req.method === 'POST' && writable.includes(url)) {
                if (req.headers['x-dashuss-token'] !== token) return json(res, 403, { error: 'Sesión inválida; vuelve a abrir el panel' });
                if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json')
                    return json(res, 415, { error: 'Se requiere JSON' });
            }
            if (url === '/api/consultar' && req.method === 'POST') {
                const id = randomUUID();
                await save(path.join(coreDir, 'storage/monitor_refresh.json'), { id });
                return json(res, 202, { id });
            }
            const route = routes[url];
            if (route) {
                const file = path.join(coreDir, route);
                if (req.method === 'POST' && !['/api/datos', '/api/alertas', '/api/episodios'].includes(url)) {
                    const data = await readJsonBody(req);
                    validateConfig(url, data);
                    await save(file, data);
                    return json(res, 200, { ok: true });
                }
                if (req.method !== 'GET') return json(res, 405, { error: 'Método no permitido' });
                try {
                    return json(res, 200, await readJson(file, onRecovery));
                } catch (error) {
                    if (error.code === 'ENOENT' && url === '/api/datos') {
                        return json(res, 200, { ultima_actualizacion: null, impresoras: {} });
                    }
                    if (error.code === 'ENOENT' && ['/api/alertas', '/api/episodios'].includes(url)) return json(res, 200, {});
                    if (error.code === 'ENOENT' && url === '/api/operarios') return json(res, 200, []);
                    throw error;
                }
            }
            if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'Método no permitido' });
            let name;
            try { name = decodeURIComponent(url); }
            catch { return json(res, 400, { error: 'URL inválida' }); }
            if (name === '/' || name === '/index.html') name = '/index.html';
            if (name === '/tv') name = '/tv.html';
            const file = path.resolve(publicDir, `.${name}`);
            const relative = path.relative(publicDir, file);
            if (relative.startsWith('..') || path.isAbsolute(relative)) return json(res, 403, { error: 'Ruta no permitida' });
            const contentType = MIME_TYPES[path.extname(file).slice(1)];
            if (!contentType) return json(res, 404, { error: 'No encontrado' });
            const data = await fs.readFile(file);
            res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-cache' });
            res.end(req.method === 'HEAD' ? undefined : data);
        } catch (error) {
            json(res, error.status || (error.code === 'ENOENT' ? 404 : 500), {
                error: error.status ? error.message : 'No se pudo completar la solicitud',
            });
        }
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    const server = createDashboardServer();
    server.listen(3000, '127.0.0.1', () => console.log('Servidor activo en http://127.0.0.1:3000'));
}
