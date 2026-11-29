import test from 'node:test';
import assert from 'node:assert/strict';
import {ferramentaPara, lerSugestao, montarPedido, FERRAMENTA} from '../lib/agente.mjs';
import {lerPerfilDoAgente, mudancasDoAgente, mesclarEdicaoDaEquipe, perfilValido, rotuloDoCampo, editarPerfil, PROPRIEDADE_PERFIL, CAMPOS_PERFIL} from '../lib/perfil.mjs';

const BASE = {enabled: true, name: 'Assistente', tone: 'descontraido', knowledge: 'x'.repeat(40), handoff: ''};
const agora = new Date('2026-11-29T15:00:00Z');
const pedido = automatico => montarPedido({empresa: 'Loja', nicho: 'Motos', agente: BASE, contato: 'Ana', agora, automatico, perfil: automatico,
  mensagens: [{direction: 'inbound', message_type: 'text', body: 'Oi', at: agora.toISOString()}]});

test('perfil: só no automático entra no prompt e na ferramenta (sugestão continua igual, com cache)', () => {
  assert.equal(ferramentaPara([], [], [], 0, false), FERRAMENTA);
  const f = ferramentaPara([], [], [], 0, true);
  assert.equal(f.input_schema.properties.perfil, PROPRIEDADE_PERFIL);
  assert.ok(!f.input_schema.required.includes('perfil'));
  assert.deepEqual(Object.keys(PROPRIEDADE_PERFIL.properties), ['cidade', 'genero', 'faixa_idade', 'uso', 'pagamento', 'modelo_interesse']);
  assert.ok(!('modelo_comprado' in PROPRIEDADE_PERFIL.properties)); // modelo comprado é só da equipe
  for (const k of ['genero', 'faixa_idade', 'uso', 'pagamento']) assert.equal(PROPRIEDADE_PERFIL.properties[k].enum[0], ''); // pode ficar vazio
  const auto = pedido(true), sug = pedido(false);
  assert.match(auto.sistema, /Perfil do comprador/);
  assert.match(auto.sistema, /Nunca chute/);
  assert.match(auto.sistema, /nunca peça CPF/);
  assert.doesNotMatch(sug.sistema, /Perfil do comprador/);
  // Instruções fixas (cache): o perfil não depende da conversa nem da hora.
  assert.equal(pedido(true).sistema, auto.sistema);
});

test('perfil: o agente preenche só o que foi dito; vazio, chute inválido e dado pessoal ficam de fora', () => {
  const s = lerSugestao({resposta: 'Show! Pra trabalhar a ZUB L70 vai bem.', precisa_humano: false, intencao: 'duvida',
    perfil: {cidade: ' Redenção ', genero: '', faixa_idade: '40', uso: 'trabalho', pagamento: 'pix', modelo_interesse: 'ZUB L70'}}, [], [], [], 0, true);
  assert.deepEqual(s.perfil, {city: 'Redenção', use: 'trabalho', interest: 'ZUB L70'});
  // Nada dito = perfil vazio (não grava nada)
  assert.deepEqual(lerSugestao({resposta: 'Oi!', precisa_humano: false, intencao: 'outro'}, [], [], [], 0, true).perfil, {});
  assert.deepEqual(lerPerfilDoAgente({cidade: '', genero: '', faixa_idade: '', uso: '', pagamento: '', modelo_interesse: ''}), {});
  // CPF, telefone, e-mail ou link nunca viram campo do perfil
  assert.deepEqual(lerPerfilDoAgente({cidade: '123.456.789-00', modelo_interesse: 'meu zap 94 99999-0000'}), {});
  assert.deepEqual(lerPerfilDoAgente({cidade: 'ana@exemplo.com', modelo_interesse: 'https://site/x'}), {});
  // Campo da equipe (comprado) e campos inventados são ignorados
  assert.deepEqual(lerPerfilDoAgente({modelo_comprado: 'X16', bought: 'X16', cpf: '12345678900', renda: '3000'}), {});
  // Fora do automático o campo nem aparece
  assert.equal('perfil' in lerSugestao({resposta: 'Oi', precisa_humano: false, intencao: 'outro', perfil: {cidade: 'Belém'}}), false);
});

test('perfil: o agente nunca sobrescreve o que a equipe preencheu e nunca apaga', () => {
  const lead = {profile: {city: 'Marabá', use: 'passeio'}, profile_by: {city: 'team', use: 'agent'}};
  assert.deepEqual(mudancasDoAgente(lead, {city: 'Redenção', use: 'trabalho', payment: 'cartao'}), {use: 'trabalho', payment: 'cartao'});
  assert.deepEqual(mudancasDoAgente(lead, {use: 'passeio'}), {}); // igual = nada a gravar
  assert.deepEqual(mudancasDoAgente({profile: {}, profile_by: {gender: 'team'}}, {gender: 'masculino'}), {}); // equipe apagou de propósito
  assert.deepEqual(mudancasDoAgente({}, {bought: 'X16'}), {});
});

test('perfil: edição da equipe aplica só os campos mexidos (tela velha não apaga o do agente)', () => {
  const noBanco = {profile: {city: 'Redenção', use: 'trabalho', interest: 'ZUB L70'}, profile_by: {city: 'agent', use: 'agent', interest: 'agent'}};
  const telaVelha = {profile: {city: 'Marabá'}}; // abriu antes do agente preencher uso e modelo
  assert.deepEqual(mesclarEdicaoDaEquipe(noBanco, telaVelha.profile, ['city', 'gender']), {
    profile: {city: 'Marabá', use: 'trabalho', interest: 'ZUB L70'},
    profile_by: {city: 'team', use: 'agent', interest: 'agent', gender: 'team'},
  });
  const e = editarPerfil(editarPerfil({name: 'A', profile: {city: 'X'}}, 'gender', 'feminino'), 'city', '');
  assert.deepEqual(e.profile, {gender: 'feminino'});
  assert.deepEqual(e.profile_touched.sort(), ['city', 'gender']);
});

test('perfil: validação e rótulos', () => {
  assert.deepEqual(perfilValido({city: '  Belém  do  Pará ', gender: 'x', age: '26_35', foo: 'bar', bought: 'X'.repeat(200)}),
    {city: 'Belém do Pará', age: '26_35', bought: 'X'.repeat(80)});
  assert.equal(rotuloDoCampo('age', 'mais_50'), 'Mais de 50');
  assert.equal(rotuloDoCampo('use', 'filho'), 'Para filho(a)');
  assert.equal(rotuloDoCampo('payment', 'invalido'), '');
  assert.deepEqual(CAMPOS_PERFIL.map(c => c.label), ['Cidade', 'Gênero', 'Faixa de idade', 'Uso', 'Forma de pagamento', 'Modelo de interesse', 'Modelo comprado']);
});
