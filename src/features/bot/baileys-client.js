import { EventEmitter } from 'node:events';
import makeWASocket, {
    DisconnectReason, jidNormalizedUser, normalizeMessageContent,
    makeCacheableSignalKeyStore, useMultiFileAuthState,
} from 'baileys';
import pino from 'pino';

export function normalizarJid(id) {
    const value = String(id).replace(/@c\.us$/, '@s.whatsapp.net');
    return jidNormalizedUser(value.includes('@') ? value : `${value}@s.whatsapp.net`);
}

// Conserva la interfaz del bot mientras Baileys maneja el transporte y la sesión.
export class BaileysClient extends EventEmitter {
    constructor({ authDir = '.baileys_auth', createSocket = makeWASocket,
        loadAuth = useMultiFileAuthState, reconnectDelay = 3000 } = {}) {
        super();
        this.authDir = authDir;
        this.createSocket = createSocket;
        this.loadAuth = loadAuth;
        this.reconnectDelay = reconnectDelay;
        this.logger = pino({ level: 'silent' });
        this.connected = false;
        this.stopped = false;
        this.contacts = new Map();
        this.messages = new Map();
        this.seen = new Map();
        this.saveQueue = Promise.resolve();
    }

    async initialize() {
        this.stopped = false;
        const { state, saveCreds } = await this.loadAuth(this.authDir);
        this.authState = state;
        this.saveCreds = saveCreds;
        await this.connect();
    }

    async connect() {
        if (this.stopped) return;
        const socket = this.createSocket({
            logger: this.logger,
            auth: { creds: this.authState.creds,
                keys: makeCacheableSignalKeyStore(this.authState.keys, this.logger) },
            markOnlineOnConnect: false,
            syncFullHistory: false,
            shouldSyncHistoryMessage: () => false,
            getMessage: async key => this.messages.get(this.messageKey(key)),
        });
        this.socket = socket;
        socket.ev.on('creds.update', () => {
            this.saveQueue = this.saveQueue.then(() => this.saveCreds())
                .catch(error => this.emit('client_error', error));
        });
        socket.ev.on('contacts.upsert', contacts => this.updateContacts(contacts));
        socket.ev.on('contacts.update', contacts => this.updateContacts(contacts));
        socket.ev.on('connection.update', update => {
            if (this.stopped || socket !== this.socket) return;
            if (update.qr) this.emit('qr', update.qr);
            if (update.connection === 'open') {
                this.connected = true;
                this.emit('ready');
            }
            if (update.connection === 'close') {
                this.connected = false;
                const code = update.lastDisconnect?.error?.output?.statusCode;
                if (code === DisconnectReason.loggedOut || code === DisconnectReason.badSession
                    || code === DisconnectReason.connectionReplaced) {
                    this.stopped = true;
                    this.emit('auth_failure', code === DisconnectReason.connectionReplaced
                        ? 'Otra conexión reemplazó esta sesión. Detén la otra instancia antes de reiniciar.'
                        : 'Sesión cerrada o inválida. Renombra .baileys_auth y vuelve a vincular por QR.');
                    return;
                }
                this.emit('reconnecting', code);
                clearTimeout(this.reconnectTimer);
                this.reconnectTimer = setTimeout(() => {
                    this.connect().catch(error => this.emit('client_error', error));
                }, code === DisconnectReason.restartRequired ? 0 : this.reconnectDelay);
            }
        });
        socket.ev.on('messages.upsert', ({ type, messages }) => {
            if (socket !== this.socket || this.stopped || type !== 'notify') return;
            for (const raw of messages) {
                this.receiveMessage(raw).catch(error => this.emit('client_error', error));
            }
        });
    }

    messageKey(key) {
        return `${key.remoteJid}:${key.id}`;
    }

    remember(map, key, value) {
        map.set(key, value);
        if (map.size > 1000) map.delete(map.keys().next().value);
    }

    updateContacts(contacts) {
        for (const contact of contacts) {
            for (const id of [contact.id, contact.lid, contact.phoneNumber].filter(Boolean)) {
                const jid = normalizarJid(id);
                this.contacts.set(jid, { ...this.contacts.get(jid), ...contact });
            }
        }
    }

    async phoneJid(id, alternate) {
        const jid = normalizarJid(id);
        if (jid.endsWith('@s.whatsapp.net')) return jid;
        if (!jid.endsWith('@lid')) return undefined;
        if (alternate?.endsWith('@s.whatsapp.net')) return normalizarJid(alternate);
        const contact = this.contacts.get(jid);
        if (contact?.phoneNumber) return normalizarJid(contact.phoneNumber);
        return this.socket.signalRepository?.lidMapping?.getPNForLID(jid);
    }

    async receiveMessage(raw) {
        const from = raw.key?.remoteJid;
        // WhatsApp-web.js no emitía mensajes propios en su evento `message`.
        if (!from || raw.key.fromMe || from === 'status@broadcast'
            || from.endsWith('@newsletter') || from.endsWith('@broadcast')) return;
        const content = normalizeMessageContent(raw.message);
        const body = content?.conversation || content?.extendedTextMessage?.text
            || content?.imageMessage?.caption || content?.videoMessage?.caption;
        if (!body) return;
        const key = this.messageKey(raw.key);
        if (this.seen.has(key)) return;
        this.remember(this.seen, key, true);
        this.remember(this.messages, key, raw.message);
        if (raw.pushName) this.contacts.set(normalizarJid(raw.key.participant || from), {
            ...this.contacts.get(normalizarJid(raw.key.participant || from)), notify: raw.pushName,
        });
        // Autorizar por identidad del remitente, nunca por el ID del grupo o un LID numérico.
        const sender = raw.key.participant || from;
        const alternate = raw.key.participant ? raw.key.participantAlt : raw.key.remoteJidAlt;
        const phone = await this.phoneJid(sender, alternate);
        const message = {
            from: normalizarJid(from), body, fromMe: false,
            timestamp: Number(raw.messageTimestamp),
            senderNumber: phone?.endsWith('@s.whatsapp.net') ? phone.split('@')[0] : undefined,
            react: emoji => this.react(from, raw.key, emoji),
        };
        this.emit('message', message);
    }

    requireSocket() {
        if (!this.connected || this.stopped) throw new Error('WhatsApp no está conectado');
        return this.socket;
    }

    async sendMessage(id, text) {
        const jid = normalizarJid(id);
        const sent = await this.requireSocket().sendMessage(jid, { text });
        if (sent?.key && sent.message) this.remember(this.messages, this.messageKey(sent.key), sent.message);
        return sent;
    }

    async react(id, key, text) {
        return this.requireSocket().sendMessage(normalizarJid(id), { react: { text, key } });
    }

    async getChatById(id) {
        const jid = normalizarJid(id);
        return {
            sendStateTyping: () => this.requireSocket().sendPresenceUpdate('composing', jid),
            clearState: () => this.requireSocket().sendPresenceUpdate('paused', jid),
        };
    }

    async getContactById(id) {
        const jid = normalizarJid(id);
        const contact = this.contacts.get(jid);
        return { pushname: contact?.notify || contact?.name,
            number: jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0] : undefined };
    }

    async destroy() {
        this.stopped = true;
        this.connected = false;
        clearTimeout(this.reconnectTimer);
        this.socket?.end(undefined); // Cierra el socket sin desvincular el dispositivo.
        await this.saveQueue;
    }
}
