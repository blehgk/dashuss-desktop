import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import fs from 'node:fs/promises';
import vm from 'node:vm';
import { MAX_RESTARTS, recentRestarts, restartDelay } from '../src/core/restart-policy.js';

async function fixture() {
    const source = await fs.readFile('launcher.js', 'utf8');
    const timers = [];
    const children = [];
    const color = value => value;
    color.bold = color;
    const chalk = { green: color, cyan: color, magenta: color, gray: color, yellow: color,
        red: color, white: color, bold: { white: color, red: color } };
    const context = vm.createContext({ alertToken: 'isolated-test-token', MAX_RESTARTS, recentRestarts, restartDelay, chalk, console: { log() {}, error() {}, warn() {} },
        process: { execPath: 'node', platform: 'win32', env: {}, on() {}, exit() {} },
        spawn() {
            const child = new EventEmitter();
            Object.assign(child, { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 123,
                killed: false, kill() { this.killed = true; } });
            children.push(child);
            return child;
        },
        setTimeout(callback, delay) { const timer = { callback, delay, cancelled: false }; timers.push(timer); return timer; },
        clearTimeout(timer) { timer.cancelled = true; },
    });
    vm.runInContext(source.slice(source.indexOf('let shuttingDown'), source.indexOf('// ─── Inicio')), context);
    return { context, timers, children };
}

test('un error de arranque programa un nuevo intento', async () => {
    const { context, timers, children } = await fixture();
    vm.runInContext("iniciarServicio('monitor')", context);
    children[0].emit('error', new Error('ENOENT'));
    children[0].emit('close', -4058, null);
    assert.equal(timers.length, 1);
    timers[0].callback();
    assert.equal(children.length, 2);
});

test('apagado cancela reinicios pendientes y no relanza procesos', async () => {
    const { context, timers, children } = await fixture();
    vm.runInContext("iniciarServicio('monitor')", context);
    children[0].emit('close', 1, null);
    vm.runInContext('shutdown()', context);
    assert.equal(timers[0].cancelled, true);
    timers[0].callback();
    assert.equal(children.length, 1);
    vm.runInContext("iniciarServicio('web')", context);
    assert.equal(children.length, 1);
});

