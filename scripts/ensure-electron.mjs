import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const root=path.resolve(import.meta.dirname,'..');
try { await fs.access(path.join(root,'node_modules/electron/path.txt')); }
catch { await promisify(execFile)(process.execPath,[path.join(root,'node_modules/electron/install.js')],{cwd:root,windowsHide:true}); }
