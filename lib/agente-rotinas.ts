import 'server-only';
import {serviceClient} from '@/lib/supabase/server';
import {lerAgente, dentroDoExpediente, respondeSozinho} from '@/lib/agente.mjs';
import {sugerirResposta} from '@/lib/agente-ia';
import {lerConversa, memoriaDoCliente} from '@/lib/agente-runner';
import {fotosParaEnviar, fotosJaEnviadas} from '@/lib/fotos-agente.mjs';
import {instrucaoRetomada, horarioDeRetomar, dividirResposta, lembreteDaVisita, POS_VENDA, textoPosVenda} from '@/lib/agente-extra.mjs';

// Rotinas do agente que rodam no relógio do worker (a cada minuto): retomada em 24 h, lembrete de
// visita e pós-venda. Cada uma é ligada por empresa (settings.agent) e o banco revalida tudo antes de enviar.
type Db = ReturnType<typeof serviceClient>;
const hora = (agora = new Date()) => Number(new Intl.DateTimeFormat('en-GB', {timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23'}).format(agora));

async function empresa(db: Db, cache: Map<string, any>, id: string) {
  if (!cache.has(id)) {
    const {data} = await db.from('crm_companies').select('name,niche,settings').eq('id', id).single();
    cache.set(id, data);
  }
  return cache.get(id);
}

/** Retomada: o cliente parou de responder depois da nossa mensagem (3 h; depois 20 h). */
export async function rodarRetomadas() {
  if (!process.env.ANTHROPIC_API_KEY) return {retomadas: 0};
  const db = serviceClient();
  const {data, error} = await db.rpc('wa_agent_followup_candidates', {p_limit: 5});
  if (error) throw error;
  const cache = new Map<string, any>();
  let retomadas = 0, puladas = 0;
  for (const c of (data || []) as {conversation_id: string; company_id: string; last_inbound_at: string; step: 1 | 2; hours: number}[]) {
    try {
      const emp = await empresa(db, cache, c.company_id);
      const agente = lerAgente(emp?.settings);
      if (!emp || !agente.followup || !respondeSozinho(agente)) continue;
      if (!horarioDeRetomar(agente, new Date(), 'America/Sao_Paulo', dentroDoExpediente)) continue; // espera o horário bom
      const conversa = await lerConversa(db, c.company_id, c.conversation_id);
      const {ficha, lead} = await memoriaDoCliente(db, c.company_id, conversa.leadId);
      const etapas: string[] = Array.isArray(emp.settings?.stages) ? emp.settings.stages : [];
      const sugestao = await sugerirResposta({
        empresa: emp.name, nicho: emp.niche, agente, contato: conversa.contato, mensagens: conversa.mensagens, automatico: true,
        etapas, etapaAtual: lead?.stage || null, criterios: [], origem: conversa.origem, ficha,
        retomada: instrucaoRetomada(c.step, Number(c.hours) || 3),
      });
      if (sugestao.nao_enviar || sugestao.precisa_humano) {
        await db.rpc('wa_agent_followup_send', {p_conversation: c.conversation_id, p_inbound_at: c.last_inbound_at, p_step: c.step, p_text: ''});
        puladas++; continue;
      }
      const texto = dividirResposta(sugestao.resposta).join('\n\n');
      const {data: msg} = await db.rpc('wa_agent_followup_send', {p_conversation: c.conversation_id, p_inbound_at: c.last_inbound_at, p_step: c.step, p_text: texto});
      if (!msg) continue;
      retomadas++;
      for (const foto of fotosParaEnviar(sugestao.fotos, agente, fotosJaEnviadas(conversa.mensagens))) {
        await db.rpc('wa_agent_send_image', {p_conversation: c.conversation_id, p_inbound_at: c.last_inbound_at, p_url: foto.url, p_caption: foto.legenda});
      }
    } catch {
      console.error('[agente] retomada adiada', {conversa: c.conversation_id});
    }
  }
  if (retomadas || puladas) console.log(`[agente] retomadas=${retomadas} puladas=${puladas}`);
  return {retomadas, puladas};
}

/** Lembrete da visita de amanhã, entre 17h e 20h (texto fixo; só com a janela de 24 h aberta). */
export async function rodarLembretesDeVisita(agora = new Date()) {
  const h = hora(agora);
  if (h < 17 || h >= 20) return {lembretes: 0};
  const db = serviceClient();
  const {data, error} = await db.rpc('wa_visit_reminders_due', {p_limit: 20});
  if (error) throw error;
  let lembretes = 0;
  for (const v of (data || []) as {task_id: string; company_name: string; lead_name: string | null; visit: any}[]) {
    const visita = {data: String(v.visit?.date || ''), periodo: v.visit?.period || '', horario: v.visit?.time || ''};
    const {data: r} = await db.rpc('wa_visit_remind', {p_task: v.task_id, p_text: lembreteDaVisita(v.lead_name || '', v.company_name, visita, agora)});
    if (r === 'enviado') lembretes++;
  }
  return {lembretes};
}

/** Pós-venda (2, 7 e 30 dias depois do Ganho), entre 9h e 19h. */
export async function rodarPosVenda(agora = new Date()) {
  const h = hora(agora);
  if (h < 9 || h >= 19) return {posVenda: 0};
  const db = serviceClient();
  const {data, error} = await db.rpc('wa_post_sale_due', {p_limit: 20});
  if (error) throw error;
  let posVenda = 0;
  for (const p of (data || []) as {lead_id: string; step: string; conversation_id: string; lead_name: string | null; bought: string | null; review_url: string | null}[]) {
    const passo = POS_VENDA.find(x => x.passo === p.step);
    if (!passo) continue;
    const primeiro = String(p.lead_name || '').trim().split(/\s+/)[0] || 'tudo bem';
    const texto = textoPosVenda(p.step, {nome: p.lead_name || '', produto: p.bought || '', link: p.review_url || ''});
    const {data: r} = await db.rpc('wa_post_sale_send', {p_lead: p.lead_id, p_step: p.step, p_conversation: p.conversation_id,
      p_text: texto, p_template: passo.modelo, p_params: [primeiro]});
    if (r === 'texto' || r === 'modelo') posVenda++;
  }
  return {posVenda};
}
