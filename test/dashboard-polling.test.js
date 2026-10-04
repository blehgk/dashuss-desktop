import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

for (const name of ['app.js', 'tv.js']) {
    test(`${name}: evita solicitudes solapadas y permite reintentar tras error`, async () => {
        const source = await fs.readFile(`src/features/dashboard/public/${name}`, 'utf8');
        const begin = source.indexOf('async function updateDashboard()');
        const end = name === 'app.js' ? source.indexOf('// ─── Pestaña: Gestión', begin) : source.indexOf('// Carga inicial', begin);
        const nodes = new Map();
        const node = () => ({ classList: { add() {}, remove() {} }, appendChild() {}, innerHTML: '', textContent: '' });
        const document = { getElementById(id) { if (!nodes.has(id)) nodes.set(id, node()); return nodes.get(id); }, createElement: node };
        let calls = 0;
        let release;
        const gate = new Promise(resolve => { release = resolve; });
        const context = vm.createContext({ document, console: { error() {} }, AbortSignal,
            apiFetch: async () => {
                calls++;
                await gate;
                throw new Error('network');
            },
        });
        vm.runInContext(`let dashboardUpdating = false; let activeTab = 'tab-monitoreo'; let viewMode = 'grid';
            const lastUpdateSpan = document.getElementById('last-update');
            const printersContainer = document.getElementById('printers-container');
            ${source.slice(begin, end)}`, context);
        const pending = vm.runInContext('updateDashboard()', context);
        const initialCalls = calls;
        await vm.runInContext('updateDashboard()', context);
        assert.equal(calls, initialCalls);
        release();
        await pending;
        context.apiFetch = async () => { calls++; throw new Error('network'); };
        await vm.runInContext('updateDashboard()', context);
        assert.ok(calls > initialCalls);
    });
}
