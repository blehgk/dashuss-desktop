import test from 'node:test';
import assert from 'node:assert/strict';
import { avisoRespuesta } from '../src/features/bot/reply-notice.js';

test('el aviso dice quién respondió, a quién y qué respondió', () => {
    const aviso = avisoRespuesta({ respondedor: 'Ana', destinatario: 'Cliente', id: 7, mensaje: 'Llega a las 15:00' });
    assert.match(aviso, /Ana respondió a Cliente \(7\)/);
    assert.match(aviso, /Llega a las 15:00/);
});
