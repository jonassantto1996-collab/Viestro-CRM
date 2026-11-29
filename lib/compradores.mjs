// Perfil dos compradores: só leads Ganho. Contas da tela, planilhas e o CSV de público da Meta.
// Regras puras (testadas em tests/compradores.test.mjs); a tela fica em components/buyer-profile.tsx.
import {CAMPOS_PERFIL, rotuloDoCampo} from './perfil.mjs';

const DIA = 86_400_000;
export const NAO_INFORMADO = 'Não informado';

/** Colunas do perfil para qualquer planilha de leads. */
export const COLUNAS_PERFIL = CAMPOS_PERFIL.map(c => c.label);
/** @param {any} lead */
export const celulasPerfil = lead => CAMPOS_PERFIL.map(c => rotuloDoCampo(c.key, lead?.profile?.[c.key]));

/** Data da venda: quando entrou em Ganho; leads antigos (antes do won_at) usam a última atualização. @param {any} l */
export function dataDaVenda(l) {
  const t = Date.parse(l?.won_at || l?.updated || l?.created || '');
  return Number.isFinite(t) ? t : null;
}

/** Leads Ganho dentro do período [inicio, fim] (ms; null = sem limite). @param {any[]} leads @param {{inicio?: number|null, fim?: number|null}} [p] */
export function compradores(leads, {inicio = null, fim = null} = {}) {
  return (leads || []).filter(l => {
    if (l?.stage !== 'Ganho') return false;
    const t = dataDaVenda(l);
    if (t === null) return inicio === null && fim === null;
    return (inicio === null || t >= inicio) && (fim === null || t <= fim);
  });
}

/** Período da tela → [inicio, fim] em ms. @param {string} periodo @param {{de?: string, ate?: string}} [livre] @param {Date} [agora] */
export function intervaloDoPeriodo(periodo, livre = {}, agora = new Date()) {
  const fim = agora.getTime();
  if (periodo === 'Últimos 30 dias') return {inicio: fim - 30 * DIA, fim};
  if (periodo === 'Últimos 90 dias') return {inicio: fim - 90 * DIA, fim};
  if (periodo === 'Este ano') return {inicio: new Date(agora.getFullYear(), 0, 1).getTime(), fim};
  if (periodo === 'Personalizado') {
    const de = Date.parse(`${livre.de || ''}T00:00:00`), ate = Date.parse(`${livre.ate || ''}T23:59:59.999`);
    return {inicio: Number.isFinite(de) ? de : null, fim: Number.isFinite(ate) ? ate : null};
  }
  return {inicio: null, fim: null};
}
export const PERIODOS = ['Últimos 30 dias', 'Últimos 90 dias', 'Este ano', 'Todo o período', 'Personalizado'];

// Junta "Redenção", "redencao " e "REDENÇÃO" na mesma linha (mostra a grafia mais usada).
const chave = (/** @type {string} */ s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();

// No empate, mostra a grafia mais caprichada (inicial maiúscula e acentos): "Redenção" em vez de "redencao".
const capricho = (/** @type {string} */ s) => (/^\p{Lu}/u.test(s) ? 2 : 0) + (/[^\x00-\x7f]/.test(s) ? 1 : 0);

/** Agrupa vendas por um rótulo: [{label, vendas, total}] da maior quantidade para a menor; "Não informado" por último. */
function agrupar(/** @type {any[]} */ vendas, /** @type {(l:any)=>string} */ rotulo) {
  const g = new Map();
  for (const l of vendas) {
    const r = (rotulo(l) || '').trim() || NAO_INFORMADO;
    const k = r === NAO_INFORMADO ? '' : chave(r);
    const it = g.get(k) || {label: r, vendas: 0, total: 0, grafias: new Map()};
    it.vendas++;
    it.total += Number(l.value) || 0;
    it.grafias.set(r, (it.grafias.get(r) || 0) + 1);
    g.set(k, it);
  }
  return [...g.entries()].map(([k, it]) => ({
    label: k === '' ? NAO_INFORMADO : [...it.grafias.entries()].sort((a, b) => b[1] - a[1] || capricho(b[0]) - capricho(a[0]) || a[0].localeCompare(b[0]))[0][0],
    vendas: it.vendas, total: it.total,
  })).sort((a, b) => Number(a.label === NAO_INFORMADO) - Number(b.label === NAO_INFORMADO) || b.vendas - a.vendas || b.total - a.total || a.label.localeCompare(b.label));
}

/** Modelo da venda: o comprado; se faltou, o de interesse não conta (fica "Não informado"). @param {any} l */
const modeloComprado = l => rotuloDoCampo('bought', l?.profile?.bought);

/** Resumo da tela. @param {any[]} vendas (já filtradas por compradores()) */
export function resumoCompradores(vendas) {
  const comValor = vendas.filter(l => Number(l.value) > 0);
  const total = comValor.reduce((s, l) => s + Number(l.value), 0);
  // Tempo do primeiro contato (criação do lead) até o Ganho; exato só quando há won_at.
  const tempos = vendas.map(l => {
    // Sem won_at nem updated não há data da venda: fica fora da média (senão contaria 0 dia).
    const ini = Date.parse(l.created || ''), fim = Date.parse(l.won_at || l.updated || '');
    return Number.isFinite(ini) && Number.isFinite(fim) && fim >= ini ? {dias: (fim - ini) / DIA, exato: !!l.won_at} : null;
  }).filter(Boolean);
  const exatos = tempos.filter(t => t.exato);
  const usados = exatos.length ? exatos : tempos;
  return {
    vendas: vendas.length,
    total,
    ticket: comValor.length ? total / comValor.length : 0,
    semValor: vendas.length - comValor.length,
    semModelo: vendas.filter(l => !modeloComprado(l)).length,
    tempoMedioDias: usados.length ? usados.reduce((s, t) => s + t.dias, 0) / usados.length : null,
    tempoAmostra: usados.length,
    tempoAproximado: !exatos.length && tempos.length > 0,
    porOrigem: agrupar(vendas, l => l.source),
    porCidade: agrupar(vendas, l => rotuloDoCampo('city', l?.profile?.city)),
    porUso: agrupar(vendas, l => rotuloDoCampo('use', l?.profile?.use)),
    porPagamento: agrupar(vendas, l => rotuloDoCampo('payment', l?.profile?.payment)),
    porIdade: agrupar(vendas, l => rotuloDoCampo('age', l?.profile?.age)),
    porModelo: agrupar(vendas, modeloComprado),
  };
}

const dataBr = (/** @type {number|null} */ t) => t === null ? '' : new Date(t).toISOString().slice(0, 10).split('-').reverse().join('/');

/** Planilha dos compradores (Exportar). */
export const COLUNAS_COMPRADORES = ['Nome', 'Telefone', 'Origem', 'Anúncio', ...COLUNAS_PERFIL, 'Valor', 'Primeiro contato', 'Data do Ganho', 'Dias até o Ganho', 'Responsável'];
/** @param {any[]} vendas */
export function linhasCompradores(vendas) {
  return vendas.map(l => {
    const ini = Date.parse(l.created || ''), fim = dataDaVenda(l);
    const dias = Number.isFinite(ini) && fim !== null && fim >= ini ? Math.round((fim - ini) / DIA) : '';
    return [l.name || '', l.phone || '', l.source || '', l.ad_name || '', ...celulasPerfil(l), Number(l.value) || 0,
      dataBr(Number.isFinite(ini) ? ini : null), dataBr(fim), dias, l.owner || ''];
  });
}

// ── Público personalizado da Meta ──────────────────────────────────────────────────────
// Lista de clientes (Gerenciador de Anúncios → Públicos → Público personalizado → Lista de clientes),
// com coluna de valor para o público semelhante baseado em valor. Formato pedido pela Meta: CSV com
// vírgula, cabeçalhos phone, fn, ln, ct, country, value; telefone só dígitos com DDI; minúsculas.
// Um comprador por telefone (compras somadas = valor do cliente); quem pediu para sair fica de fora.

/** Telefone para a Meta: só dígitos com DDI (Brasil sem DDI ganha 55). @param {unknown} t */
export function telefoneMeta(t) {
  const d = String(t ?? '').replace(/\D/g, '');
  if (/^[1-9]\d{9,10}$/.test(d)) return '55' + d; // DDD + número, sem DDI
  if (/^[1-9]\d{9,14}$/.test(d)) return d;
  return '';
}
const semAcento = (/** @type {string} */ s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '');
/** Cidade no padrão da Meta: minúsculas, só letras a-z, sem espaço nem acento. @param {unknown} c */
export const cidadeMeta = c => semAcento(String(c ?? '')).toLowerCase().replace(/[^a-z]/g, '');
/** Nome no padrão da Meta: minúsculas, sem pontuação. @param {unknown} n */
const nomeMeta = n => String(n ?? '').toLowerCase().replace(/[^\p{L}\s'-]/gu, ' ').replace(/\s+/g, ' ').trim();

const csv = (/** @type {string} */ v) => {
  const s = v.replace(/^[=+@-]+/, '');
  return /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
};

/** @param {any[]} vendas @returns {{texto: string, clientes: number, semTelefone: number, saiu: number}} */
export function csvPublicoMeta(vendas) {
  const porTelefone = new Map();
  let semTelefone = 0, saiu = 0;
  for (const l of vendas) {
    if (l?.marketing_opt_out === true || l?.marketing_opt_out === 'true') { saiu++; continue; }
    const phone = telefoneMeta(l?.phone);
    if (!phone) { semTelefone++; continue; }
    const it = porTelefone.get(phone) || {phone, nome: '', cidade: '', value: 0};
    if (!it.nome) it.nome = nomeMeta(l.name);
    if (!it.cidade) it.cidade = cidadeMeta(l?.profile?.city);
    it.value += Number(l.value) || 0;
    porTelefone.set(phone, it);
  }
  const linhas = [['phone', 'fn', 'ln', 'ct', 'country', 'value']];
  for (const it of porTelefone.values()) {
    const partes = it.nome.split(' ').filter(Boolean);
    linhas.push([it.phone, partes[0] || '', partes.length > 1 ? partes[partes.length - 1] : '', it.cidade, it.phone.startsWith('55') ? 'br' : '', it.value.toFixed(2)]);
  }
  return {texto: linhas.map(r => r.map(csv).join(',')).join('\r\n') + '\r\n', clientes: porTelefone.size, semTelefone, saiu};
}
