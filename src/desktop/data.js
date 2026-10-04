import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec = promisify(execFile);

export async function prepareData(appRoot, dataDir) {
    await fs.mkdir(path.join(dataDir, 'core/config'), { recursive: true });
    await fs.mkdir(path.join(dataDir, 'core/storage'), { recursive: true });
    for (const [target, source] of [
        ['config/printers.json', 'config/printers.json'],
        ['storage/tv_config.json', 'storage/tv_config.json'],
        ['storage/users.json', 'storage/users.json'],
    ]) {
        const destination = path.join(dataDir, 'core', target);
        try { await fs.access(destination); continue; } catch {}
        let data;
        try { data = await fs.readFile(path.join(appRoot, 'src/core', source)); }
        catch (error) {
            if (source !== 'storage/users.json' || error.code !== 'ENOENT') throw error;
            data = Buffer.from('[]'); // Un equipo nuevo debe configurar sus propios operarios.
        }
        await fs.writeFile(destination, data, { flag: 'wx' });
    }
}

export async function findPython(appRoot, resourcesPath) {
    const candidates = [process.env.DASHUSS_PYTHON,
        resourcesPath && path.join(resourcesPath, 'python/python.exe'),
        path.join(appRoot, 'work/python/python.exe'),
        path.join(appRoot, process.platform === 'win32' ? '.venv/Scripts/python.exe' : '.venv/bin/python'),
        process.platform === 'win32' ? 'python' : 'python3',
    ].filter(Boolean);
    for (const command of candidates) {
        try {
            const { stdout } = await exec(command, ['-c', 'import sys; print(sys.executable)'],
                { timeout: 5000, windowsHide: true });
            if (stdout.trim()) return stdout.trim();
        } catch {}
    }
    return null;
}
