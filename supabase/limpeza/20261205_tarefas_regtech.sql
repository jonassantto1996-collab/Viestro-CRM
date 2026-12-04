-- =====================================================================
-- Limpeza ÚNICA de tarefas da Regtech Motors (rodar uma vez, depois da migration
-- 20261205120000_tarefas_do_agente.sql). Não é migration: não rodar em outra empresa.
--
-- Passo 1 (só lê): mostra quantas tarefas serão fechadas.
-- Passo 2 (altera): grava os números internos no agente (com histórico) e conclui as tarefas:
--   a) "Primeiro contato" abertas (o agente já fez o primeiro contato);
--   b) tarefas abertas de leads de números internos (lojas e equipe);
--   c) "Atender ... (passado pelo agente)" em que a equipe já mandou mensagem depois da criação.
-- Nada é apagado: a tarefa fica concluída com done_by = 'limpeza' e o motivo.
-- =====================================================================

-- Passo 1 — contagem
with alvo as (select 'b8b64db5-69c3-46de-8357-10187c1532c2'::uuid id),
internos as (select crm_private.numeros_internos((select id from alvo)) || array['5594993091715','559493091715','5594992086088','559492086088'] tels),
leads_int as (
  select r.id from public.crm_records r, alvo, internos where r.company_id = alvo.id and r.kind = 'leads'
    and regexp_replace(coalesce(r.data->>'phone', ''), '\D', '', 'g') = any(internos.tels)
  union select k.crm_lead_id from public.wa_contacts k, alvo, internos where k.company_id = alvo.id and k.wa_id = any(internos.tels) and k.crm_lead_id is not null),
t as (
  select r.id, r.data, r.created_at,
    r.data->>'title' like 'Primeiro contato%' pc,
    (r.data->>'leadId') in (select id::text from leads_int) interna,
    r.data->>'source' = 'agent_handoff' and exists (
      select 1 from public.wa_messages m where m.company_id = r.company_id and m.direction = 'outbound' and m.source in ('crm','app_echo')
        and m.conversation_id::text = r.data->>'conversationId'
        and coalesce(m.provider_timestamp, m.created_at) > coalesce(crm_private.ts_ou_nulo(r.data->>'created'), r.created_at)) atendida
  from public.crm_records r, alvo where r.company_id = alvo.id and r.kind = 'tasks' and coalesce(r.data->>'done', 'false') <> 'true')
select count(*) filter (where pc) primeiro_contato, count(*) filter (where interna) numeros_internos,
       count(*) filter (where atendida) atender_ja_respondidas,
       count(*) filter (where pc or interna or atendida) total_a_fechar, count(*) abertas_hoje
from t;

-- Passo 2 — alteração (rodar numa transação só)
begin;
-- Números internos da Regtech no agente (os celulares da Agna e do Cleudo já contam pelo attendant_phones).
insert into crm_private.agent_versions (company_id, agent, note)
select id, settings->'agent', 'Antes de cadastrar os números internos (05/12)' from public.crm_companies where id = 'b8b64db5-69c3-46de-8357-10187c1532c2';
update public.crm_companies
   set settings = jsonb_set(settings, '{agent,internal_phones}', '["5594993091715","5594992086088"]'::jsonb)
 where id = 'b8b64db5-69c3-46de-8357-10187c1532c2';

with alvo as (select 'b8b64db5-69c3-46de-8357-10187c1532c2'::uuid id),
internos as (select crm_private.numeros_internos((select id from alvo)) tels),
leads_int as (
  select r.id from public.crm_records r, alvo, internos where r.company_id = alvo.id and r.kind = 'leads'
    and regexp_replace(coalesce(r.data->>'phone', ''), '\D', '', 'g') = any(internos.tels)
  union select k.crm_lead_id from public.wa_contacts k, alvo, internos where k.company_id = alvo.id and k.wa_id = any(internos.tels) and k.crm_lead_id is not null),
t as (
  select r.id,
    case when (r.data->>'leadId') in (select id::text from leads_int) then 'Número interno da empresa (não é cliente)'
         when r.data->>'title' like 'Primeiro contato%' then 'O agente de IA já fez o primeiro contato'
         else 'Atendente já respondeu o cliente no WhatsApp' end motivo
  from public.crm_records r, alvo where r.company_id = alvo.id and r.kind = 'tasks' and coalesce(r.data->>'done', 'false') <> 'true'
    and (r.data->>'title' like 'Primeiro contato%'
      or (r.data->>'leadId') in (select id::text from leads_int)
      or (r.data->>'source' = 'agent_handoff' and exists (
            select 1 from public.wa_messages m where m.company_id = r.company_id and m.direction = 'outbound' and m.source in ('crm','app_echo')
              and m.conversation_id::text = r.data->>'conversationId'
              and coalesce(m.provider_timestamp, m.created_at) > coalesce(crm_private.ts_ou_nulo(r.data->>'created'), r.created_at)))))
update public.crm_records r
   set data = r.data || jsonb_build_object('done', true, 'done_at', now(), 'done_by', 'limpeza', 'done_reason', t.motivo)
  from t where r.id = t.id;

insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id, metadata)
select 'b8b64db5-69c3-46de-8357-10187c1532c2', null, 'system', 'tasks.cleanup', 'company', 'b8b64db5-69c3-46de-8357-10187c1532c2',
       jsonb_build_object('fechadas', (select count(*) from public.crm_records where company_id = 'b8b64db5-69c3-46de-8357-10187c1532c2'
                                         and kind = 'tasks' and data->>'done_by' = 'limpeza'));
commit;
