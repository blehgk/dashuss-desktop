import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import vm from 'node:vm';

test('lecturas parciales y suministro sin porcentaje no se inventan como desconexión o 100%', async () => {
    const telemetry = await fs.readFile('src/features/dashboard/public/telemetry.js', 'utf8');
    const app = await fs.readFile('src/features/dashboard/public/app.js', 'utf8');
    const begin = app.indexOf('function parseToner(');
    const end = app.indexOf('\n}', begin) + 2;
    const context = vm.createContext({});
    vm.runInContext(telemetry + app.slice(begin, end), context);
    const health = vm.runInContext("printerHealth({ connected: true, promedio: 60, toner: null })", context);
    assert.equal(health.offline, false);
    assert.equal(health.label, 'Datos parciales');
    const toner = vm.runInContext("parseToner('SOME', 'some')", context);
    assert.equal(toner.pct, 0);
    assert.match(toner.text, /cantidad desconocida/);
    vm.runInContext('paperThreshold = 40', context);
    assert.equal(vm.runInContext('printerHealth({ connected: true, promedio: 30, toner: 80 }).attention', context), true);
});
