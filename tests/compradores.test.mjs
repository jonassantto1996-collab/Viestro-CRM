import test from 'node:test';
import assert from 'node:assert/strict';
import {compradores, resumoCompradores, linhasCompradores, COLUNAS_COMPRADORES, csvPublicoMeta, telefoneMeta, cidadeMeta, intervaloDoPeriodo, celulasPerfil, COLUNAS_PERFIL} from '../lib/compradores.mjs';

const d = s => new Date(s).toISOString();
const LEADS = [
  {id: '1', name: 'Ana Maria Souza', phone: '+55 94 99208-0001', source: 'Anúncio Meta', stage: 'Ganho', value: 12990, created: d('2026-11-01T12:00:00Z'), won_at: d('2026-11-11T12:00:00Z'),
    profile: {city: 'Redenção', use: 'trabalho', payment: 'cartao', age: '26_35', bought: 'ZUB L70'}},
  {id: '2', name: 'João', phone: '94992080002', source: 'WhatsApp', stage: 'Ganho', value: 8000, created: d('2026-11-05T12:00:00Z'), won_at: d('2026-11-07T12:00:00Z'),
    profile: {city: 'redencao ', use: 'dia_a_dia', bought: 'X16'}},
  {id: '3', name: 'Sem Valor', phone: '', source: 'Anúncio Meta', stage: 'Ganho', value: 0, created: d('2026-10-01T12:00:00Z'), updated: d('2026-10-04T12:00:00Z')},
  {id: '4', name: 'Aberto', phone: '94992080004', source: 'Movee', stage: 'Em contato', value: 5000, created: d('2026-11-01T12:00:00Z')},
  {id: '5', name: 'Saiu', phone: '94992080005', source: 'Movee', stage: 'Ganho', value: 3000, created: d('2026-11-01T12:00:00Z'), won_at: d('2026-11-02T12:00:00Z'), marketing_opt_out: true},
  {id: '6', name: 'Ana M. Souza', phone: '5594992080001', source: 'Anúncio Meta', stage: 'Ganho', value: 1000, created: d('2026-11-20T12:00:00Z'), won_at: d('2026-11-21T12:00:00Z')},
];

test('compradores: só Ganho, filtrados pela data do Ganho', () => {
  assert.deepEqual(compradores(LEADS).map(l => l.id), ['1', '2', '3', '5', '6']);
  const nov = {inicio: Date.parse('2026-11-01T00:00:00Z'), fim: Date.parse('2026-11-30T23:59:59Z')};
  assert.deepEqual(compradores(LEADS, nov).map(l => l.id), ['1', '2', '5', '6']); // o 3 (sem won_at) vendeu em outubro
  const agora = new Date('2026-11-29T12:00:00Z');
  assert.equal(intervaloDoPeriodo('Todo o período', {}, agora).inicio, null);
  assert.equal(intervaloDoPeriodo('Últimos 30 dias', {}, agora).inicio, agora.getTime() - 30 * 86400000);
  const livre = intervaloDoPeriodo('Personalizado', {de: '2026-11-10', ate: ''}, agora);
  assert.ok(livre.inicio && livre.fim === null);
});

test('compradores: total, ticket médio, tempo até o Ganho e agrupamentos', () => {
  const r = resumoCompradores(compradores(LEADS));
  assert.equal(r.vendas, 5);
  assert.equal(r.total, 24990);
  assert.equal(r.ticket, 24990 / 4); // venda sem valor não puxa o ticket para baixo
  assert.equal(r.semValor, 1);
  assert.equal(r.semModelo, 3);
  assert.equal(r.tempoMedioDias, (10 + 2 + 1 + 1) / 4); // só vendas com data exata do Ganho
  assert.equal(r.tempoAproximado, false);
  assert.deepEqual(r.porOrigem[0], {label: 'Anúncio Meta', vendas: 3, total: 13990});
  // "Redenção" e "redencao " contam juntas
  assert.deepEqual(r.porCidade[0], {label: 'Redenção', vendas: 2, total: 20990});
  assert.equal(r.porCidade.at(-1).label, 'Não informado');
  assert.deepEqual(r.porModelo.map(m => m.label), ['ZUB L70', 'X16', 'Não informado']); // empate em vendas: maior total primeiro
  assert.deepEqual(r.porUso.map(m => m.label), ['Trabalho', 'Dia a dia / mercado', 'Não informado']);
  assert.equal(r.porPagamento[0].label, 'Cartão');
  assert.equal(r.porIdade[0].label, '26–35');
  // Só vendas antigas: tempo aproximado pela última atualização
  const antigo = resumoCompradores([LEADS[2]]);
  assert.equal(antigo.tempoMedioDias, 3);
  assert.equal(antigo.tempoAproximado, true);
  assert.equal(resumoCompradores([]).tempoMedioDias, null);
  // Importado sem data de venda (sem won_at nem updated): fora da média, não conta 0 dia
  assert.equal(resumoCompradores([{stage: 'Ganho', value: 0, created: d('2026-11-09T12:00:00Z')}]).tempoMedioDias, null);
});

test('exportar: planilha dos compradores e colunas do perfil na planilha de leads', () => {
  const linhas = linhasCompradores([LEADS[0]]);
  assert.equal(linhas[0].length, COLUNAS_COMPRADORES.length);
  const col = n => linhas[0][COLUNAS_COMPRADORES.indexOf(n)];
  assert.equal(col('Cidade'), 'Redenção');
  assert.equal(col('Uso'), 'Trabalho');
  assert.equal(col('Forma de pagamento'), 'Cartão');
  assert.equal(col('Modelo comprado'), 'ZUB L70');
  assert.equal(col('Valor'), 12990);
  assert.equal(col('Data do Ganho'), '11/11/2026');
  assert.equal(col('Dias até o Ganho'), 10);
  assert.deepEqual(COLUNAS_PERFIL, ['Cidade', 'Gênero', 'Faixa de idade', 'Uso', 'Forma de pagamento', 'Modelo de interesse', 'Modelo comprado']);
  assert.deepEqual(celulasPerfil({profile: {gender: 'feminino', age: 'ate_25', payment: 'troca'}}), ['', 'Feminino', 'Até 25', '', 'Troca', '', '']);
  assert.deepEqual(celulasPerfil({}), ['', '', '', '', '', '', '']);
});

test('exportar para a Meta: telefone com DDI, nome, cidade e valor; um por cliente; quem saiu fica de fora', () => {
  const m = csvPublicoMeta(compradores(LEADS));
  const linhas = m.texto.trim().split('\r\n');
  assert.equal(linhas[0], 'phone,fn,ln,ct,country,value');
  assert.equal(m.clientes, 2);
  assert.equal(m.semTelefone, 1);
  assert.equal(m.saiu, 1);
  // Ana comprou duas vezes (com e sem DDI no cadastro): uma linha, valores somados
  assert.equal(linhas[1], '5594992080001,ana,souza,redencao,br,13990.00');
  assert.equal(linhas[2], '5594992080002,joão,,redencao,br,8000.00');
  assert.equal(telefoneMeta('(94) 99208-0001'), '5594992080001');
  assert.equal(telefoneMeta('123'), '');
  assert.equal(cidadeMeta('São Félix do Xingu'), 'saofelixdoxingu');
  // Nome com vírgula ou fórmula não quebra o CSV
  const x = csvPublicoMeta([{name: '=cmd, "x"', phone: '94992080009', stage: 'Ganho', value: 1}]);
  assert.equal(x.texto.split('\r\n')[1], '5594992080009,cmd,x,,br,1.00');
});
