import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { DesktopRuntime } from '../src/desktop/runtime.js';
import { prepareData } from '../src/desktop/data.js';

async function fixture(t, python = 'python') {
    const dir = await fs.mkdtemp(path.resolve('../desktop-test-'));
    const children = [];
    function child() {
        const process = new EventEmitter();
        process.postMessage = () => process.emit('exit', 0);
        process.kill = () => { process.emit('exit', 0); process.emit('close', 0); };
        children.push(process);
        return process;
    }
    const runtime = new DesktopRuntime({ appRoot: path.resolve('.'), dataDir: dir, python,
        createBot: child, createMonitor: child });
    t.after(async () => {
        await runtime.close();
        assert.ok(dir.startsWith(path.resolve('../desktop-test-')));
        await fs.rm(dir, { recursive: true });
    });
    return { runtime, dir, children };
}

test('QR se convierte en imagen local y se retira al conectar', async t => {
    const { runtime } = await fixture(t);
    await runtime.onBotMessage({ type: 'whatsapp', status: 'qr', qr: 'test-linking-token' });
    assert.match(runtime.snapshot().whatsapp.qr, /^data:image\/png;base64,/);
    assert.ok(runtime.snapshot().whatsapp.expiresAt > Date.now());
    await runtime.onBotMessage({ type: 'whatsapp', status: 'connected' });
    assert.equal(runtime.snapshot().whatsapp.qr, null);
});

test('conexión nueva invalida una conversión QR pendiente', async t => {
    const { runtime } = await fixture(t);
    const generating = runtime.onBotMessage({ type: 'whatsapp', status: 'qr', qr: 'stale-token' });
    await runtime.onBotMessage({ type: 'whatsapp', status: 'connected' });
    await generating;
    assert.equal(runtime.snapshot().whatsapp.status, 'connected');
    assert.equal(runtime.snapshot().whatsapp.qr, null);
});

test('start duplicado no abre dos bots y stop no programa reinicio', async t => {
    const { runtime, children } = await fixture(t);
    runtime.start('bot'); runtime.start('bot');
    assert.equal(children.length, 1);
    await runtime.stop('bot');
    assert.equal(runtime.snapshot().services.bot, 'stopped');
    assert.equal(runtime.timers.size, 0);
});

test('cierre cancela reinicios después de un fallo', async t => {
    const { runtime, children } = await fixture(t);
    runtime.start('bot');
    children[0].emit('exit', 1);
    assert.equal(runtime.snapshot().services.bot, 'restarting');
    await runtime.close();
    assert.equal(runtime.timers.size, 0);
    runtime.start('bot');
    assert.equal(children.length, 1);
});

test('vincular de nuevo conserva sesión anterior como copia', async t => {
    const { runtime, dir } = await fixture(t);
    await fs.mkdir(path.join(dir, '.baileys_auth'));
    await fs.writeFile(path.join(dir, '.baileys_auth/creds.json'), '{}');
    runtime.start('bot');
    await runtime.relink();
    const backup = (await fs.readdir(dir)).find(name => name.startsWith('.baileys_auth.backup-'));
    assert.ok(backup);
    assert.equal(await fs.readFile(path.join(dir, backup, 'creds.json'), 'utf8'), '{}');
    assert.equal(runtime.snapshot().whatsapp.status, 'connecting');
});

test('sin Python se informa monitor no disponible y no se inicia', async t => {
    const { runtime, children } = await fixture(t, null);
    runtime.start('monitor');
    assert.equal(runtime.snapshot().services.monitor, 'unavailable');
    assert.equal(children.length, 0);
});

test('datos persisten en el directorio de usuario sin sobrescribir configuración', async t => {
    const { dir } = await fixture(t);
    await prepareData(path.resolve('.'), dir);
    const users = path.join(dir, 'core/storage/users.json');
    assert.deepEqual(JSON.parse(await fs.readFile(users, 'utf8')), []);
    await fs.writeFile(users, '[{"nombre":"Prueba","numero":"56000000004"}]');
    await prepareData(path.resolve('.'), dir);
    assert.equal(JSON.parse(await fs.readFile(users, 'utf8'))[0].nombre, 'Prueba');
});


test('fin de turno permanece visible al salir y actividad tiene límite', async t => {
    const { runtime, children } = await fixture(t);
    runtime.start('bot');
    await runtime.onBotMessage({ type: 'whatsapp', status: 'shift_ended' });
    children[0].emit('exit', 0);
    assert.equal(runtime.snapshot().whatsapp.status, 'shift_ended');
    assert.equal(runtime.timers.size, 0);
    for (let i = 0; i < 200; i++) runtime.log('monitor', `Lectura ${i}`);
    assert.equal(runtime.snapshot().activity.length, 150);
    assert.equal(runtime.snapshot().activity[0].text, 'Lectura 50');
});
