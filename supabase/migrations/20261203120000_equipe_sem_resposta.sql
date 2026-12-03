-- =====================================================================
-- Viestro CRM — Equipe sem resposta: o agente cobre.
--
-- Antes: se a equipe falava na conversa, o agente ficava 12 h calado; se ele passava o cliente para a
-- equipe, ficava 24 h calado. Quando a equipe não respondia, o cliente esperava horas (ex.: endereço).
-- Agora, com settings.agent.team_timeout (segundos, 20 a 3600; ausente = como antes): se a última
-- mensagem do cliente está sem resposta há mais que esse tempo, o agente responde mesmo com a equipe
-- na conversa ou com a passagem aberta. Pausa manual ("Pausar agente"), limite diário e conversa de
-- atendente continuam segurando o agente. Retomada em 24 h não muda (só vale quando o cliente sumiu).
--
-- Aplicar ANTES do deploy (o código novo chama wa_agent_cobertura_espera; sem ela, só não espera).
-- Testes: tests/equipe_sem_resposta.sql.
-- =====================================================================

-- Tempo que a equipe tem para responder antes do agente cobrir (null = desligado).
create function crm_private.espera_da_equipe(a jsonb) returns int
language sql immutable set search_path = '' as $$
  select case when coalesce(a->>'team_timeout', '') ~ '^[0-9]{1,4}$'
               and (a->>'team_timeout')::int between 20 and 3600 then (a->>'team_timeout')::int end
$$;

-- A equipe demorou: a última mensagem do cliente está sem resposta há mais que o tempo da equipe.
create function crm_private.equipe_demorou(p_conversation uuid, a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select crm_private.espera_da_equipe(a) is not null
     and exists (select 1 from public.wa_conversations c where c.id = p_conversation
                   and c.last_inbound_at is not null
                   and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
                   and c.last_inbound_at <= now() - make_interval(secs => crm_private.espera_da_equipe(a)))
$$;

-- Equipe falou: igual à versão de 20261202120000_agente_melhorias.sql, mas não segura o agente se a equipe demorou.
create or replace function crm_private.equipe_falou(p_conversation uuid, a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select exists (select 1 from public.wa_messages m where m.conversation_id = p_conversation and m.direction = 'outbound'
                 and m.source in ('crm','app_echo')
                 and coalesce(m.provider_timestamp, m.created_at) > now() - case when crm_private.equipe_ausente(a) then interval '30 minutes' else interval '12 hours' end)
     and not crm_private.equipe_demorou(p_conversation, a)
$$;

-- Pausa com a conversa: a passagem (24 h) não segura o agente se a equipe demorou. Pausa manual (sem prazo),
-- limite diário e conversa de atendente sempre seguram.
create function crm_private.agente_pausado(p_until timestamptz, a jsonb, p_conversation uuid, p_reason text) returns boolean
language sql stable set search_path = '' as $$
  select crm_private.agente_pausado(p_until, a)
     and not (p_until <> 'infinity'::timestamptz
              and coalesce(p_reason, '') not in ('Limite diário de respostas automáticas', 'Conversa de atendente da equipe')
              and crm_private.equipe_demorou(p_conversation, a))
$$;

-- Quantos segundos faltam para a próxima conversa em que a equipe não respondeu ficar com o agente
-- (só nos próximos 2 min; null = nenhuma). O webhook espera esse tempo e roda o agente de novo,
-- para a resposta sair no tempo certo e não só no próximo minuto do relógio.
create function public.wa_agent_cobertura_espera() returns int
language sql stable security definer set search_path = '' as $$
  -- (greatest(1, null) é 1 no Postgres: sem conversa nenhuma tem que dar null, não 1)
  select case when min(c.last_inbound_at) is null then null
              else greatest(1, ceil(extract(epoch from min(c.last_inbound_at + make_interval(secs => crm_private.espera_da_equipe(co.settings->'agent')) - now()))))::int end
  from public.wa_conversations c
  join public.crm_companies co on co.id = c.company_id
  where co.settings->'agent'->>'enabled' = 'true' and co.settings->'agent'->>'mode' = 'automatico'
    and crm_private.espera_da_equipe(co.settings->'agent') is not null
    and c.last_inbound_at > now() - interval '15 minutes'
    and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
    and c.last_inbound_at + make_interval(secs => crm_private.espera_da_equipe(co.settings->'agent')) > now()
    and c.last_inbound_at + make_interval(secs => crm_private.espera_da_equipe(co.settings->'agent')) <= now() + interval '2 minutes'
    -- só conversas em que a equipe está (falou nas últimas 12 h ou recebeu a passagem); as outras o agente já responde na hora
    and (exists (select 1 from public.wa_messages m where m.conversation_id = c.id and m.direction = 'outbound' and m.source in ('crm','app_echo')
                   and coalesce(m.provider_timestamp, m.created_at) > now() - interval '12 hours')
         or exists (select 1 from public.wa_agent_state s where s.conversation_id = c.id and s.paused_until > now()
                      and s.paused_until <> 'infinity'::timestamptz
                      and coalesce(s.paused_reason, '') not in ('Limite diário de respostas automáticas', 'Conversa de atendente da equipe')))
$$;

revoke all on function crm_private.espera_da_equipe(jsonb), crm_private.equipe_demorou(uuid, jsonb),
  crm_private.agente_pausado(timestamptz, jsonb, uuid, text), public.wa_agent_cobertura_espera() from public, anon, authenticated;
grant execute on function public.wa_agent_cobertura_espera() to service_role;

-- Candidatas e envio: iguais à versão de 20261202120000_agente_melhorias.sql, com a pausa que olha a conversa.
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
    and not crm_private.agente_pausado(s.paused_until, co.settings->'agent', c.id, s.paused_reason)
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
    if crm_private.agente_pausado(s.paused_until, v_agente, c.id, s.paused_reason) then return null; end if;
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

