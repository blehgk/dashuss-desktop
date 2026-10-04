import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { readJson, writeJson } from '../src/core/json-store.js';

test('configuración corrupta recupera la última copia válida sin borrar datos', async t => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'dashuss-recovery-'));
    t.after(() => fs.rm(dir, { recursive: true }));
    const file = path.join(dir, 'users.json');
    await writeJson(file, [{ nombre: 'Operario', numero: '56000000005' }]);
    await writeJson(file, [{ nombre: 'Operario editado', numero: '56000000005' }]);
    await fs.writeFile(file, '{roto');
    const result = await readJson(file);
    assert.equal(result[0].nombre, 'Operario');
    assert.equal(JSON.parse(await fs.readFile(file, 'utf8'))[0].numero, '56000000005');
    assert.equal((await fs.readdir(dir)).some(name => name.endsWith('.recover')), false);
});
