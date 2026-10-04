import fs from 'node:fs/promises';
import path from 'node:path';
import { readJson, writeJson } from '../../core/json-store.js';

// Una sola cola serializa lectura, envío y confirmación de cada destinatario.
export class DeliveryStore {
    constructor(file) { this.file = file; this.queue = Promise.resolve(); this.memory = {}; }
    run(operation) {
        const job = this.queue.catch(() => {}).then(operation);
        this.queue = job;
        return job;
    }
    async load() {
        if (!this.file) return this.memory;
        try { return await readJson(this.file); }
        catch (error) { if (error.code === 'ENOENT') return {}; throw error; }
    }
    async save(data) {
        if (!this.file) { this.memory = data; return; }
        await fs.mkdir(path.dirname(this.file), { recursive: true });
        await writeJson(this.file, data);
    }
    deliver(id, message, targets, send, logger) {
        return this.run(async () => {
            const data = await this.load();
            const cutoff = Date.now() - 90 * 86400000;
            for (const [oldId, old] of Object.entries(data)) {
                if (old.completedAt && Date.parse(old.completedAt) < cutoff) delete data[oldId];
            }
            const entry = data[id] ||= { message, createdAt: new Date().toISOString(), delivered: [] };
            entry.targets = [...new Set(targets)];
            // El ID representa un episodio; nunca se cambia su mensaje durante un reintento.
            for (const target of [...new Set(targets)]) {
                if (entry.delivered.includes(target)) continue;
                await this.save(data);
                try { await send(target, entry.message); }
                catch (error) { logger.error(`Entrega pendiente: ${error.message}`); continue; }
                entry.delivered.push(target);
                entry.updatedAt = new Date().toISOString();
                // Si falla el guardado, detenerse antes de intentar otro destinatario.
                await this.save(data);
            }
            const unique = [...new Set(targets)];
            const delivered = unique.filter(target => entry.delivered.includes(target)).length;
            const ok = unique.length > 0 && delivered === unique.length;
            if (ok) entry.completedAt = new Date().toISOString();
            else delete entry.completedAt;
            await this.save(data);
            return { ok, entregados: delivered, destinatarios: unique.length };
        });
    }
}
