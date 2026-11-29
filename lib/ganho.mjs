// Mover para Ganho pede valor e modelo comprado (dá para pular, com aviso).
// Regras puras usadas em app/page.tsx (testadas em tests/ganho.test.mjs).
import {editarPerfil} from './perfil.mjs';

export const AVISO_GANHO = 'Sem isso o relatório de vendas fica incompleto.';

/** Pergunta só na entrada em Ganho (lead novo direto em Ganho também). @param {any} antes @param {any} depois */
export function precisaPerguntarGanho(antes, depois) {
  return depois?.stage === 'Ganho' && antes?.stage !== 'Ganho';
}

/** O que falta para o relatório de vendas: ['valor', 'modelo']. @param {any} lead */
export function faltaNoGanho(lead) {
  const falta = [];
  if (!(Number(lead?.value) > 0)) falta.push('valor');
  if (!String(lead?.profile?.bought ?? '').trim()) falta.push('modelo');
  return falta;
}

/** Texto do aviso quando falta algo ('' = completo). @param {any} lead */
export function avisoDoGanho(lead) {
  const falta = faltaNoGanho(lead);
  if (!falta.length) return '';
  return `${falta.length === 2 ? 'Faltam o valor e o modelo comprado' : falta[0] === 'valor' ? 'Falta o valor da venda' : 'Falta o modelo comprado'}. ${AVISO_GANHO}`;
}

/**
 * Aplica o que a pessoa preencheu na pergunta do Ganho. Vazio não apaga o que já havia.
 * @param {any} lead @param {{valor?: unknown, modelo?: unknown}} resposta
 */
export function aplicarGanho(lead, {valor, modelo} = {}) {
  let out = {...lead, stage: 'Ganho'};
  const bruto = String(valor ?? '').trim();
  // Campo numérico manda "12990.5"; digitado à mão pode vir "12.990,50".
  const v = /^\d+(\.\d+)?$/.test(bruto) ? Number(bruto) : Number(bruto.replace(/\./g, '').replace(',', '.'));
  if (bruto && Number.isFinite(v) && v >= 0) out.value = Math.round(v * 100) / 100;
  const m = String(modelo ?? '').trim();
  if (m) out = editarPerfil(out, 'bought', m.slice(0, 80));
  return out;
}
