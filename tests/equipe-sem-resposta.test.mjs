import test from 'node:test';
import assert from 'node:assert/strict';
import {agenteValido, esperaDaEquipeValida, equipeNaConversa, montarPedido, AGENTE_PADRAO} from '../lib/agente.mjs';
import {deveCobrar, donoDoNumero} from '../lib/alerta-atendente.mjs';
import {messageContent} from '../lib/whatsapp.mjs';

const agora = new Date('2026-12-02T13:30:00Z');
const ha = s => new Date(agora.getTime() - s * 1000).toISOString();
const base = {...AGENTE_PADRAO, enabled: true, name: 'Ana', knowledge: 'Loja de motos elétricas em Tucumã, PA. Av. dos Estados, 216.', mode: 'automatico'};

test('tempo da equipe: ausente/0 desliga; 20 s a 1 h; outra coisa é recusada', () => {
  for (const v of [undefined, null, 0, 20, 45, 60, 3600]) assert.equal(esperaDaEquipeValida(v), true, String(v));
  for (const v of [10, 19, 3601, 45.5, '60', -1, true]) assert.equal(esperaDaEquipeValida(v), false, String(v));
  assert.equal(agenteValido({...base, team_timeout: 45}), true);
  assert.equal(agenteValido({...base, team_timeout: 5}), false);
});

test('equipe na conversa: falou nas últimas 12 h (celular ou CRM) ou passagem com prazo', () => {
  const cliente = {direction: 'inbound', source: 'api_inbound', at: ha(30)};
  assert.equal(equipeNaConversa([cliente], null, agora), false);
  assert.equal(equipeNaConversa([{direction: 'outbound', source: 'app_echo', at: ha(3600)}, cliente], null, agora), true);
  assert.equal(equipeNaConversa([{direction: 'outbound', source: 'crm', at: ha(3600)}, cliente], null, agora), true);
  assert.equal(equipeNaConversa([{direction: 'outbound', source: 'agent', at: ha(60)}, cliente], null, agora), false);
  assert.equal(equipeNaConversa([{direction: 'outbound', source: 'app_echo', at: ha(13 * 3600)}, cliente], null, agora), false);
  assert.equal(equipeNaConversa([cliente], {paused_until: new Date(agora.getTime() + 3600_000).toISOString()}, agora), true);
  assert.equal(equipeNaConversa([cliente], {paused_until: ha(60)}, agora), false);
  assert.equal(equipeNaConversa([cliente], {paused_until: 'infinity'}, agora), false); // pausa manual: o agente nem é chamado
});

test('pedido com a equipe demorando: instrução vai na mensagem do usuário, instruções do sistema iguais (cache)', () => {
  const mensagens = [{direction: 'outbound', source: 'app_echo', message_type: 'text', body: 'BOM DIA, COMO PODERIA LHE AJUDAR?', at: ha(120)},
    {direction: 'inbound', message_type: 'text', body: 'Qual é o endereço pfv', at: ha(60)}];
  const normal = montarPedido({empresa: 'Regtech', nicho: 'motos', agente: base, contato: 'Marilene', mensagens, agora, automatico: true});
  const cobrindo = montarPedido({empresa: 'Regtech', nicho: 'motos', agente: base, contato: 'Marilene', mensagens, agora, automatico: true, equipe: true});
  assert.equal(cobrindo.sistema, normal.sistema);
  assert.ok(cobrindo.usuario.includes('A equipe já está nesta conversa, mas não respondeu'));
  assert.ok(cobrindo.usuario.includes('o atendente já foi avisado'));
  assert.ok(!normal.usuario.includes('A equipe já está nesta conversa'));
});

test('dono do número e cobrança da equipe (no máximo a cada 30 min, só quando precisa dela)', () => {
  const agente = {number_owners: {'559492086088': 'Cleudo', '559493091715': 'Cleudo'}};
  assert.equal(donoDoNumero(agente, '+559492086088'), 'Cleudo');
  assert.equal(donoDoNumero(agente, '+5594000000000'), null);
  assert.equal(donoDoNumero({}, '+559492086088'), null);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: true, ultimoAlerta: null, agora}), true);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: true, ultimoAlerta: ha(10 * 60), agora}), false);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: true, ultimoAlerta: ha(31 * 60), agora}), true);
  assert.equal(deveCobrar({cobertura: false, precisaHumano: true, ultimoAlerta: null, agora}), false);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: false, ultimoAlerta: null, agora}), false); // endereço etc.: só responde
});

test('mensagem "unsupported" ganha texto que a equipe entende', () => {
  assert.equal(messageContent({type: 'unsupported'}).body, '[Mensagem que não abre aqui — veja no celular]');
  assert.equal(messageContent({type: 'poll'}).body, '[Mensagem do tipo poll]');
});

test('atendente reconhecido com e sem o 9 (cadastro com o 9, WhatsApp manda sem)', async () => {
  const {ehAtendente, variantesBR} = await import('../lib/alerta-atendente.mjs');
  const agente = {attendant_phones: {Cleudo: '5594988885653', Agna: '5594988881730'}};
  assert.equal(ehAtendente(agente, '559488885653'), true);
  assert.equal(ehAtendente(agente, '5594988885653'), true);
  assert.equal(ehAtendente({attendant_phones: {X: '559488885653'}}, '5594988885653'), true);
  assert.equal(ehAtendente(agente, '559488880000'), false);
  assert.equal(ehAtendente(agente, null), false);
  assert.deepEqual(variantesBR('5594988885653'), ['5594988885653', '559488885653']);
  assert.deepEqual(variantesBR('14155550100'), ['14155550100']);
});

test('equipe ativa: falou nos 10 min antes da última mensagem do cliente; aí não cobra', async () => {
  const {equipeAtiva} = await import('../lib/agente.mjs');
  const {deveCobrar} = await import('../lib/alerta-atendente.mjs');
  const cliente = {direction: 'inbound', at: ha(60)};
  assert.equal(equipeAtiva([{direction: 'outbound', source: 'app_echo', at: ha(240)}, cliente]), true);
  assert.equal(equipeAtiva([{direction: 'outbound', source: 'app_echo', at: ha(20 * 60)}, cliente]), false);
  assert.equal(equipeAtiva([{direction: 'outbound', source: 'agent', at: ha(120)}, cliente]), false);
  assert.equal(equipeAtiva([]), false);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: true, ultimoAlerta: null, equipeAtiva: true, agora}), false);
  assert.equal(deveCobrar({cobertura: true, precisaHumano: true, ultimoAlerta: null, equipeAtiva: false, agora}), true);
});
