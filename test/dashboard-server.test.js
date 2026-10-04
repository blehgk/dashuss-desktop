import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createDashboardServer } from '../src/features/dashboard/server.js';

async function fixture(t) {
    const dir = await fs.mkdtemp(path.resolve('../dashboard-test-'));
    await fs.mkdir(path.join(dir, 'storage'));
    await fs.mkdir(path.join(dir, 'config'));
    const file = path.join(dir, 'storage/users.json');
    await fs.writeFile(file, '[]');
    const server = createDashboardServer({ coreDir: dir });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const url = `http://127.0.0.1:${server.address().port}`;
    t.after(async () => {
        await new Promise(resolve => server.close(resolve));
        assert.ok(dir.startsWith(path.resolve('../dashboard-test-')));
        await fs.rm(dir, { recursive: true });
    });
    const token = (await (await fetch(url + '/api/session')).json()).token;
    const headers = { 'Content-Type': 'application/json', 'X-DashUSS-Token': token };
    const post = (route, data) => fetch(url + route, { method: 'POST',
        headers, body: JSON.stringify(data) });
    return { dir, file, url, post, headers };
}

test('sin estado inicial responde un panel vacío y sin caché', async t => {
    const { url } = await fixture(t);
    const response = await fetch(url + '/api/datos');
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { ultima_actualizacion: null, impresoras: {} });
});

test('configuración inválida no reemplaza los datos existentes', async t => {
    const { post, file } = await fixture(t);
    assert.equal((await post('/api/operarios', [{ nombre: 'Ana', numero: 'abc' }])).status, 400);
    assert.equal(await fs.readFile(file, 'utf8'), '[]');
    assert.equal((await post('/api/tv-config', { theme: 'light', columns: 99, zoom: 'normal', show_stats: true })).status, 400);
});

test('guardados concurrentes y lectura conservan JSON válido', async t => {
    const { url, post, file } = await fixture(t);
    const responses = await Promise.all(Array.from({ length: 12 }, (_, i) =>
        post('/api/operarios', [{ nombre: `Operario ${i}`, numero: '56000000001', de_turno: true }])));
    assert.ok(responses.every(response => response.status === 200));
    const saved = JSON.parse(await fs.readFile(file, 'utf8'));
    assert.equal(saved.length, 1);
    const response = await fetch(url + '/api/operarios');
    assert.deepEqual(await response.json(), saved);
});

test('JSON roto, cuerpos grandes y métodos no admitidos responden errores', async t => {
    const { url, headers } = await fixture(t);
    assert.equal((await fetch(url + '/api/operarios', { method: 'POST', headers, body: '{' })).status, 400);
    assert.equal((await fetch(url + '/api/operarios', { method: 'POST', headers, body: 'x'.repeat(270000) })).status, 413);
    assert.equal((await fetch(url + '/api/datos', { method: 'POST' })).status, 405);
});


test('consulta solicita un ciclo real y el historial es de solo lectura', async t => {
    const { url, dir, headers } = await fixture(t);
    const response = await fetch(url + '/api/consultar', { method: 'POST', headers });
    assert.equal(response.status, 202);
    const request = await response.json();
    assert.equal(JSON.parse(await fs.readFile(path.join(dir, 'storage/monitor_refresh.json'), 'utf8')).id, request.id);
    assert.deepEqual(await (await fetch(url + '/api/alertas')).json(), {});
    assert.equal((await fetch(url + '/api/alertas', { method: 'POST', body: '{}' })).status, 405);
});


test('escrituras requieren origen local, tipo JSON y token de sesión', async t => {
    const { url, file, headers } = await fixture(t);
    const body = '[{"nombre":"Prueba","numero":"56000000005"}]';
    assert.equal((await fetch(url + '/api/operarios', { method: 'POST', body, headers: { ...headers, Origin: 'https://otra.invalid' } })).status, 403);
    assert.equal((await fetch(url + '/api/operarios', { method: 'POST', body, headers: { ...headers, 'Content-Type': 'text/plain' } })).status, 415);
    assert.equal((await fetch(url + '/api/operarios', { method: 'POST', body, headers: { 'Content-Type': 'application/json' } })).status, 403);
    assert.equal(await fs.readFile(file, 'utf8'), '[]');
    const page = await fetch(url);
    assert.match(page.headers.get('content-security-policy'), /script-src 'self'/);
    assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
});
