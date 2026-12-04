// Alerta no WhatsApp do atendente quando o agente passa uma conversa para ele.
// Regras puras (testadas em tests/alerta-atendente.test.mjs). O envio sai do número da
// empresa com um modelo UTILITY aprovado pela Meta; sem modelo aprovado, nada é enviado.

export const ALERTA_MODELO = {name: 'alerta_atendimento', language: 'pt_BR'};
// Texto do modelo a cadastrar na Meta (categoria UTILITY):
export const ALERTA_TEXTO = 'Olá, {{1}}! Novo atendimento esperando você no CRM da Regtech: {{2}}. Abra o CRM para responder o cliente.';
export const ALERTA_EXEMPLO = ['Agna', '🔥 Lead quente — João (final 5653) (Pediu o preço à vista)'];

// Telefone do atendente: só dígitos, com DDI. Número brasileiro sem DDI (10 ou 11 dígitos) ganha o 55.
export function normalizarTelefone(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  if (!d) return '';
  return d.length === 10 || d.length === 11 ? '55' + d : d;
}
export function telefoneValido(t) {
  return typeof t === 'string' && /^[1-9]\d{9,14}$/.test(t);
}

// Mapa nome → telefone salvo em settings.agent.attendant_phones (opcional).
export function telefonesValidos(m) {
  if (m === undefined || m === null) return true;
  if (typeof m !== 'object' || Array.isArray(m)) return false;
  const entradas = Object.entries(m);
  if (entradas.length > 5) return false;
  return entradas.every(([nome, tel]) => nome.trim() && nome.length <= 40 && telefoneValido(tel));
}

export function telefoneDoAtendente(agente, nome) {
  const m = agente?.attendant_phones;
  if (!nome || !m || typeof m !== 'object') return null;
  const t = m[nome];
  return telefoneValido(t) ? t : null;
}

// A Meta recusa parâmetro com quebra de linha, tab ou mais de 4 espaços seguidos.
const limpar = (t, max) => String(t ?? '').replace(/[\r\n\t]+/g, ' ').replace(/ {2,}/g, ' ').trim().slice(0, max);

/** @param {{atendente:any, cliente:any, motivo?:any, quente?:boolean}} p */
export function textoDoAlerta({atendente, cliente, motivo = '', quente = false}) {
  const quem = limpar(cliente, 60) || 'cliente do WhatsApp';
  const porque = limpar(motivo, 120);
  return {
    nome: limpar(atendente, 40) || 'equipe',
    detalhe: `${quente ? '🔥 Lead quente — ' : ''}${quem}${porque ? ` (${porque})` : ''}`,
  };
}

/** Corpo do envio (payload do tipo "template", o mesmo formato da fila do WhatsApp). */
export function envioDoAlerta(p) {
  const {nome, detalhe} = textoDoAlerta(p);
  return {template: {name: ALERTA_MODELO.name, language: {code: ALERTA_MODELO.language},
    components: [{type: 'body', parameters: [{type: 'text', text: nome}, {type: 'text', text: detalhe}]}]}};
}

// Avisar de novo só quando a passagem é nova ou quando a conversa acabou de ficar quente.
/** @param {{antes: null | {hot?: boolean}, quente: boolean}} p */
export function deveAvisar({antes, quente}) {
  if (!antes) return true;
  return quente && antes.hot !== true;
}

// Conversa do próprio atendente (ele respondeu o alerta): o agente não responde.
export function ehAtendente(agente, waId) {
  const m = agente?.attendant_phones;
  if (!waId || !m || typeof m !== 'object') return false;
  // O WhatsApp pode mandar o número sem o 9 (ex.: cadastro 559499..., chega 559499...): compara as duas formas.
  const daConversa = variantesBR(String(waId).replace(/\D/g, ''));
  return Object.values(m).some(t => variantesBR(String(t ?? '').replace(/\D/g, '')).some(v => daConversa.includes(v)));
}

// Números internos da empresa (settings.agent.internal_phones): lista de telefones só com dígitos e DDI.
// A loja, a outra loja, o celular pessoal da equipe: não viram lead, não recebem remarketing e o agente não responde.
export const MAX_INTERNOS = 20;
export function numerosInternosValidos(l) {
  if (l === undefined || l === null) return true;
  return Array.isArray(l) && l.length <= MAX_INTERNOS && l.every(t => telefoneValido(t)) && new Set(l).size === l.length;
}
// Texto da tela (um por linha, com ou sem DDD/DDI e pontuação) → lista limpa; erros = linhas que não são telefone.
export function numerosInternosDoTexto(t) {
  const lista = [], erros = [];
  String(t ?? '').split(/[\n,;]+/).map(x => x.trim()).filter(Boolean).forEach((linha, i) => {
    const n = normalizarTelefone(linha);
    if (!telefoneValido(n)) erros.push(linha);
    else if (!lista.includes(n)) lista.push(n);
  });
  return {lista, erros};
}

// Número interno: atendente (com e sem o 9), dono de número (números da loja) ou a lista internal_phones.
// Mesma regra de crm_private.numeros_internos no banco (que também conta os números conectados).
export function ehInterno(agente, waId) {
  if (!waId) return false;
  if (ehAtendente(agente, waId)) return true;
  const daConversa = variantesBR(String(waId).replace(/\D/g, ''));
  const donos = agente?.number_owners && typeof agente.number_owners === 'object' ? Object.keys(agente.number_owners) : [];
  const lista = Array.isArray(agente?.internal_phones) ? agente.internal_phones : [];
  return [...donos, ...lista].some(t => variantesBR(String(t ?? '').replace(/\D/g, '')).some(v => daConversa.includes(v)));
}

/** Número brasileiro com e sem o 9 depois do DDD (mesma regra de crm_private.br_variantes no banco). */
export function variantesBR(d) {
  if (/^55\d{2}9\d{8}$/.test(d)) return [d, d.slice(0, 4) + d.slice(5)];
  if (/^55\d{2}\d{8}$/.test(d)) return [d, d.slice(0, 4) + '9' + d.slice(4)];
  return d ? [d] : [];
}

// "final 5653": para o atendente achar o cliente no celular mesmo sem o contato salvo.
/** @param {unknown} waId */
export function finalDoNumero(waId) {
  if (/[A-Za-z]/.test(String(waId ?? ''))) return ''; // telefone oculto (BSUID): não há final de número
  const d = String(waId ?? '').replace(/\D/g, '');
  return d.length >= 8 ? d.slice(-4) : '';
}
/** Nome do cliente com o final do número, ex.: "João (final 5653)". @param {unknown} nome @param {unknown} waId */
export function clienteComFinal(nome, waId) {
  const n = typeof nome === 'string' ? nome.trim() : '';
  const f = finalDoNumero(waId);
  if (!f) return n;
  return n ? `${n} (final ${f})` : `cliente do WhatsApp final ${f}`;
}

// Por qual número da empresa tentar enviar o alerta: primeiro o da conversa, depois os outros;
// só números conectados e com o modelo aprovado. (Ex.: um número bloqueado pela Meta para
// mensagens iniciadas pela empresa não impede o alerta: ele sai pelo outro.)
/** @param {{id:string, connection_status?:string}[]} contas @param {string|null} daConversa @param {Set<string>|string[]} aprovadas */
export function ordemDasContas(contas, daConversa, aprovadas) {
  const ok = new Set(aprovadas);
  const validas = (contas || []).filter(c => c && c.connection_status !== 'disconnected' && ok.has(c.id));
  return [...validas.filter(c => c.id === daConversa), ...validas.filter(c => c.id !== daConversa)].map(c => c.id);
}

/** Dono do número da loja em que a conversa chegou (settings.agent.number_owners {"5594...": "Nome"}). */
export function donoDoNumero(agente, telefoneDaConta) {
  const donos = agente?.number_owners;
  const d = String(telefoneDaConta ?? '').replace(/\D/g, '');
  if (!d || !donos || typeof donos !== 'object') return null;
  const nome = donos[d];
  return typeof nome === 'string' && nome.trim() ? nome.trim() : null;
}

/** Cobrar a equipe de novo: o agente cobriu uma conversa que precisa dela e ninguém foi avisado nos últimos 30 min. */
export function deveCobrar({cobertura, precisaHumano, ultimoAlerta, equipeAtiva = false, agora = new Date()}) {
  // Equipe falou na conversa há pouco: ela está atendendo (ex.: gravando áudio); não cobra.
  if (!cobertura || !precisaHumano || equipeAtiva) return false;
  const t = ultimoAlerta ? Date.parse(ultimoAlerta) : NaN;
  return !Number.isFinite(t) || agora.getTime() - t >= 30 * 60_000;
}
