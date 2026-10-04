import test from 'node:test';
import assert from 'node:assert/strict';
import { createAlertServer } from '../src/features/bot/alert-server.js';

async function fixture(t, overrides = {}) {
    const server = createAlertServer({ isConnected: () => true, getTargets: async () => ['one', 'two'],
        token: 'isolated-test-token', send: async () => {}, logger: { error() {} }, ...overrides });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    return () => fetch(`http://127.0.0.1:${server.address().port}/alerta`, { method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-DashUSS-Token': 'isolated-test-token' }, body: JSON.stringify({ mensaje: 'Papel bajo' }) });
}

test('confirma solamente la entrega a todos los operarios', async t => {
    const post = await fixture(t);
    const response = await post();
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true, entregados: 2, destinatarios: 2 });
});

test('entrega parcial no confirma la alerta', async t => {
    const post = await fixture(t, { send: async number => { if (number === 'two') throw new Error('offline'); } });
    const response = await post();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { ok: false, entregados: 1, destinatarios: 2 });
});

test('sin operarios o sin conexión no confirma entrega', async t => {
    const emptyPost = await fixture(t, { getTargets: async () => [] });
    assert.equal((await emptyPost()).status, 503);
    const disconnectedPost = await fixture(t, { isConnected: () => false,
        send: async () => assert.fail('No debe enviar desconectado') });
    assert.equal((await disconnectedPost()).status, 503);
});

test('rechaza solicitudes web, token incorrecto y contenido no JSON sin enviar', async t => {
    let sent = 0;
    const server = createAlertServer({token: 'isolated-test-token', isConnected: () => true,
        getTargets: async () => ['one'], send: async () => { sent++; }});
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise(resolve => server.close(resolve)));
    const url = `http://127.0.0.1:${server.address().port}/alerta`;
    for (const [headers, expected] of [
        [{'Content-Type': 'text/plain', Origin: 'https://example.com'}, 403],
        [{'Content-Type': 'application/json', 'X-DashUSS-Token': 'wrong'}, 403],
        [{'Content-Type': 'application/json', 'X-DashUSS-Token': 'isolated-test-token', Origin: 'https://example.com'}, 403],
        [{'Content-Type': 'text/plain', 'X-DashUSS-Token': 'isolated-test-token'}, 415],
    ]) {
        const response = await fetch(url, {method: 'POST', headers, body: JSON.stringify({mensaje: 'Prueba'})});
        assert.equal(response.status, expected);
    }
    assert.equal(sent, 0);
    assert.throws(() => createAlertServer({}), /Falta el token/);
});
