import fs from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const root = path.resolve(import.meta.dirname, '..');
if (process.platform !== 'win32') throw new Error('La distribución preparada es para Windows x64');
const version = '3.14.8';
const expected = '80292f0e640e373a54bf09f3b94a1472f976f24a10c5bed0d9622e4e44d67447';
const archive = path.join(root, 'work', `python-${version}-embeddable-amd64.zip`);
const target = path.join(root, 'work/python');
await fs.mkdir(path.dirname(archive), { recursive: true });
let bytes;
try { bytes = await fs.readFile(archive); } catch {}
if (!bytes || createHash('sha256').update(bytes).digest('hex') !== expected) {
    const response = await fetch(`https://www.python.org/ftp/python/${version}/python-${version}-embeddable-amd64.zip`);
    if (!response.ok) throw new Error(`No se pudo descargar Python: HTTP ${response.status}`);
    bytes = Buffer.from(await response.arrayBuffer());
    if (createHash('sha256').update(bytes).digest('hex') !== expected) throw new Error('La descarga de Python no coincide con su SHA-256 oficial');
    await fs.writeFile(archive, bytes);
}
await promisify(execFile)('powershell.exe', ['-NoProfile', '-Command',
    'Expand-Archive -LiteralPath $env:DASHUSS_PYTHON_ZIP -DestinationPath $env:DASHUSS_PYTHON_TARGET -Force'],
    { windowsHide: true, env: { ...process.env, DASHUSS_PYTHON_ZIP: archive, DASHUSS_PYTHON_TARGET: target } });
console.log(`Python ${version} preparado y verificado para la aplicación.`);
