// El turno corta a las 22:00; el bot vuelve solo a las 07:30 de un día hábil con la app abierta.
export const BOT_START_HOUR = 7;
export const BOT_START_MINUTE = 30;

export function nextStartDelay(now = new Date()) {
    const next = new Date(now);
    next.setHours(BOT_START_HOUR, BOT_START_MINUTE, 0, 0);
    if (next <= now) next.setDate(next.getDate() + 1);
    while (next.getDay() === 0 || next.getDay() === 6) next.setDate(next.getDate() + 1);
    return next - now;
}
