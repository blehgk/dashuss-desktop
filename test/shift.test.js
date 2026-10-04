import test from 'node:test';
import assert from 'node:assert/strict';
import { createShiftGuard, shiftDeadline, within } from '../src/features/bot/shift.js';

test('el turno vencido se corta al reanudar después de medianoche una sola vez', async () => {
    const start = new Date(2026, 9, 1, 21, 30);
    let clock = start.getTime();
    let cuts = 0;
    const guard = createShiftGuard({ end: shiftDeadline(start), now: () => clock, onEnd: async () => { cuts++; } });
    assert.equal(await guard.check(), true);
    clock = new Date(2026, 9, 2, 0, 30).getTime();
    assert.equal(await guard.check(), false);
    await Promise.all([guard.check(), guard.check()]);
    assert.equal(cuts, 1);
    const next = createShiftGuard({ end: shiftDeadline(new Date(clock)), now: () => clock, onEnd: async () => assert.fail() });
    assert.equal(await next.check(), true);
});

test('un aviso atascado no impide avanzar al cierre', async () => {
    let closed = false;
    const guard = createShiftGuard({ end: 0, onEnd: async () => {
        await within(() => new Promise(() => {}), 10);
        closed = true;
    } });
    await guard.check();
    assert.equal(closed, true);
});
