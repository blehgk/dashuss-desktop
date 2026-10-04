import http from 'node:http';
import { randomUUID } from 'node:crypto';
import { DeliveryStore } from './delivery-store.js';

export function createAlertServer({ isConnected, getTargets, send, logger = console, deliveryFile, token }) {
    if (!token) throw new Error('Falta el token del servicio de alertas; inicia DashUSS desde su lanzador');
    const deliveries = new DeliveryStore(deliveryFile);
    return http.createServer((req, res) => {
        const reply = (status, data) => {
            res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
            res.end(JSON.stringify(data));
        };
        if (req.method !== 'POST' || req.url !== '/alerta') return reply(404, { error: 'No encontrado' });
        if (req.headers.host !== `127.0.0.1:${req.socket.localPort}` || req.headers.origin
            || req.headers['sec-fetch-site'] === 'cross-site'
            || req.headers['x-dashuss-token'] !== token) return reply(403, { error: 'Solicitud no autorizada' });
        if ((req.headers['content-type'] || '').split(';')[0].trim().toLowerCase() !== 'application/json')
            return reply(415, { error: 'Se requiere JSON' });
        const chunks = [];
        let bytes = 0;
        req.on('data', chunk => {
            bytes += chunk.length;
            if (bytes <= 64 * 1024) chunks.push(chunk);
        });
        req.on('error', () => { if (!res.destroyed) reply(400, { error: 'Solicitud interrumpida' }); });
        req.on('end', async () => {
            if (bytes > 64 * 1024) return reply(413, { error: 'Alerta demasiado grande' });
            let mensaje, id;
            try { ({ mensaje, id } = JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
            catch { return reply(400, { error: 'JSON inválido' }); }
            if (typeof mensaje !== 'string' || !mensaje.trim()) return reply(400, { error: 'Falta el campo mensaje' });
            if (id !== undefined && (typeof id !== 'string' || !/^[a-zA-Z0-9._:-]{1,160}$/.test(id))) return reply(400, { error: 'ID inválido' });
            if (!isConnected()) return reply(503, { error: 'WhatsApp se está reconectando' });
            try {
                const targets = await getTargets();
                const result = await deliveries.deliver(id || randomUUID(), mensaje, targets, send, logger);
                reply(result.ok ? 200 : 503, result);
            } catch (error) {
                logger.error(error);
                reply(500, { ok: false, error: 'No se pudo procesar la alerta' });
            }
        });
    });
}
