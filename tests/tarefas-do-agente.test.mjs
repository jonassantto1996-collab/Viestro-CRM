import test from 'node:test';
import assert from 'node:assert/strict';
import {ehInterno, numerosInternosDoTexto, numerosInternosValidos, MAX_INTERNOS} from '../lib/alerta-atendente.mjs';
import {agenteValido, AGENTE_PADRAO} from '../lib/agente.mjs';

const base = {...AGENTE_PADRAO, enabled: true, name: 'Ana', knowledge: 'Loja de motos elétricas em Tucumã, PA. Av. dos Estados, 216.', mode: 'automatico'};

test('números internos: texto da tela vira lista limpa (com DDD, sem repetir)', () => {
  const r = numerosInternosDoTexto('(94) 99309-1715\n94 99208-6088\n\n+55 94 99309-1715');
  assert.deepEqual(r.lista, ['5594993091715', '5594992086088']);
  assert.deepEqual(r.erros, []);
  assert.deepEqual(numerosInternosDoTexto('123\n(94) 99208-6088').erros, ['123']);
  assert.deepEqual(numerosInternosDoTexto('').lista, []);
});

test('números internos: validação do bloco do agente', () => {
  assert.equal(numerosInternosValidos(undefined), true);
  assert.equal(numerosInternosValidos(['5594993091715']), true);
  assert.equal(numerosInternosValidos(['94993091715']), true); // 11 dígitos também é telefone válido
  assert.equal(numerosInternosValidos(['abc']), false);
  assert.equal(numerosInternosValidos(['5594993091715', '5594993091715']), false);
  assert.equal(numerosInternosValidos(Array.from({length: MAX_INTERNOS + 1}, (_, i) => '55949930917' + String(i).padStart(2, '0'))), false);
  assert.equal(agenteValido({...base, internal_phones: ['5594993091715']}), true);
  assert.equal(agenteValido({...base, internal_phones: '5594993091715'}), false);
});

test('número interno: loja (dono de número), lista e atendente, com e sem o 9; cliente não', () => {
  const agente = {attendant_phones: {Cleudo: '5594988885653'}, number_owners: {'5594992086088': 'Cleudo'}, internal_phones: ['5594993091715']};
  assert.equal(ehInterno(agente, '559492086088'), true);   // número da loja, chega sem o 9
  assert.equal(ehInterno(agente, '5594993091715'), true);  // outra loja, pela lista
  assert.equal(ehInterno(agente, '559488885653'), true);   // atendente sem o 9
  assert.equal(ehInterno(agente, '5594977770000'), false); // cliente
  assert.equal(ehInterno({}, '5594993091715'), false);
  assert.equal(ehInterno(agente, null), false);
});
