// Perfil do comprador no lead (vale para todas as empresas; todos os campos opcionais).
// Fica em lead.profile; quem preencheu cada campo fica em lead.profile_by ('team' ou 'agent').
// Regras: o agente só preenche o que o cliente disse e nunca mexe no que a equipe preencheu à mão
// (o banco confere de novo em wa_agent_profile e crm_private.save).

export const GENEROS = {feminino: 'Feminino', masculino: 'Masculino', outro: 'Outro'};
export const FAIXAS_IDADE = {ate_25: 'Até 25', '26_35': '26–35', '36_50': '36–50', mais_50: 'Mais de 50'};
export const USOS = {trabalho: 'Trabalho', dia_a_dia: 'Dia a dia / mercado', passeio: 'Passeio', filho: 'Para filho(a)', pais: 'Para pai/mãe', outro: 'Outro'};
export const PAGAMENTOS = {a_vista: 'À vista', cartao: 'Cartão', financiamento: 'Financiamento', troca: 'Troca', outro: 'Outro'};

/** Campos do perfil: chave no lead → rótulo, opções (vazio = texto livre) e se o agente pode preencher. */
export const CAMPOS_PERFIL = [
  {key: 'city', label: 'Cidade', opcoes: null, agente: 'cidade'},
  {key: 'gender', label: 'Gênero', opcoes: GENEROS, agente: 'genero'},
  {key: 'age', label: 'Faixa de idade', opcoes: FAIXAS_IDADE, agente: 'faixa_idade'},
  {key: 'use', label: 'Uso', opcoes: USOS, agente: 'uso'},
  {key: 'payment', label: 'Forma de pagamento', opcoes: PAGAMENTOS, agente: 'pagamento'},
  {key: 'interest', label: 'Modelo de interesse', opcoes: null, agente: 'modelo_interesse'},
  {key: 'bought', label: 'Modelo comprado', opcoes: null, agente: null}, // só a equipe (no Ganho)
];
export const CHAVES_PERFIL = CAMPOS_PERFIL.map(c => c.key);
export const MAX_TEXTO_PERFIL = 80;

// Texto livre curto, sem dado pessoal: recusa o que parece CPF/telefone/cartão (6+ dígitos seguidos), e-mail ou link.
/** @param {unknown} v */
function textoLivre(v) {
  if (typeof v !== 'string') return '';
  const t = v.replace(/[\u0000-\u001f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXTO_PERFIL);
  if (!t || /\d[\d.\-\s]{5,}\d/.test(t) || /@|https?:|www\./i.test(t)) return '';
  return t;
}

/** Normaliza um valor de um campo do perfil ('' = não informado). @param {string} chave @param {unknown} v */
export function valorDoCampo(chave, v) {
  const campo = CAMPOS_PERFIL.find(c => c.key === chave);
  if (!campo) return '';
  if (campo.opcoes) return typeof v === 'string' && Object.hasOwn(campo.opcoes, v) ? v : '';
  return textoLivre(v);
}

/** Perfil limpo: só campos conhecidos e válidos; vazios saem. @param {unknown} p */
export function perfilValido(p) {
  const o = p && typeof p === 'object' && !Array.isArray(p) ? /** @type {Record<string, unknown>} */ (p) : {};
  return Object.fromEntries(CHAVES_PERFIL.map(k => [k, valorDoCampo(k, o[k])]).filter(([, v]) => v));
}

/** Rótulo para tela e planilha. @param {string} chave @param {unknown} v */
export function rotuloDoCampo(chave, v) {
  const campo = CAMPOS_PERFIL.find(c => c.key === chave);
  const valor = valorDoCampo(chave, v);
  if (!campo || !valor) return '';
  return campo.opcoes ? campo.opcoes[valor] : valor;
}

// ── Agente ─────────────────────────────────────────────────────────────────────────────
// O agente devolve "perfil" na mesma chamada da resposta (sem chamada extra). Só o automático grava.

const opcoes = (/** @type {Record<string,string>} */ o) => ['', ...Object.keys(o)];
export const PROPRIEDADE_PERFIL = {
  type: 'object',
  additionalProperties: false,
  description: 'Perfil do comprador: preencha SÓ o que o cliente disse com todas as letras nesta conversa. O resto fica vazio ("").',
  properties: {
    cidade: {type: 'string', description: 'Cidade onde o cliente mora ou quer receber, se ele disse. Só o nome da cidade.'},
    genero: {type: 'string', enum: opcoes(GENEROS), description: 'Só se o cliente disse o próprio gênero. Nunca deduza pelo nome, foto ou jeito de escrever.'},
    faixa_idade: {type: 'string', enum: opcoes(FAIXAS_IDADE), description: 'Só se o cliente disse a própria idade: ate_25, 26_35, 36_50 ou mais_50.'},
    uso: {type: 'string', enum: opcoes(USOS), description: 'Para que o cliente disse que vai usar: trabalho, dia_a_dia (dia a dia/mercado), passeio, filho (para filho ou filha), pais (para pai ou mãe), outro.'},
    pagamento: {type: 'string', enum: opcoes(PAGAMENTOS), description: 'Forma de pagamento que o cliente disse que quer: a_vista, cartao, financiamento, troca, outro.'},
    modelo_interesse: {type: 'string', description: 'Modelo ou produto que o cliente disse que quer, com o nome como está na base.'},
  },
};

export const INSTRUCOES_PERFIL = `Perfil do comprador (campo "perfil", em TODA resposta): devolva tudo o que o cliente já disse em qualquer ponto da conversa, não só na última mensagem: cidade, gênero e faixa de idade dele, para que vai usar (trabalho, dia a dia, passeio, para filho, para pai/mãe), forma de pagamento que quer e modelo de interesse. Ex.: se ele disse "é pra trabalhar", uso = trabalho; se perguntou pela ZUB L70 e disse que gostou, modelo_interesse = ZUB L70. O que ele nunca disse fica vazio (""). Nunca chute: não deduza gênero pelo nome, pela foto ou pelo jeito de escrever, nem idade pela conversa. Nunca pergunte isso como formulário e nunca peça CPF, RG, renda, endereço completo ou outro dado pessoal para preencher o perfil.`;

/** Lê o "perfil" que o agente devolveu (só valores válidos; vazio = não disse). @param {unknown} p */
export function lerPerfilDoAgente(p) {
  const o = p && typeof p === 'object' && !Array.isArray(p) ? /** @type {Record<string, unknown>} */ (p) : {};
  const out = {};
  for (const c of CAMPOS_PERFIL) {
    if (!c.agente) continue;
    const v = valorDoCampo(c.key, o[c.agente]);
    if (v) out[c.key] = v;
  }
  return out;
}

/**
 * O que o agente pode gravar agora: campo vazio ou que o próprio agente preencheu antes; nunca o da equipe,
 * nunca apaga e nunca o "modelo comprado". (Mesma regra do banco, em wa_agent_profile.)
 * @param {{profile?: any, profile_by?: any}} lead @param {Record<string,string>} perfil
 */
export function mudancasDoAgente(lead, perfil) {
  const atual = perfilValido(lead?.profile);
  const por = lead?.profile_by && typeof lead.profile_by === 'object' ? lead.profile_by : {};
  const out = {};
  for (const [k, v] of Object.entries(perfil || {})) {
    const campo = CAMPOS_PERFIL.find(c => c.key === k);
    if (!campo?.agente || !valorDoCampo(k, v)) continue;
    if (por[k] === 'team') continue;
    if (atual[k] === v) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Edição da equipe (tela do lead): parte do perfil que está no banco e aplica só os campos que a pessoa
 * mexeu (`tocados`), marcando-os como da equipe. Assim uma tela aberta há tempo não apaga o que o agente
 * preencheu depois. (Mesma regra do banco, em crm_private.save.)
 * @param {{profile?: any, profile_by?: any}|null} antes @param {any} perfilNovo @param {string[]} tocados
 */
export function mesclarEdicaoDaEquipe(antes, perfilNovo, tocados) {
  const profile = perfilValido(antes?.profile);
  const por = {...(antes?.profile_by && typeof antes.profile_by === 'object' ? antes.profile_by : {})};
  const novo = perfilNovo && typeof perfilNovo === 'object' ? perfilNovo : {};
  for (const k of new Set(tocados || [])) {
    if (!CHAVES_PERFIL.includes(k)) continue;
    const v = valorDoCampo(k, novo[k]);
    if (v) profile[k] = v; else delete profile[k];
    por[k] = 'team';
  }
  return {profile, profile_by: Object.fromEntries(Object.entries(por).filter(([k, v]) => CHAVES_PERFIL.includes(k) && (v === 'team' || v === 'agent')))};
}

/** Edição pela tela: muda um campo e anota em `profile_touched` (o banco só aplica os campos tocados). @param {any} lead @param {string} chave @param {string} valor */
export function editarPerfil(lead, chave, valor) {
  const tocados = new Set(Array.isArray(lead?.profile_touched) ? lead.profile_touched : []);
  tocados.add(chave);
  const profile = {...(lead?.profile || {})};
  if (valor) profile[chave] = valor; else delete profile[chave];
  return {...lead, profile, profile_touched: [...tocados]};
}
