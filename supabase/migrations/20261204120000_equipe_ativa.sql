-- =====================================================================
-- Viestro CRM — Equipe ativa: o agente espera mais quando a equipe está atendendo.
--
-- Em 03/12 (1º dia da cobertura em 45 s) o agente entrou em conversas em que a loja respondia por áudio
-- (gravar leva mais de 45 s) e o cliente recebeu as duas respostas. Agora, se alguém da equipe falou na
-- conversa nos 10 min antes da última mensagem do cliente, o agente espera 3 min (ou o team_timeout, se
-- for maior). Equipe que sumiu da conversa continua com o tempo curto.
-- Remarketing: número de atendente com ou sem o 9 nunca recebe (o cadastro tem o 9; o WhatsApp manda sem).
--
-- Aplicar ANTES do deploy (o código novo não depende dela, mas os testes sim).
-- Testes: tests/equipe_sem_resposta.sql.
-- =====================================================================

-- Tempo que vale para esta conversa: o da empresa, ou 3 min se a equipe falou nos 10 min antes do cliente.
create function crm_private.espera_efetiva(p_conversation uuid, a jsonb) returns int
language sql stable set search_path = '' as $$
  select case when crm_private.espera_da_equipe(a) is null then null
              when exists (select 1 from public.wa_conversations c join public.wa_messages m on m.conversation_id = c.id
                            where c.id = p_conversation and m.direction = 'outbound' and m.source in ('crm','app_echo')
                              and coalesce(m.provider_timestamp, m.created_at) >= c.last_inbound_at - interval '10 minutes')
              then greatest(crm_private.espera_da_equipe(a), 180)
              else crm_private.espera_da_equipe(a) end
$$;

create or replace function crm_private.equipe_demorou(p_conversation uuid, a jsonb) returns boolean
language sql stable set search_path = '' as $$
  select crm_private.espera_da_equipe(a) is not null
     and exists (select 1 from public.wa_conversations c where c.id = p_conversation
                   and c.last_inbound_at is not null
                   and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
                   and c.last_inbound_at <= now() - make_interval(secs => crm_private.espera_efetiva(p_conversation, a)))
$$;

create or replace function public.wa_agent_cobertura_espera() returns int
language sql stable security definer set search_path = '' as $$
  -- (greatest(1, null) é 1 no Postgres: sem conversa nenhuma tem que dar null, não 1)
  select case when min(c.last_inbound_at) is null then null
              else greatest(1, ceil(extract(epoch from min(c.last_inbound_at + make_interval(secs => crm_private.espera_efetiva(c.id, co.settings->'agent')) - now()))))::int end
  from public.wa_conversations c
  join public.crm_companies co on co.id = c.company_id
  where co.settings->'agent'->>'enabled' = 'true' and co.settings->'agent'->>'mode' = 'automatico'
    and crm_private.espera_da_equipe(co.settings->'agent') is not null
    and c.last_inbound_at > now() - interval '15 minutes'
    and (c.last_outbound_at is null or c.last_outbound_at < c.last_inbound_at)
    and c.last_inbound_at + make_interval(secs => crm_private.espera_efetiva(c.id, co.settings->'agent')) > now()
    and c.last_inbound_at + make_interval(secs => crm_private.espera_efetiva(c.id, co.settings->'agent')) <= now() + interval '2 minutes'
    and (exists (select 1 from public.wa_messages m where m.conversation_id = c.id and m.direction = 'outbound' and m.source in ('crm','app_echo')
                   and coalesce(m.provider_timestamp, m.created_at) > now() - interval '12 hours')
         or exists (select 1 from public.wa_agent_state s where s.conversation_id = c.id and s.paused_until > now()
                      and s.paused_until <> 'infinity'::timestamptz
                      and coalesce(s.paused_reason, '') not in ('Limite diário de respostas automáticas', 'Conversa de atendente da equipe')))
$$;

revoke all on function crm_private.espera_efetiva(uuid, jsonb) from public, anon, authenticated;

-- Igual à versão de 20261127120000_contato_oculto_anuncio.sql, com o atendente com e sem o 9.
create or replace function crm_private.wa_remarketing_elegiveis(p_company uuid, p_now timestamptz)
returns table (lead_id uuid, lead_name text, owner text, wa_id text, contact_id uuid, conversation_id uuid,
               conv_account_id uuid, attempt int, last_contact_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with co as (select settings s, crm_private.wa_remarketing_cfg(settings) c from public.crm_companies where id = p_company),
  atend as (
    -- com e sem o 9: o WhatsApp do atendente pode chegar sem o 9 que está no cadastro
    select coalesce(array_agg(t), '{}'::text[]) tels
    from co, jsonb_each_text(case when jsonb_typeof(co.s->'agent'->'attendant_phones') = 'object' then co.s->'agent'->'attendant_phones' else '{}'::jsonb end) x(k, v),
         unnest(crm_private.br_variantes(regexp_replace(x.v, '\D', '', 'g'))) t
  ),
  l as (
    select r.id, r.data, r.created_at, regexp_replace(coalesce(r.data->>'phone', ''), '\D', '', 'g') fone
    from public.crm_records r
    where r.company_id = p_company and r.kind = 'leads'
      and coalesce(r.data->>'stage', '') <> 'Ganho'
      and coalesce(r.data->>'marketing_opt_out', 'false') <> 'true'
  )
  select l.id, l.data->>'name', l.data->>'owner', coalesce(k.wa, l.fone), k.principal, cv.id, cv.account_id,
         (coalesce(env.desde, 0) + 1)::int,
         coalesce(li.t, crm_private.ts_ou_nulo(l.data->>'created'), l.created_at)
  from l
  cross join co cross join atend
  left join lateral (
    select array_agg(k.id) ids, bool_or(k.marketing_opt_out_at is not null) saiu,
           (array_agg(k.id order by (k.crm_lead_id = l.id) desc, k.created_at))[1] principal,
           (array_agg(k.wa_id order by (k.crm_lead_id = l.id) desc, k.created_at))[1] wa
    from public.wa_contacts k
    where k.company_id = p_company and (k.crm_lead_id = l.id or (l.fone <> '' and k.wa_id = any(crm_private.br_variantes(l.fone))))
  ) k on true
  left join lateral (
    select max(coalesce(m.provider_timestamp, m.created_at)) t
    from public.wa_messages m join public.wa_conversations c on c.id = m.conversation_id
    where m.company_id = p_company and m.direction = 'inbound' and c.contact_id = any(coalesce(k.ids, '{}'::uuid[]))
  ) li on true
  left join lateral (
    select c.id, c.account_id from public.wa_conversations c
    where c.company_id = p_company and c.contact_id = any(coalesce(k.ids, '{}'::uuid[]))
    order by c.last_message_at desc nulls last limit 1
  ) cv on true
  left join lateral (
    select count(*) filter (where s.created_at > coalesce(li.t, '-infinity'::timestamptz)) desde, max(s.created_at) ultimo
    from public.wa_remarketing_sends s
    left join public.wa_messages m on m.id = s.message_id
    where s.lead_id = l.id
      -- Falha por erro da conta da loja (pagamento, bloqueio): o cliente não recebeu, não gasta tentativa.
      and not coalesce(m.message_status = 'failed' and crm_private.wa_erro_da_conta(m.error_code), false)
  ) env on true
  where coalesce(k.wa, l.fone) ~ '^[1-9][0-9]{9,14}$'
    and not coalesce(k.saiu, false)
    and not (coalesce(k.wa, l.fone) = any(atend.tels)) and not (l.fone <> '' and l.fone = any(atend.tels))
    and coalesce(li.t, crm_private.ts_ou_nulo(l.data->>'created'), l.created_at) <= p_now - make_interval(days => (co.c->>'days')::int)
    and (env.ultimo is null or env.ultimo <= p_now - make_interval(days => (co.c->>'days')::int))
    and coalesce(env.desde, 0) < least((co.c->>'max_attempts')::int, jsonb_array_length(co.c->'templates'))
$$;
