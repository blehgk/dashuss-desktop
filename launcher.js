import { spawn } from 'child_process';
import chalk from 'chalk';
import { MAX_RESTARTS, recentRestarts, restartDelay } from './src/core/restart-policy.js';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
const alertToken = randomUUID();

process.chdir(path.dirname(fileURLToPath(import.meta.url)));
let shuttingDown = false;
const restartTimers = new Set();

// ─── Configuración de servicios ───────────────────────────────────────────────

const MAX_REINICIOS = MAX_RESTARTS;

const SERVICIOS = {
    bot: {
        nombre: '🤖 WhatsApp Bot',
        cmd: process.execPath,
        args: ['src/features/bot/whatsapp.js'],
        color: chalk.green,
        stdio: 'inherit',
        estado: 'detenido',
        reinicios: [],
        proceso: null,
    },
    monitor: {
        nombre: '🖨️  Monitor Impresoras',
        cmd: process.platform === 'win32' ? '.venv\\Scripts\\python.exe' : '.venv/bin/python',
        args: ['src/features/monitor/monitor.py'],
        color: chalk.cyan,
        stdio: ['ignore', 'pipe', 'pipe'],
        estado: 'detenido',
        reinicios: [],
        proceso: null,
    },
    web: {
        nombre: '🌐 Web Panel',
        cmd: process.execPath,
        args: ['src/features/dashboard/server.js'],
        color: chalk.magenta,
        stdio: ['ignore', 'pipe', 'pipe'],
        estado: 'detenido',
        reinicios: [],
        proceso: null,
    },
};

// ─── UI de estado ─────────────────────────────────────────────────────────────

function mostrarEstado() {
    const filas = Object.values(SERVICIOS).map(s => {
        const icono =
            s.estado === 'corriendo' ? chalk.green('●') :
                s.estado === 'reiniciando' ? chalk.yellow('◌') :
                    s.estado === 'fallido' ? chalk.red('✕') :
                        chalk.gray('○');
        return `  ${icono}  ${s.color(s.nombre.padEnd(28))} ${chalk.gray(s.estado)}`;
    });

    console.log(chalk.bold.white('\n  ┌─ Servicios ─────────────────────────────┐'));
    filas.forEach(f => console.log(`  │ ${f}  │`));
    console.log(chalk.bold.white('  └─────────────────────────────────────────┘\n'));
}

function log(id, msg, nivel = 'info') {
    const s = SERVICIOS[id];
    const ts = new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
    const pre = s.color(`[${ts}][${s.nombre}]`);
    if (nivel === 'error') console.error(`${pre} ${chalk.red(msg)}`);
    else if (nivel === 'warn') console.warn(`${pre} ${chalk.yellow(msg)}`);
    else console.log(`${pre} ${msg}`);
}

// ─── Ciclo de vida de servicios ───────────────────────────────────────────────

function iniciarServicio(id) {
    if (shuttingDown) return;
    const s = SERVICIOS[id];
    const ahora = Date.now();

    // Limpiar reinicios fuera de la ventana de tiempo
    s.reinicios = recentRestarts(s.reinicios, ahora);

    if (s.reinicios.length >= MAX_REINICIOS) {
        s.estado = 'fallido';
        console.log(chalk.red.bold(
            `\n  ❌ [${s.nombre}] Alcanzó ${MAX_REINICIOS} reinicios en 10 min. Deshabilitado.\n`
        ));
        mostrarEstado();
        return;
    }

    s.estado = 'corriendo';
    s.reinicios.push(ahora);

    const proc = spawn(s.cmd, s.args, {
        stdio: s.stdio,
        shell: false,
        env: { ...process.env, DASHUSS_ALERT_TOKEN: alertToken, PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8' },
    });

    s.proceso = proc;

    // Captura de output para procesos en background
    if (s.stdio !== 'inherit') {
        proc.stdout?.on('data', chunk => {
            chunk.toString().split('\n').filter(Boolean).forEach(linea =>
                console.log(s.color(`  [${s.nombre}] `) + linea)
            );
        });
        proc.stderr?.on('data', chunk => {
            chunk.toString().split('\n').filter(Boolean).forEach(linea =>
                console.error(chalk.yellow(`  [${s.nombre}⚠] `) + linea)
            );
        });
    }

    proc.on('error', err => {
        log(id, `No se pudo iniciar: ${err.message}`, 'error');
        s.estado = 'error';
    });

    // close también se emite si el ejecutable no pudo iniciarse (error ENOENT).
    proc.on('close', (code, signal) => {
        s.proceso = null;
        if (shuttingDown) return;
        // Salida limpia (cierre voluntario del bot con `a close` o apagado 22:00)
        if (code === 0) {
            s.estado = 'detenido';
            log(id, `Salió limpiamente (código 0). No se reiniciará.`, 'warn');
            return;
        }

        // Crash o desconexión inesperada → reiniciar con backoff exponencial
        const espera = restartDelay(s.reinicios.length);
        s.estado = 'reiniciando';
        log(id, `Caído (${code ?? signal}). Reiniciando en ${espera / 1000}s...`, 'warn');
        mostrarEstado();
        const timer = setTimeout(() => {
            restartTimers.delete(timer);
            iniciarServicio(id);
        }, espera);
        restartTimers.add(timer);
    });

    log(id, `Iniciado — PID ${proc.pid}`);
}

// ─── Apagado limpio ───────────────────────────────────────────────────────────

function shutdown() {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const timer of restartTimers) clearTimeout(timer);
    restartTimers.clear();
    console.log(chalk.red.bold('\n\n  🛑 Apagando todos los servicios...\n'));
    for (const s of Object.values(SERVICIOS)) {
        if (s.proceso && !s.proceso.killed) {
            s.proceso.kill('SIGTERM');
            log(
                Object.keys(SERVICIOS).find(k => SERVICIOS[k] === s),
                'SIGTERM enviado'
            );
        }
    }
    setTimeout(() => process.exit(0), 2000);
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

// ─── Inicio ───────────────────────────────────────────────────────────────────

console.clear();

iniciarServicio('bot');
iniciarServicio('monitor');
iniciarServicio('web');

console.log(chalk.gray('  Ctrl+C para apagar el servicio\n'));

mostrarEstado();

