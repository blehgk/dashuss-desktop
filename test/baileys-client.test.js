import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { DisconnectReason } from 'baileys';
import { BaileysClient, normalizarJid } from '../src/features/bot/baileys-client.js';

async function fixture() {
    const sockets = [];
    const calls = [];
    let saves = 0;
    const client = new BaileysClient({ reconnectDelay: 1,
        loadAuth: async () => ({ state: { creds: {}, keys: {
            get: async () => ({}), set: async () => {},
        } }, saveCreds: async () => { saves++; } }),
        createSocket: options => {
            const socket = { ev: new EventEmitter(), options,
                sendMessage: async (jid, content) => { calls.push({ jid, content }); },
                sendPresenceUpdate: async (type, jid) => { calls.push({ type, jid }); },
                signalRepository: { lidMapping: { getPNForLID: async () => '56000000001@s.whatsapp.net' } },
                end: () => {},
            };
            sockets.push(socket);
            return socket;
        },
    });
    await client.initialize();
    sockets[0].ev.emit('connection.update', { connection: 'open' });
    return { client, sockets, calls, saves: () => saves };
}

function raw(overrides = {}) {
    return { key: { remoteJid: '56000000001@s.whatsapp.net', id: 'one', fromMe: false },
        message: { conversation: '!papel' }, messageTimestamp: 1234, ...overrides };
}

test('números, JIDs antiguos y dispositivos se normalizan', () => {
    assert.equal(normalizarJid('56000000001'), '56000000001@s.whatsapp.net');
    assert.equal(normalizarJid('56000000001@c.us'), '56000000001@s.whatsapp.net');
    assert.equal(normalizarJid('56000000001:2@s.whatsapp.net'), '56000000001@s.whatsapp.net');
    assert.equal(normalizarJid('123@lid'), '123@lid');
});

test('envío, escritura y reacciones conservan destino y clave original', async () => {
    const { client, calls } = await fixture();
    await client.sendMessage('56000000001@c.us', 'Alerta');
    const chat = await client.getChatById('56000000001');
    await chat.sendStateTyping();
    await chat.clearState();
    let incoming;
    client.on('message', message => { incoming = message; });
    const source = raw();
    await client.receiveMessage(source);
    await incoming.react('✅');
    assert.deepEqual(calls[0], { jid: '56000000001@s.whatsapp.net', content: { text: 'Alerta' } });
    assert.equal(calls[1].type, 'composing');
    assert.equal(calls[2].type, 'paused');
    assert.deepEqual(calls[3].content.react, { text: '✅', key: source.key });
    await client.destroy();
    await assert.rejects(client.sendMessage('56000000001', 'Alerta'), /no está conectado/);
});

test('mensajes envueltos, propios, históricos y duplicados', async () => {
    const { client, sockets } = await fixture();
    const received = [];
    client.on('message', message => received.push(message));
    const source = raw({ message: { ephemeralMessage: { message: {
        extendedTextMessage: { text: 'r 1 respuesta' },
    } } } });
    await client.receiveMessage(source);
    await client.receiveMessage(source);
    await client.receiveMessage(raw({ key: { remoteJid: '56000000001@s.whatsapp.net', id: 'own', fromMe: true } }));
    await client.receiveMessage(raw({ key: { remoteJid: 'status@broadcast', id: 'status' } }));
    sockets[0].ev.emit('messages.upsert', { type: 'append', messages: [raw({ key: { remoteJid: '56000000001@s.whatsapp.net', id: 'old' } })] });
    assert.equal(received.length, 1);
    assert.equal(received[0].body, 'r 1 respuesta');
    assert.equal(received[0].senderNumber, '56000000001');
    await client.destroy();
});

test('LID y grupos autorizan mediante el teléfono del remitente', async () => {
    const { client, sockets } = await fixture();
    const received = [];
    client.on('message', message => received.push(message));
    await client.receiveMessage(raw({ key: { remoteJid: '999@lid', remoteJidAlt: '56000000004@s.whatsapp.net', id: 'lid' } }));
    await client.receiveMessage(raw({ key: { remoteJid: '123@g.us', participant: '888@lid', id: 'group' } }));
    sockets[0].signalRepository.lidMapping.getPNForLID = async () => undefined;
    await client.receiveMessage(raw({ key: { remoteJid: '56000000004@lid', id: 'unknown' } }));
    assert.equal(received[0].from, '999@lid');
    assert.equal(received[0].senderNumber, '56000000004');
    assert.equal(received[1].from, '123@g.us');
    assert.equal(received[1].senderNumber, '56000000001');
    assert.equal(received[2].senderNumber, undefined);
    await client.destroy();
});

test('reinicio tras QR conserva credenciales y evita procesar sockets antiguos', async () => {
    const { client, sockets, saves } = await fixture();
    let ready = 0;
    let received = 0;
    client.on('ready', () => { ready++; });
    client.on('message', () => { received++; });
    sockets[0].ev.emit('creds.update', {});
    sockets[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: {
        error: { output: { statusCode: DisconnectReason.restartRequired } },
    } });
    assert.equal(client.connected, false);
    await new Promise(resolve => setTimeout(resolve, 25));
    assert.equal(sockets.length, 2);
    sockets[0].ev.emit('connection.update', { connection: 'open' });
    sockets[0].ev.emit('messages.upsert', { type: 'notify', messages: [raw()] });
    sockets[1].ev.emit('connection.update', { connection: 'open' });
    assert.equal(ready, 1);
    assert.equal(received, 0);
    await client.destroy();
    assert.equal(saves(), 1);
});

test('logout detiene reconexión y cierre local conserva la vinculación', async () => {
    const { client, sockets } = await fixture();
    let failure;
    client.on('auth_failure', reason => { failure = reason; });
    sockets[0].ev.emit('connection.update', { connection: 'close', lastDisconnect: {
        error: { output: { statusCode: DisconnectReason.loggedOut } },
    } });
    await new Promise(resolve => setTimeout(resolve, 15));
    assert.match(failure, /QR/);
    assert.equal(sockets.length, 1);
    assert.equal(client.stopped, true);
    await client.destroy();
});
