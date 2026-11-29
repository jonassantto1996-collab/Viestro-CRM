import test from 'node:test';
import assert from 'node:assert/strict';
import {precisaPerguntarGanho, faltaNoGanho, avisoDoGanho, aplicarGanho, AVISO_GANHO} from '../lib/ganho.mjs';

test('Ganho: pergunta valor e modelo só na entrada em Ganho', () => {
  assert.equal(precisaPerguntarGanho({stage: 'Em contato'}, {stage: 'Ganho'}), true);
  assert.equal(precisaPerguntarGanho({stage: 'Ganho'}, {stage: 'Ganho'}), false); // já era Ganho: editar não pergunta de novo
  assert.equal(precisaPerguntarGanho({stage: 'Ganho'}, {stage: 'Perdido'}), false);
  assert.equal(precisaPerguntarGanho(null, {stage: 'Ganho'}), true);
});

test('Ganho: aplica valor e modelo comprado; pular mantém o que havia e mostra o aviso', () => {
  const lead = {id: 'l1', name: 'Ana', stage: 'Em contato', value: 0, profile: {interest: 'ZUB L70'}};
  const ok = aplicarGanho(lead, {valor: '12990.5', modelo: ' ZUB L70 '});
  assert.equal(ok.stage, 'Ganho');
  assert.equal(ok.value, 12990.5);
  assert.equal(ok.profile.bought, 'ZUB L70');
  assert.deepEqual(ok.profile_touched, ['bought']); // o banco grava como da equipe
  assert.equal(avisoDoGanho(ok), '');
  assert.equal(aplicarGanho(lead, {valor: '12.990,00'}).value, 12990);

  const pulou = aplicarGanho(lead, {});
  assert.equal(pulou.stage, 'Ganho');
  assert.equal(pulou.value, 0);
  assert.deepEqual(faltaNoGanho(pulou), ['valor', 'modelo']);
  assert.equal(avisoDoGanho(pulou), `Faltam o valor e o modelo comprado. ${AVISO_GANHO}`);
  assert.equal(AVISO_GANHO, 'Sem isso o relatório de vendas fica incompleto.');
  assert.match(avisoDoGanho(aplicarGanho(lead, {valor: '5000'})), /^Falta o modelo comprado/);
  assert.match(avisoDoGanho(aplicarGanho(lead, {modelo: 'X16'})), /^Falta o valor da venda/);
  // Valor já preenchido antes continua; campo vazio não apaga
  assert.equal(aplicarGanho({...lead, value: 8000}, {valor: ''}).value, 8000);
  assert.equal(aplicarGanho({...lead, value: 8000}, {valor: 'abc'}).value, 8000);
});
