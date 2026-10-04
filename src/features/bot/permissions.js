import { readJson } from '../../core/json-store.js';
export async function isAuthorized(file, senderNumber) {
    if (!senderNumber) return false;
    const users = await readJson(file);
    return Array.isArray(users) && users.some(user => String(user.numero) === String(senderNumber));
}
