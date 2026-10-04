export const MAX_RESTARTS = 5;
export const RESTART_WINDOW_MS = 10 * 60 * 1000;
export function recentRestarts(attempts, now = Date.now()) {
    return attempts.filter(time => now - time < RESTART_WINDOW_MS);
}
export function restartDelay(count) { return Math.min(1000 * 2 ** count, 30000); }
