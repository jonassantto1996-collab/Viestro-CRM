-- Melhorias do agente (02/12/2026). Tudo desligado por padrão: o superadmin liga por empresa em
-- settings.agent (followup, after_hours, post_sale). O banco continua decidindo se envia.
--  1. Mensagens em partes (até 3, com pausa de digitação)            → wa_agent_send_part
--  2. Retomada em 24 h quando o cliente para de responder            → wa_agent_followup_*
--  3. Visita/test-drive vira tarefa + lembrete na véspera           → wa_agent_schedule_visit, wa_visit_*
--  4. Pós-venda (chegada, avaliação, indicação)                      → wa_post_sale_*
--  5. Lacunas: cada passagem para a equipe fica registrada          → crm_private.agent_handoffs
--  6. Agente volta a atender com a loja fechada (opcional)           → wa_agent_candidates/wa_agent_send
--  7. Remarketing medido em vendas                                  → crm_remarketing_results

-- ── Horário da loja no banco (mesma regra de dentroDoExpediente em lib/agente.mjs) ─────────
create function crm_private.loja_aberta(a jsonb, p_at timestamptz) returns boolean
language sql immutable set search_path = '' as $$
  select extract(isodow from (p_at at time zone 'America/Sao_Paulo'))::int <= case when a->>'office_days' = 'seg-sab' then 6 else 5 end
     and to_char(p_at at time zone 'America/Sao_Paulo', 'HH24:MI') >= coalesce(a->>'office_start', '08:00')
     and to_char(p_at at time zone 'America/Sao_Paulo', 'HH24:MI') <  coalesce(a->>'office_end', '18:00')
$$;
-- Equipe ausente: a empresa ligou "voltar a atender com a loja fechada" e a loja está fechada agora.
create function crm_private.equipe_ausente(a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select coalesce((a->>'after_hours')::boolean, false) and coalesce((a->>'store_hours')::boolean, false)
     and not crm_private.loja_aberta(a, now())
$$;
-- A equipe respondeu há pouco: o agente fica quieto (12 h). Com a equipe ausente, basta 30 min sem resposta dela.
create function crm_private.equipe_falou(p_conversation uuid, a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.wa_messages m where m.conversation_id = p_conversation and m.direction = 'outbound'
                 and m.source in ('crm','app_echo')
                 and coalesce(m.provider_timestamp, m.created_at) > now() - case when crm_private.equipe_ausente(a) then interval '30 minutes' else interval '12 hours' end)
$$;
-- Pausa do agente na conversa. Com a equipe ausente, a passagem (24 h) não segura o agente; a pausa manual (sem prazo) sempre segura.
create function crm_private.agente_pausado(p_until timestamptz, a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select p_until is not null and p_until > now() and not (crm_private.equipe_ausente(a) and p_until <> 'infinity'::timestamptz)
$$;
revoke all on function crm_private.loja_aberta(jsonb, timestamptz), crm_private.equipe_ausente(jsonb),
  crm_private.equipe_falou(uuid, jsonb), crm_private.agente_pausado(timestamptz, jsonb) from public, anon, authenticated;

-- ── 6. Candidatas e envio: iguais a antes, com as duas regras acima ─────────────────────
create or replace function public.wa_agent_candidates(p_quiet_seconds int default 10, p_limit int default 10)
returns table (conversation_id uuid, company_id uuid, last_inbound_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select c.id, c.company_id, c.last_inbound_at
  from public.wa_conversations c
  join public.crm_companies co on co.id = c.company_id
  left join public.wa_agent_state s on s.conversation_id = c.id
  where co.settings->'agent'->>'enabled' = 'true'
    and co.settings->'agent'->>'mode' = 'automatico'
    and c.last_inbound_at is not null
    and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
    and c.last_inbound_at between now() - interval '15 minutes' and now() - make_interval(secs => greatest(0, least(p_quiet_seconds, 60)))
    and c.service_window_expires_at > now()
    and not crm_private.agente_pausado(s.paused_until, co.settings->'agent')
    and (s.last_answered_inbound_at is null or s.last_answered_inbound_at <> c.last_inbound_at)
    and not coalesce(s.thinking_until > now() and s.thinking_inbound_at >= c.last_inbound_at, false)
    and not crm_private.equipe_falou(c.id, co.settings->'agent')
  order by c.last_inbound_at
  limit greatest(1, least(p_limit, 50));
$$;

create or replace function public.wa_agent_send(p_conversation uuid, p_inbound_at timestamptz, p_text text,
                                     p_handoff boolean, p_reason text, p_max_per_day int)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.wa_conversations%rowtype;
  s public.wa_agent_state%rowtype;
  v_msg uuid;
  v_text text := trim(coalesce(p_text, ''));
  v_day date := (now() at time zone 'America/Sao_Paulo')::date;
  v_max int := greatest(1, least(coalesce(p_max_per_day, 10), 50));
  v_agente jsonb;
begin
  select * into c from public.wa_conversations where id = p_conversation for update;
  if not found then return null; end if;
  if c.last_inbound_at is distinct from p_inbound_at then return null; end if;
  if c.last_outbound_at is not null and c.last_outbound_at >= c.last_inbound_at then return null; end if;
  if coalesce(c.service_window_expires_at, '-infinity'::timestamptz) <= now() then return null; end if;
  if exists (select 1 from public.wa_accounts where id = c.account_id and connection_status = 'disconnected') then return null; end if;
  select settings->'agent' into v_agente from public.crm_companies where id = c.company_id
    and settings->'agent'->>'enabled' = 'true' and settings->'agent'->>'mode' = 'automatico';
  if v_agente is null then return null; end if;
  if crm_private.equipe_falou(c.id, v_agente) then return null; end if;
  select * into s from public.wa_agent_state where conversation_id = c.id for update;
  if found then
    if crm_private.agente_pausado(s.paused_until, v_agente) then return null; end if;
    if s.last_answered_inbound_at is not distinct from p_inbound_at then return null; end if;
    if s.day = v_day and s.replies_today >= v_max then return null; end if;
  end if;
  if length(v_text) not between 1 and 1500 then raise exception 'Mensagem do agente inválida'; end if;

  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
  values (c.company_id, c.id, 'outbound', 'agent', 'text', v_text, 'queued')
  returning id into v_msg;
  insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id)
  values (c.company_id, c.id, 'text', jsonb_build_object('text', v_text),
          'agent:' || c.id || ':' || floor(extract(epoch from p_inbound_at) * 1000)::bigint, null, v_msg);
  update public.wa_conversations set
    last_outbound_at = now(), last_message_at = now(), last_message_preview = left(v_text, 160),
    first_response_at = case when first_response_at is null and first_inbound_at is not null then now() else first_response_at end,
    status = case when p_handoff then 'pending' else status end
  where id = c.id;
  insert into public.wa_agent_state as st (conversation_id, company_id, day, replies_today, last_answered_inbound_at,
                                           paused_until, paused_reason, handoff_at, updated_at)
  values (c.id, c.company_id, v_day, 1, p_inbound_at,
          case when p_handoff then now() + interval '24 hours' end,
          case when p_handoff then left(nullif(trim(p_reason), ''), 200) end,
          case when p_handoff then now() end, now())
  on conflict (conversation_id) do update set
    replies_today = case when st.day = v_day then st.replies_today + 1 else 1 end,
    day = v_day,
    last_answered_inbound_at = p_inbound_at,
    paused_until = case when p_handoff then now() + interval '24 hours' else st.paused_until end,
    paused_reason = case when p_handoff then left(nullif(trim(p_reason), ''), 200) else st.paused_reason end,
    handoff_at = case when p_handoff then now() else st.handoff_at end,
    updated_at = now();
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (c.company_id, null, 'agent', case when p_handoff then 'agent.handoff' else 'agent.reply' end, 'message', v_msg);
  return v_msg;
end $$;

-- ── 1. Mensagens em partes: 2ª e 3ª parte da mesma resposta, com pausa de digitação ───────
create function public.wa_agent_send_part(p_conversation uuid, p_inbound_at timestamptz, p_text text, p_part int, p_delay_s int)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.wa_conversations%rowtype;
  s public.wa_agent_state%rowtype;
  v_msg uuid;
  v_text text := trim(coalesce(p_text, ''));
  v_key text;
begin
  if p_part not between 2 and 3 or length(v_text) not between 1 and 1500 then return null; end if;
  select * into c from public.wa_conversations where id = p_conversation for update;
  if not found or c.last_inbound_at is distinct from p_inbound_at then return null; end if;
  if coalesce(c.service_window_expires_at, '-infinity'::timestamptz) <= now() then return null; end if;
  select * into s from public.wa_agent_state where conversation_id = c.id;
  -- Só logo depois da 1ª parte desta mesma resposta (e nunca com pausa manual da equipe)
  if not found or s.last_answered_inbound_at is distinct from p_inbound_at or s.paused_until = 'infinity'::timestamptz then return null; end if;
  if s.updated_at < now() - interval '2 minutes' then return null; end if;
  if exists (select 1 from public.wa_messages m where m.conversation_id = c.id and m.direction = 'outbound'
             and m.source in ('crm','app_echo') and coalesce(m.provider_timestamp, m.created_at) > s.updated_at) then return null; end if;
  v_key := 'agent:' || c.id || ':' || floor(extract(epoch from p_inbound_at) * 1000)::bigint || ':p' || p_part;
  if exists (select 1 from public.wa_outbox where company_id = c.company_id and idempotency_key = v_key) then return null; end if;
  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
  values (c.company_id, c.id, 'outbound', 'agent', 'text', v_text, 'queued') returning id into v_msg;
  insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id, next_run)
  values (c.company_id, c.id, 'text', jsonb_build_object('text', v_text), v_key, null, v_msg,
          now() + make_interval(secs => greatest(1, least(coalesce(p_delay_s, 3), 10)) * (p_part - 1)));
  update public.wa_conversations set last_outbound_at = now(), last_message_at = now(), last_message_preview = left(v_text, 160) where id = c.id;
  return v_msg;
end $$;

-- ── 2. Retomada em 24 h ──────────────────────────────────────────────────────────────────
alter table public.wa_agent_state
  add column followup_inbound_at timestamptz,
  add column followup_step int not null default 0 check (followup_step between 0 and 2),
  add column followup_at timestamptz;

-- Conversas em que o agente falou por último e o cliente sumiu. Passo 1: 3 h depois da nossa última
-- mensagem. Passo 2: 20 h depois da última do cliente (antes da janela de 24 h fechar). Nunca com a
-- equipe na conversa, conversa pausada, cliente que pediu para sair ou lead Ganho/Perdido.
create function public.wa_agent_followup_candidates(p_limit int default 5)
returns table (conversation_id uuid, company_id uuid, last_inbound_at timestamptz, step int, hours numeric)
language sql stable security definer set search_path = '' as $$
  select c.id, c.company_id, c.last_inbound_at,
         case when s.followup_inbound_at is distinct from c.last_inbound_at then 1 else 2 end,
         round((extract(epoch from now() - case when s.followup_inbound_at is distinct from c.last_inbound_at then c.last_outbound_at else c.last_inbound_at end) / 3600)::numeric, 1)
  from public.wa_conversations c
  join public.crm_companies co on co.id = c.company_id
  join public.wa_agent_state s on s.conversation_id = c.id
  join public.wa_contacts k on k.id = c.contact_id and k.company_id = c.company_id
  left join public.crm_records l on l.id = k.crm_lead_id and l.kind = 'leads'
  where co.settings->'agent'->>'enabled' = 'true' and co.settings->'agent'->>'mode' = 'automatico'
    and co.settings->'agent'->>'followup' = 'true'
    and c.last_inbound_at is not null and c.last_outbound_at > c.last_inbound_at
    and c.service_window_expires_at > now() + interval '15 minutes'
    and s.last_answered_inbound_at = c.last_inbound_at
    and not crm_private.agente_pausado(s.paused_until, co.settings->'agent')
    and not crm_private.equipe_falou(c.id, co.settings->'agent')
    and k.marketing_opt_out_at is null
    and coalesce(l.data->>'stage', '') not in ('Ganho', 'Perdido')
    and coalesce(l.data->>'marketing_opt_out', 'false') <> 'true'
    and (select m.source from public.wa_messages m where m.conversation_id = c.id and m.direction = 'outbound'
         order by m.created_at desc limit 1) = 'agent'
    and (
      (s.followup_inbound_at is distinct from c.last_inbound_at and c.last_outbound_at <= now() - interval '3 hours')
      or (s.followup_inbound_at = c.last_inbound_at and s.followup_step = 1 and c.last_inbound_at <= now() - interval '20 hours')
    )
  order by c.last_outbound_at
  limit greatest(1, least(p_limit, 20));
$$;

-- Registra o passo (enviado ou pulado). p_text vazio = o agente decidiu não retomar (não tenta de novo).
create function public.wa_agent_followup_send(p_conversation uuid, p_inbound_at timestamptz, p_step int, p_text text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c public.wa_conversations%rowtype;
  s public.wa_agent_state%rowtype;
  v_agente jsonb;
  v_msg uuid;
  v_text text := trim(coalesce(p_text, ''));
begin
  if p_step not between 1 and 2 then return null; end if;
  select * into c from public.wa_conversations where id = p_conversation for update;
  if not found or c.last_inbound_at is distinct from p_inbound_at then return null; end if;
  if c.last_outbound_at is null or c.last_outbound_at <= c.last_inbound_at then return null; end if; -- cliente respondeu
  if coalesce(c.service_window_expires_at, '-infinity'::timestamptz) <= now() then return null; end if;
  select settings->'agent' into v_agente from public.crm_companies where id = c.company_id
    and settings->'agent'->>'enabled' = 'true' and settings->'agent'->>'mode' = 'automatico' and settings->'agent'->>'followup' = 'true';
  if v_agente is null then return null; end if;
  select * into s from public.wa_agent_state where conversation_id = c.id for update;
  if not found or crm_private.agente_pausado(s.paused_until, v_agente) or crm_private.equipe_falou(c.id, v_agente) then return null; end if;
  if p_step = 1 and s.followup_inbound_at is not distinct from p_inbound_at then return null; end if;
  if p_step = 2 and not (s.followup_inbound_at = p_inbound_at and s.followup_step = 1) then return null; end if;
  if exists (select 1 from public.wa_contacts k where k.id = c.contact_id and k.marketing_opt_out_at is not null) then return null; end if;

  update public.wa_agent_state set followup_inbound_at = p_inbound_at, followup_step = case when v_text = '' then 2 else p_step end,
         followup_at = now(), updated_at = now() where conversation_id = c.id;
  if v_text = '' then return null; end if;
  if length(v_text) > 1500 then raise exception 'Mensagem do agente inválida'; end if;
  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
  values (c.company_id, c.id, 'outbound', 'agent', 'text', v_text, 'queued') returning id into v_msg;
  insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id)
  values (c.company_id, c.id, 'text', jsonb_build_object('text', v_text),
          'agent-follow:' || c.id || ':' || floor(extract(epoch from p_inbound_at) * 1000)::bigint || ':' || p_step, null, v_msg);
  update public.wa_conversations set last_outbound_at = now(), last_message_at = now(), last_message_preview = left(v_text, 160) where id = c.id;
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id, metadata)
  values (c.company_id, null, 'agent', 'agent.followup', 'message', v_msg, jsonb_build_object('step', p_step));
  return v_msg;
end $$;

-- ── 3. Visita / test-drive ───────────────────────────────────────────────────────────────
-- Vira tarefa da equipe (uma aberta por lead: remarcar atualiza a mesma) e atividade no histórico.
create function public.wa_agent_schedule_visit(p_conversation uuid, p_date date, p_period text, p_time text, p_title text)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_lead uuid; v_data jsonb; v_task uuid; v_hoje date := (now() at time zone 'America/Sao_Paulo')::date;
  v_visita jsonb;
begin
  select c.company_id, k.crm_lead_id into v_company, v_lead
  from public.wa_conversations c join public.wa_contacts k on k.id = c.contact_id and k.company_id = c.company_id where c.id = p_conversation;
  if v_lead is null or p_date is null or p_date < v_hoje or p_date > v_hoje + 30 then return null; end if;
  select data into v_data from public.crm_records where id = v_lead and company_id = v_company and kind = 'leads';
  if v_data is null then return null; end if;
  v_visita := jsonb_build_object('date', p_date, 'period', case when p_period in ('manha','tarde','noite') then p_period end,
                                 'time', case when p_time ~ '^([01]\d|2[0-3]):[0-5]\d$' then p_time end);
  select id into v_task from public.crm_records
   where company_id = v_company and kind = 'tasks' and data->>'source' = 'agent_visit' and data->>'leadId' = v_lead::text
     and coalesce(data->>'done', 'false') <> 'true'
   order by created_at desc limit 1 for update;
  if v_task is not null then
    update public.crm_records set data = data || jsonb_build_object('title', left(p_title, 140), 'due', p_date::text, 'visit', v_visita,
           'conversationId', p_conversation, 'reminded', null, 'updated', now()), updated_at = now() where id = v_task;
  else
    insert into public.crm_records (company_id, kind, data) values (v_company, 'tasks', jsonb_build_object(
      'title', left(p_title, 140), 'leadId', v_lead, 'due', p_date::text, 'done', false,
      'owner', coalesce(nullif(v_data->>'owner', ''), 'Equipe'), 'source', 'agent_visit', 'conversationId', p_conversation,
      'visit', v_visita, 'created', now())) returning id into v_task;
  end if;
  insert into public.crm_records (company_id, kind, data) values (v_company, 'activity', jsonb_build_object(
    'text', 'Agente agendou: ' || left(p_title, 140), 'leadId', v_lead, 'created', now()));
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (v_company, null, 'agent', 'agent.visit', 'lead', v_lead);
  return v_task;
end $$;

-- Visitas de amanhã ainda sem lembrete (o servidor manda entre 17h e 20h de Brasília).
create function public.wa_visit_reminders_due(p_limit int default 20)
returns table (task_id uuid, company_id uuid, company_name text, conversation_id uuid, lead_name text, visit jsonb)
language sql stable security definer set search_path = '' as $$
  select t.id, t.company_id, co.name, (t.data->>'conversationId')::uuid, l.data->>'name', t.data->'visit'
  from public.crm_records t
  join public.crm_companies co on co.id = t.company_id
  left join public.crm_records l on l.id = (t.data->>'leadId')::uuid and l.kind = 'leads'
  where t.kind = 'tasks' and t.data->>'source' = 'agent_visit' and coalesce(t.data->>'done', 'false') <> 'true'
    and t.data->>'due' = ((now() at time zone 'America/Sao_Paulo')::date + 1)::text
    and t.data->>'reminded' is null
    and co.settings->'agent'->>'enabled' = 'true'
  limit greatest(1, least(p_limit, 50));
$$;

-- Manda o lembrete (texto livre só com a janela de 24 h aberta) e marca a tarefa para não repetir.
create function public.wa_visit_remind(p_task uuid, p_text text)
returns text
language plpgsql security definer set search_path = '' as $$
declare t public.crm_records%rowtype; c public.wa_conversations%rowtype; v_msg uuid; v_text text := trim(coalesce(p_text, '')); v_res text;
begin
  select * into t from public.crm_records where id = p_task and kind = 'tasks' and data->>'source' = 'agent_visit' for update;
  if not found or t.data->>'reminded' is not null then return 'ja_tratado'; end if;
  select * into c from public.wa_conversations where id = (t.data->>'conversationId')::uuid and company_id = t.company_id for update;
  if not found or coalesce(c.service_window_expires_at, '-infinity'::timestamptz) <= now() + interval '5 minutes'
     or length(v_text) not between 1 and 600
     or exists (select 1 from public.wa_agent_state s where s.conversation_id = c.id and s.paused_until = 'infinity'::timestamptz) then
    v_res := 'janela_fechada';
  else
    insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
    values (c.company_id, c.id, 'outbound', 'agent', 'text', v_text, 'queued') returning id into v_msg;
    insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id)
    values (c.company_id, c.id, 'text', jsonb_build_object('text', v_text), 'visit-remind:' || p_task || ':' || (t.data->>'due'), null, v_msg);
    update public.wa_conversations set last_outbound_at = now(), last_message_at = now(), last_message_preview = left(v_text, 160) where id = c.id;
    v_res := 'enviado';
  end if;
  update public.crm_records set data = data || jsonb_build_object('reminded', v_res, 'reminded_at', now()), updated_at = now() where id = t.id;
  return v_res;
end $$;

-- ── 4. Pós-venda ─────────────────────────────────────────────────────────────────────────
create table public.wa_post_sale_sends (
  id              uuid primary key default gen_random_uuid(),
  company_id      uuid not null references public.crm_companies(id) on delete cascade,
  lead_id         uuid not null references public.crm_records(id) on delete cascade,
  step            text not null check (step in ('chegada', 'avaliacao', 'indicacao')),
  conversation_id uuid references public.wa_conversations(id) on delete set null,
  message_id      uuid references public.wa_messages(id) on delete set null,
  status          text not null check (status in ('texto', 'modelo', 'pulado')),
  created_at      timestamptz not null default now(),
  unique (lead_id, step)
);
create index wa_post_sale_sends_company_idx on public.wa_post_sale_sends (company_id, created_at desc);
create index wa_post_sale_sends_conversation_idx on public.wa_post_sale_sends (conversation_id) where conversation_id is not null;
create index wa_post_sale_sends_message_idx on public.wa_post_sale_sends (message_id) where message_id is not null;
alter table public.wa_post_sale_sends enable row level security;
create policy wa_post_sale_sends_read on public.wa_post_sale_sends for select to authenticated using (company_id = (select crm_private.company()));
revoke all on public.wa_post_sale_sends from anon, authenticated;
grant select on public.wa_post_sale_sends to authenticated;

-- Quem está no ponto de cada passo (2, 7 e 30 dias depois do Ganho; até 5 dias de atraso, depois desiste).
create function public.wa_post_sale_due(p_limit int default 20)
returns table (company_id uuid, lead_id uuid, step text, conversation_id uuid, account_id uuid, window_open boolean,
               lead_name text, bought text, review_url text)
language sql stable security definer set search_path = '' as $$
  with passos(step, dias) as (values ('chegada', 2), ('avaliacao', 7), ('indicacao', 30))
  select l.company_id, l.id, p.step, cv.id, cv.account_id, cv.service_window_expires_at > now() + interval '5 minutes',
         l.data->>'name', l.data->'profile'->>'bought', co.settings->'agent'->>'review_url'
  from public.crm_records l
  join public.crm_companies co on co.id = l.company_id
  cross join passos p
  join lateral (
    select c.id, c.account_id, c.service_window_expires_at from public.wa_contacts k
    join public.wa_conversations c on c.contact_id = k.id and c.company_id = k.company_id
    where k.company_id = l.company_id and k.crm_lead_id = l.id and k.marketing_opt_out_at is null
    order by c.last_message_at desc nulls last limit 1) cv on true
  where l.kind = 'leads' and l.data->>'stage' = 'Ganho' and l.data ? 'won_at'
    and coalesce(l.data->>'marketing_opt_out', 'false') <> 'true'
    and co.settings->'agent'->>'enabled' = 'true' and co.settings->'agent'->>'post_sale' = 'true'
    and (l.data->>'won_at')::timestamptz + make_interval(days => p.dias) <= now()
    and (l.data->>'won_at')::timestamptz + make_interval(days => p.dias + 5) > now()
    and not exists (select 1 from public.wa_post_sale_sends x where x.lead_id = l.id and x.step = p.step)
  limit greatest(1, least(p_limit, 50));
$$;

-- Envia: texto livre com a janela aberta; senão o modelo aprovado (p_template) com o primeiro nome; senão pula.
create function public.wa_post_sale_send(p_lead uuid, p_step text, p_conversation uuid, p_text text, p_template text, p_params jsonb)
returns text
language plpgsql security definer set search_path = '' as $$
declare c public.wa_conversations%rowtype; t public.wa_templates%rowtype; v_msg uuid; v_status text; v_text text := trim(coalesce(p_text, '')); v_body text;
begin
  select * into c from public.wa_conversations where id = p_conversation for update;
  if not found then return null; end if;
  if exists (select 1 from public.wa_post_sale_sends where lead_id = p_lead and step = p_step) then return 'ja_tratado'; end if;
  if not exists (select 1 from public.crm_records where id = p_lead and company_id = c.company_id and kind = 'leads' and data->>'stage' = 'Ganho') then return null; end if;
  if c.service_window_expires_at > now() + interval '5 minutes' and length(v_text) between 1 and 1000 then
    insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
    values (c.company_id, c.id, 'outbound', 'agent', 'text', v_text, 'queued') returning id into v_msg;
    insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id)
    values (c.company_id, c.id, 'text', jsonb_build_object('text', v_text), 'post-sale:' || p_lead || ':' || p_step, null, v_msg);
    v_status := 'texto';
  else
    select * into t from public.wa_templates where account_id = c.account_id and name = p_template and status = 'APPROVED' limit 1;
    if found and jsonb_typeof(p_params) = 'array' then
      select x->>'text' into v_body from jsonb_array_elements(t.components) x where upper(x->>'type') = 'BODY' limit 1;
      for i in 0 .. jsonb_array_length(p_params) - 1 loop
        v_body := replace(coalesce(v_body, '[Modelo ' || t.name || ']'), '{{' || (i + 1) || '}}', p_params->>i);
      end loop;
      insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, template_name, message_status)
      values (c.company_id, c.id, 'outbound', 'agent', 'template', left(coalesce(v_body, t.name), 6000), t.name, 'queued') returning id into v_msg;
      insert into public.wa_outbox (company_id, conversation_id, kind, payload, idempotency_key, requested_by, message_id)
      values (c.company_id, c.id, 'template', jsonb_build_object('template', jsonb_build_object('name', t.name, 'language', jsonb_build_object('code', t.language),
              'components', jsonb_build_array(jsonb_build_object('type', 'body', 'parameters',
                (select jsonb_agg(jsonb_build_object('type', 'text', 'text', v)) from jsonb_array_elements_text(p_params) v))))),
              'post-sale:' || p_lead || ':' || p_step, null, v_msg);
      v_status := 'modelo';
    else
      v_status := 'pulado';
    end if;
  end if;
  if v_msg is not null then
    update public.wa_conversations set last_outbound_at = now(), last_message_at = now(), last_message_preview = left(coalesce(v_text, ''), 160) where id = c.id;
  end if;
  insert into public.wa_post_sale_sends (company_id, lead_id, step, conversation_id, message_id, status) values (c.company_id, p_lead, p_step, c.id, v_msg, v_status);
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id, metadata)
  values (c.company_id, null, 'system', 'post_sale.' || v_status, 'lead', p_lead, jsonb_build_object('step', p_step));
  return v_status;
end $$;

-- ── 5. Lacunas: cada passagem para a equipe fica registrada (o estado guarda só a última) ──
create table crm_private.agent_handoffs (
  id              bigint generated always as identity primary key,
  company_id      uuid not null references public.crm_companies(id) on delete cascade,
  conversation_id uuid references public.wa_conversations(id) on delete set null,
  reason          text,
  created_at      timestamptz not null default now()
);
create index agent_handoffs_company_idx on crm_private.agent_handoffs (company_id, created_at desc);
revoke all on crm_private.agent_handoffs from public, anon, authenticated;
insert into crm_private.agent_handoffs (company_id, conversation_id, reason, created_at)
select company_id, conversation_id, paused_reason, handoff_at from public.wa_agent_state where handoff_at is not null;

create function crm_private.registrar_passagem() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.handoff_at is not null and new.handoff_at is distinct from (case when tg_op = 'UPDATE' then old.handoff_at end) then
    insert into crm_private.agent_handoffs (company_id, conversation_id, reason, created_at)
    values (new.company_id, new.conversation_id, left(new.paused_reason, 200), new.handoff_at);
  end if;
  return new;
end $$;
create trigger wa_agent_state_handoff after insert or update of handoff_at on public.wa_agent_state
  for each row execute function crm_private.registrar_passagem();

create function public.crm_admin_agent_gaps(p_company uuid, p_days int default 7)
returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_private.exige_superadmin();
  return coalesce((select jsonb_agg(jsonb_build_object('reason', reason, 'at', created_at) order by created_at desc)
    from crm_private.agent_handoffs where company_id = p_company and created_at > now() - make_interval(days => greatest(1, least(p_days, 90)))), '[]'::jsonb);
end $$;

-- ── 7. Remarketing medido em vendas (por modelo de mensagem) ────────────────────────────────
create function public.crm_remarketing_results(p_days int default 90)
returns table (template_name text, enviados bigint, responderam bigint, sairam bigint, vendas bigint)
language sql stable security definer set search_path = '' as $$
  select s.template_name, count(*), count(*) filter (where s.outcome = 'responded'), count(*) filter (where s.outcome = 'opt_out'),
         count(*) filter (where l.data->>'stage' = 'Ganho'
                           and coalesce((l.data->>'won_at')::timestamptz, l.updated_at) between s.created_at and s.created_at + interval '45 days')
  from public.wa_remarketing_sends s
  left join public.crm_records l on l.id = s.lead_id
  where s.company_id = crm_private.company() and s.created_at > now() - make_interval(days => greatest(1, least(p_days, 365)))
  group by s.template_name order by 2 desc;
$$;

-- ── Privilégios ─────────────────────────────────────────────────────────────────────────
revoke all on function public.wa_agent_send_part(uuid, timestamptz, text, int, int), public.wa_agent_followup_candidates(int),
  public.wa_agent_followup_send(uuid, timestamptz, int, text), public.wa_agent_schedule_visit(uuid, date, text, text, text),
  public.wa_visit_reminders_due(int), public.wa_visit_remind(uuid, text), public.wa_post_sale_due(int),
  public.wa_post_sale_send(uuid, text, uuid, text, text, jsonb), public.crm_admin_agent_gaps(uuid, int), public.crm_remarketing_results(int)
  from public, anon, authenticated, service_role;
revoke all on function crm_private.registrar_passagem() from public, anon, authenticated;
grant execute on function public.wa_agent_send_part(uuid, timestamptz, text, int, int), public.wa_agent_followup_candidates(int),
  public.wa_agent_followup_send(uuid, timestamptz, int, text), public.wa_agent_schedule_visit(uuid, date, text, text, text),
  public.wa_visit_reminders_due(int), public.wa_visit_remind(uuid, text), public.wa_post_sale_due(int),
  public.wa_post_sale_send(uuid, text, uuid, text, text, jsonb) to service_role;
grant execute on function public.crm_admin_agent_gaps(uuid, int), public.crm_remarketing_results(int) to authenticated;
