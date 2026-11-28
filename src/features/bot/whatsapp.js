import { BaileysClient, normalizarJid } from './baileys-client.js';
import qrcode from 'qrcode-terminal';
import chalk from 'chalk';
import fs from 'fs/promises';
import { writeFileSync, renameSync } from 'node:fs';
import { isAuthorized } from './permissions.js';
import { createShiftGuard, within } from './shift.js';
import { readJson, writeJson } from '../../core/json-store.js';
import { createAlertServer } from './alert-server.js';
import { avisoRespuesta } from './reply-notice.js';
import { execFile } from 'child_process';
import { promisify } from 'util';
import path from 'node:path';
import { fileURLToPath } from 'node:url';


const execFileAsync = promisify(execFile);

const COMANDO_RESPUESTA = 'r ';
const COMANDO_CIERRE    = 'a close';
const COMANDO_PAPEL     = '!papel';

// ─── Ruta al monitor (relativa al CWD = raíz del proyecto) ───────────────────
const APP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const CORE_DIR = process.env.DASHUSS_DATA_DIR
    ? path.join(process.env.DASHUSS_DATA_DIR, 'core') : path.join(APP_ROOT, 'src/core');
const CONTACTS_FILE = path.join(CORE_DIR, 'storage/relay_contacts.json');
const USERS_FILE = path.join(CORE_DIR, 'storage/users.json');
const MONITOR_SCRIPT = path.join(APP_ROOT, 'src/features/monitor/monitor.py');

function report(status, extra = {}) {
    const message = { type: 'whatsapp', status, ...extra };
    try {
        const file = path.join(CORE_DIR, 'storage/bot_status.json');
        writeFileSync(`${file}.tmp`, JSON.stringify({ status, updatedAt: Date.now() }));
        renameSync(`${file}.tmp`, file);
    } catch (error) { console.error('No se pudo guardar el estado de WhatsApp:', error.message); }
    if (process.parentPort) process.parentPort.postMessage(message);
    else if (process.send) process.send(message);
}


// ─── Cliente WhatsApp ─────────────────────────────────────────────────────────

const client = new BaileysClient({ authDir: process.env.DASHUSS_DATA_DIR
    ? path.join(process.env.DASHUSS_DATA_DIR, '.baileys_auth') : '.baileys_auth' });
let serviciosIniciados = false;
let shiftGuard;
let closing = false;

let botStartTime     = null;
const remitentes     = new Map();
let contadorRemitentes = 1;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function limpiarTerminal() {
    try { console.clear(); } catch (_) {}
}

async function cargarUsuarios() {
    try {
        let data;
        try {
            data = JSON.stringify(await readJson(USERS_FILE));
        } catch (err) {
            if (err.code === 'ENOENT') {
                console.log(chalk.yellow('\n[⚠️] src/core/storage/users.json no encontrado. Creando plantilla desde users.json.example...'));
                try {
                    const template = await fs.readFile(path.join(APP_ROOT, 'src/core/storage/users.json.example'), 'utf-8');
                    await fs.writeFile(USERS_FILE, template, 'utf-8');
                    data = template;
                    console.log(chalk.green('[✅] src/core/storage/users.json creado con éxito. Edítalo con los datos reales.\n'));
                } catch (copyErr) {
                    throw new Error('No se pudo copiar el archivo users.json.example: ' + copyErr.message);
                }
            } else {
                throw err;
            }
        }

        const usuarios = JSON.parse(data);

        if (!Array.isArray(usuarios))
            throw new Error('users.json no contiene un array válido');

        usuarios.forEach(u => {
            if (!u.nombre || typeof u.nombre !== 'string')
                throw new Error('Usuario inválido: falta nombre o no es string');
        });
    } catch (error) {
        console.error(chalk.red('Error al cargar usuarios:', error.message));
        throw error;
    }
}

async function obtenerDestinatariosActivos() {
    try {
        const lista = await readJson(USERS_FILE);
        if (!Array.isArray(lista)) return [];
        return lista
            .filter(u => u.de_turno && u.numero)
            .map(u => normalizarJid(u.numero));
    } catch (err) {
        console.error(chalk.red('Error al obtener destinatarios activos:', err.message));
        return [];
    }
}

async function obtenerNombreRemitente(idRemitente) {
    try {
        const contact = await client.getContactById(idRemitente);
        return contact.pushname || contact.number || 'Desconocido';
    } catch {
        return 'Desconocido';
    }
}

async function nombreOperario(numero) {
    try {
        const lista = await readJson(USERS_FILE);
        const operario = Array.isArray(lista) && lista.find(u => String(u.numero) === String(numero));
        if (operario?.nombre) return operario.nombre;
    } catch (error) {
        console.error(chalk.red('No se pudo leer el nombre del operario:', error.message));
    }
    return obtenerNombreRemitente(normalizarJid(numero));
}

async function avisarRespuestaEnviada({ respondedor, destinatario, id, mensaje, propio }) {
    const aviso = avisoRespuesta({ respondedor, destinatario, id, mensaje });
    for (const target of await obtenerDestinatariosActivos()) {
        if (target === propio) continue;
        try {
            await client.sendMessage(target, aviso);
        } catch (error) {
            console.error(chalk.red(`No se pudo avisar la respuesta a ${target}:`), error.message);
        }
    }
}

// ─── Manejadores de mensajes ──────────────────────────────────────────────────

async function handleIncomingMessage(message) {
    try {
        if (closing || !message.body?.trim()) return;

        const messageTime = message.timestamp * 1000;
        if (botStartTime && messageTime < botStartTime) return;


        if (message.fromMe) return;
        const command = message.body.trim().toLowerCase();
        if ((message.body.startsWith(COMANDO_RESPUESTA) || command === COMANDO_CIERRE || command.startsWith(COMANDO_PAPEL))
            && !await isAuthorized(USERS_FILE, message.senderNumber)) {
            await client.sendMessage(message.from, 'Este comando está disponible solo para operarios registrados.');
            return;
        }
        if (message.body.startsWith(COMANDO_RESPUESTA)) {
            await manejarComandoRespuesta(message);
            return;
        }
        if (message.body.trim().toLowerCase() === COMANDO_CIERRE) {
            await handleCloseCommand(message);
            return;
        }
        if (message.body.trim().toLowerCase().startsWith(COMANDO_PAPEL)) {
            await manejarComandoPapel(message);
            return;
        }

        if (message.fromMe) return;

        if (!remitentes.has(message.from))
            await registrarNuevoRemitente(message.from);

        const { numeroAsignado, nombre } = remitentes.get(message.from);
        console.log(chalk.blue(`\nMensaje de ${nombre} (${numeroAsignado}):\n${message.body}\n`));
        await reenviarMensaje(message, nombre, numeroAsignado);
    } catch (error) {
        const msg  = error?.message || '';
        console.error(chalk.red('Error procesando mensaje:'), { error: msg, from: message.from });
    }
}

async function handleCloseCommand(message) {
    const nombreRemitente  = await obtenerNombreRemitente(message.from);
    const numeroRemitente  = message.senderNumber;
    const esAutorizado     = await isAuthorized(USERS_FILE, numeroRemitente);

    if (!esAutorizado) {
        console.log(chalk.yellow(`Cierre no autorizado por ${nombreRemitente}`));
        await client.sendMessage(message.from, 'No tienes permisos para cerrar el bot.');
        return;
    }

    console.log(chalk.red(`\nCierre solicitado por ${nombreRemitente}.\n`));
    await client.sendMessage(message.from, 'Bot se está cerrando...');

    try {
        report('stopped');
        await client.destroy();
        process.exit(0);   // 0 = limpio, el launcher NO reinicia
    } catch (error) {
        console.error(chalk.red('Error al cerrar:', error.message));
        await client.sendMessage(message.from, 'Error al cerrar el bot.');
    }
}

async function manejarComandoRespuesta(message) {
    const partes = message.body.split(/\s+/);
    if (partes.length < 3) {
        await client.sendMessage(message.from, 'Formato: `r {número} {mensaje}`');
        return;
    }

    const numeroRemitente = parseInt(partes[1], 10);
    if (isNaN(numeroRemitente)) {
        await client.sendMessage(message.from, `"${partes[1]}" no es un ID válido.`);
        return;
    }

    const mensaje    = partes.slice(2).join(' ');
    const remitente  = [...remitentes.entries()].find(
        ([, { numeroAsignado }]) => numeroAsignado === numeroRemitente
    );

    if (remitente) {
        const [idRemitente, { nombre }] = remitente;
        await client.sendMessage(idRemitente, mensaje);
        console.log(chalk.green(`Respuesta a ${nombre} (${numeroRemitente}): ${mensaje}`));
        await avisarRespuestaEnviada({
            respondedor: await nombreOperario(message.senderNumber),
            destinatario: nombre,
            id: numeroRemitente,
            mensaje,
            propio: normalizarJid(message.senderNumber),
        });
        await message.react('✅');
    } else {
        await client.sendMessage(message.from, `No hay remitente con ID ${numeroRemitente}.`);
        await message.react('❌');
    }
}

let savingContacts = Promise.resolve();
async function guardarRemitentes() {
    const data = JSON.stringify([...remitentes]);
    savingContacts = savingContacts.catch(() => {}).then(async () => {
        await writeJson(CONTACTS_FILE, JSON.parse(data));
    });
    await savingContacts;
}
async function registrarNuevoRemitente(idRemitente) {
    const nombre = await obtenerNombreRemitente(idRemitente);
    remitentes.set(idRemitente, { numeroAsignado: contadorRemitentes++, nombre });
    await guardarRemitentes();
    console.log(chalk.yellow(`Nuevo remitente: ${nombre} (${remitentes.get(idRemitente).numeroAsignado})`));
}

async function reenviarMensaje(message, nombreRemitente, numeroAsignado) {
    const texto = message.body || '';
    const formattedMessage =
`📨 Mensaje reenviado 📨
--------------------------------------------
👤 : ${nombreRemitente} (${numeroAsignado})
--------------------------------------------
💬 Mensaje:
${texto}
--------------------------------------------`;

    const targets = await obtenerDestinatariosActivos();
    for (const targetNumber of targets) {
        try {
            if (!targetNumber?.endsWith('@s.whatsapp.net')) {
                console.warn(chalk.yellow(`Número inválido: ${targetNumber}`));
                continue;
            }
            await client.sendMessage(targetNumber, formattedMessage);
            console.log(chalk.green(`✅ Enviado a ${targetNumber}`));

        } catch (error) {
            const msg  = error?.message || '';
            console.error(chalk.red(`❌ Error al reenviar a ${targetNumber}:`), msg);
        }
    }
}

// ─── Comando !papel ───────────────────────────────────────────────────────────

function readingText(value, status) {
    if (typeof value === 'number') return `${value}%`;
    return ({ some: 'Queda suministro; cantidad desconocida', unsupported: 'Dato no compatible',
        no_response: 'Sin respuesta', error: 'Error de lectura', disabled: 'Desactivado' })[status] || 'Nivel desconocido';
}
function formatearEstadoImpresoras(estado) {
    const lineas = [];
    for (const [, data] of Object.entries(estado)) {
        const { nombre, promedio, detalle } = data;
        const emoji = promedio === null ? '❓' : promedio >= 50 ? '🟢' : promedio >= 20 ? '🟡' : '🔴';
        lineas.push(`🖨️ *${nombre}*`);
        if (promedio === null) {
            lineas.push(`  ${readingText(promedio, data.paper_status)}`);
        } else {
            lineas.push(`  ${emoji} Promedio: *${promedio}%*`);
            for (const { bandeja, pct } of detalle) {
                const b = pct >= 50 ? '🟢' : pct >= 20 ? '🟡' : '🔴';
                lineas.push(`  ${b} ${bandeja}: ${readingText(pct)}`);
            }
        }
        if (data.monitorear_toner !== false) lineas.push(`  Tóner: ${readingText(data.toner, data.toner_status)}`);
        lineas.push('');
    }
    return lineas.join('\n').trim();
}

async function manejarComandoPapel(message) {
    const partes = message.body.trim().split(/\s+/);
    const alias  = partes.slice(1).join(' ').toLowerCase() || null;

    console.log(chalk.magenta(`\n📄 !papel${alias ? ` → "${alias}"` : ' (todas)'}\n`));

    await message.react('⏳');

    try {
        const args = alias
            ? [MONITOR_SCRIPT, '--consulta', alias]
            : [MONITOR_SCRIPT, '--consulta'];

        const pythonCmd = process.env.DASHUSS_PYTHON || (process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python');
        const { stdout } = await execFileAsync(pythonCmd, args, { timeout: 30_000 });
        const resultado  = JSON.parse(stdout.trim());

        if (resultado.error) {
            await client.sendMessage(message.from, `❌ ${resultado.error}`);
            await message.react('❌');
            return;
        }
        if (Object.keys(resultado).length === 0) {
            await client.sendMessage(message.from, '❌ No se encontraron datos de impresoras.');
            await message.react('❌');
            return;
        }

        const hora     = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
        const respuesta =
`📋 *Estado de impresoras* — ${hora}
--------------------------------------------
${formatearEstadoImpresoras(resultado)}
--------------------------------------------
🟢 ≥50%  🟡 20-49%  🔴 <20%`;

        await client.sendMessage(message.from, respuesta);
        await message.react('✅');
        console.log(chalk.green('✅ Respuesta !papel enviada'));
    } catch (error) {
        console.error(chalk.red('❌ Error ejecutando monitor:', error.message));
        await client.sendMessage(message.from, '❌ Error al consultar las impresoras.');
        await message.react('❌');
    }
}

// ─── Servidor HTTP de alertas ─────────────────────────────────────────────────

function iniciarServidorAlertas() {
    const servidor = createAlertServer({
        token: process.env.DASHUSS_ALERT_TOKEN,
        isConnected: () => client.connected && !closing,
        deliveryFile: path.join(CORE_DIR, 'storage/alert_deliveries.json'),
        getTargets: obtenerDestinatariosActivos,
        send: async (numero, mensaje) => {
            await client.sendMessage(numero, mensaje);
            console.log(chalk.green(`✅ Alerta a ${numero}`));

        },
    });

    servidor.on('error', error => {
        report('error', { error: error.code === 'EADDRINUSE'
            ? 'El puerto de alertas está ocupado. Cierra el bot de consola u otra instancia.' : error.message });
        client.destroy().finally(() => process.exit(1));
    });
    servidor.listen(3001, '127.0.0.1', () => {
        console.log(chalk.cyan('🖨️  Servidor de alertas en http://127.0.0.1:3001'));
        console.log(chalk.magenta('🌐 Panel Web de Control en http://127.0.0.1:3000'));
        console.log(chalk.magenta('📺 Panel Web para TV en http://127.0.0.1:3000/tv\n'));
    });
}

// ─── Apagado automático 22:00 ─────────────────────────────────────────────────

function iniciarApagadoAutomatico() {
    shiftGuard = createShiftGuard({ onEnd: async () => {
        closing = true;
        report('shift_ended');
        console.log('22:00 — fin de turno. Cerrando WhatsApp.');
        try {
            await within(async () => {
                const targets = await obtenerDestinatariosActivos();
                await Promise.allSettled(targets.map(n => client.sendMessage(n,
                    '🌙 Bot apagado automáticamente. Hasta mañana.')));
            }, 3000);
        } catch (error) { console.error('No se pudo enviar la despedida:', error.message); }
        try { await within(() => client.destroy(), 2000); }
        finally { process.exit(0); }
    } });
    setInterval(() => shiftGuard.check().catch(error => {
        console.error('Error al finalizar el turno:', error.message);
        process.exit(0);
    }), 1000);
    return shiftGuard.check();
}

// ─── Bootstrap del cliente ────────────────────────────────────────────────────

async function startBot() {
    report('connecting');
    console.log(chalk.yellow('Iniciando bot WhatsApp...'));

    client.on('qr', qr => {
        report('qr', { qr });
        if (!process.parentPort && !process.send) qrcode.generate(qr, { small: true });
        console.log(chalk.blue('\nEscanea el QR para iniciar sesión.\n'));
    });

    client.on('ready', async () => {
        try {
            limpiarTerminal();
            // Mantener la referencia inicial durante reconexiones.
            botStartTime ??= Math.floor(Date.now() / 1000) * 1000;
            report('connected');
            console.log(chalk.green('Bot listo y conectado.'));
            const targets = await obtenerDestinatariosActivos();
            console.log(chalk.yellow(`Destinos activos: ${targets.join(', ') || 'Ninguno (configurar en panel web)'}\n`));
            if (!serviciosIniciados) {
                serviciosIniciados = true;
                iniciarServidorAlertas();
            }
        } catch (error) {
            console.error(chalk.red('Error al iniciar servicios:', error.message));
            process.exit(1);
        }
    });

    client.on('message', handleIncomingMessage);

    client.on('auth_failure', msg => {
        report('auth_failure', { error: msg });
        console.error(chalk.red('Error de autenticación:', msg));
        console.log(chalk.yellow(msg));
        client.destroy().finally(() => process.exit(0)); // Requiere intervención, no reinicios en bucle.
    });

    client.on('reconnecting', () => {
        report('reconnecting');
        console.log(chalk.yellow('WhatsApp desconectado. Reconectando...'));
    });

    client.on('client_error', error => {
        report('error', { error: error.message });
        console.error(chalk.red('Error de Baileys:', error.message));
        client.destroy().finally(() => process.exit(1));
    });

    if (await iniciarApagadoAutomatico()) await client.initialize();
}

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
    try {
        limpiarTerminal();
        await cargarUsuarios();
        try {
            for (const [id, contact] of await readJson(CONTACTS_FILE)) {
                remitentes.set(id, contact);
                contadorRemitentes = Math.max(contadorRemitentes, contact.numeroAsignado + 1);
            }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        


        const targets = await obtenerDestinatariosActivos();
        console.log(chalk.green(`Destinos activos iniciales: ${targets.join(', ') || 'Ninguno (configurar en panel web)'}\n`));
        await startBot();
    } catch (error) {
        report('error', { error: error.message });
        console.error(chalk.red('Error fatal:', error.message));
        process.exit(1);
    }
}

async function stopBot() {
    if (closing) return;
    closing = true;
    report('stopped');
    await client.destroy();
    process.exit(0);
}
if (process.parentPort) process.parentPort.on('message', ({ data }) => {
    if (data?.type === 'stop') stopBot().catch(() => process.exit(1));
    if (data?.type === 'check-shift') shiftGuard?.check().catch(() => process.exit(0));
});
process.on('message', data => {
    if (data?.type === 'stop') stopBot().catch(() => process.exit(1));
    if (data?.type === 'check-shift') shiftGuard?.check().catch(() => process.exit(0));
});
process.on('SIGTERM', () => stopBot().catch(() => process.exit(1)));
main();
