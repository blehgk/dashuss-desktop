import fs from 'node:fs/promises';
import { randomUUID } from 'node:crypto';

export async function readJson(file, onRecovery = message => console.warn(message)) {
    try { return JSON.parse(await fs.readFile(file, 'utf8')); }
    catch (original) {
        try {
            const data = JSON.parse(await fs.readFile(`${file}.bak`, 'utf8'));
            const temporary = `${file}.${randomUUID()}.recover`;
            try {
                await fs.writeFile(temporary, JSON.stringify(data), { flag: 'wx' });
                await fs.rename(temporary, file);
            } finally { await fs.unlink(temporary).catch(() => {}); }
            onRecovery(`Se recuperó una copia válida de ${file}`);
            return data;
        } catch { throw original; }
    }
}

// Los llamadores serializan escrituras del mismo archivo.
export async function writeJson(file, data) {
    const temporary = `${file}.${randomUUID()}.tmp`;
    try {
        try {
            const old = await readJson(file);
            const backup = `${temporary}.bak`;
            try {
                await fs.writeFile(backup, JSON.stringify(old), { flag: 'wx' });
                await fs.rename(backup, `${file}.bak`);
            } finally { await fs.unlink(backup).catch(() => {}); }
        } catch (error) { if (error.code !== 'ENOENT') throw error; }
        const handle = await fs.open(temporary, 'wx');
        try { await handle.writeFile(JSON.stringify(data, null, 2)); await handle.sync(); }
        finally { await handle.close(); }
        await fs.rename(temporary, file);
    } finally { await fs.unlink(temporary).catch(() => {}); }
}
