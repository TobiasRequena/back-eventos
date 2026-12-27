// node --test src/modules/eventos/services/eventoCerrado.test.js
const test = require('node:test');
const assert = require('node:assert/strict');
const { eventoEstaCerrado, eventoFinalizado } = require('./eventos.service');

const enHoras = (h) => new Date(Date.now() + h * 60 * 60 * 1000);

test('cerrar inscripciones no cierra la acreditación', () => {
  const evento = { inscripciones_cerradas: true, fecha_fin: enHoras(5) };
  assert.equal(eventoEstaCerrado(evento), true);
  assert.equal(eventoFinalizado(evento), false);
});

test('a las 2hs de terminado se cierran las dos cosas', () => {
  const reciente = { inscripciones_cerradas: false, fecha_fin: enHoras(-1) };
  const terminado = { inscripciones_cerradas: false, fecha_fin: enHoras(-3) };
  assert.equal(eventoEstaCerrado(reciente), false);
  assert.equal(eventoFinalizado(reciente), false);
  assert.equal(eventoEstaCerrado(terminado), true);
  assert.equal(eventoFinalizado(terminado), true);
});
