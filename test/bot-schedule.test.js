import test from 'node:test';
import assert from 'node:assert/strict';
import { nextStartDelay } from '../src/core/bot-schedule.js';

test('espera hasta las 07:30 del mismo día si aún no ha llegado', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 26, 6, 0)), 90 * 60 * 1000);
});

test('tras el corte de las 22:00 espera al 07:30 del día siguiente', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 26, 22, 0)), 9.5 * 60 * 60 * 1000);
});

test('el viernes en la noche espera al lunes y no al sábado', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 27, 22, 0)), 57.5 * 60 * 60 * 1000);
});

test('un sábado o domingo abierto no arranca hasta el lunes', () => {
    assert.equal(nextStartDelay(new Date(2026, 10, 28, 10, 0)), 45.5 * 60 * 60 * 1000);
    assert.equal(nextStartDelay(new Date(2026, 10, 29, 10, 0)), 21.5 * 60 * 60 * 1000);
});
