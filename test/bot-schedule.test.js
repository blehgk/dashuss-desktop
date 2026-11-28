import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStartDelay } from '../src/core/bot-schedule.js';

test('espera hasta las 07:30 del mismo día si aún no ha llegado', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 28, 6, 0)), 90 * 60 * 1000);
});

test('tras el corte de las 22:00 espera al 07:30 del día siguiente', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 28, 22, 0)), 9.5 * 60 * 60 * 1000);
});
