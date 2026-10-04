import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DeliveryStore } from '../src/features/bot/delivery-store.js';
import { isAuthorized } from '../src/features/bot/permissions.js';

test('reiniciar después de entrega parcial conserva confirmaciones y serializa reintentos', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dashuss-delivery-'));
    t.after(() => fs.rm(dir, { recursive: true }));
    const file = path.join(dir, 'deliveries.json');
    const calls = [];
    const logger = { error() {} };
    const first = new DeliveryStore(file);
    const partial = await first.deliver('episode', 'Papel bajo', ['one', 'two'], async target => {
        calls.push(target);
        if (target === 'two') throw new Error('offline');
    }, logger);
    assert.equal(partial.ok, false);
    const restarted = new DeliveryStore(file);
    const send = async target => { calls.push(target); };
    const results = await Promise.all([
        restarted.deliver('episode', 'Otro texto', ['one', 'two'], send, logger),
        restarted.deliver('episode', 'Otro texto', ['one', 'two'], send, logger),
    ]);
    assert.ok(results.every(result => result.ok));
    assert.deepEqual(calls, ['one', 'two', 'two']);
    assert.equal(JSON.parse(await fs.readFile(file, 'utf8')).episode.message, 'Papel bajo');
});

test('permisos se vuelven a leer cuando se agrega o elimina un operario', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dashuss-permissions-'));
    t.after(() => fs.rm(dir, { recursive: true }));
    const file = path.join(dir, 'users.json');
    await fs.writeFile(file, '[{"numero":"56000000001"}]');
    assert.equal(await isAuthorized(file, '56000000001'), true);
    assert.equal(await isAuthorized(file, null), false);
    await fs.writeFile(file, '[]');
    assert.equal(await isAuthorized(file, '56000000001'), false);
});
