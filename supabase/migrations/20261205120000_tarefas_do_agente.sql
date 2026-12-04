-- =====================================================================
-- Viestro CRM — Tarefas com o agente ligado (Regtech, 04/12).
--
-- 1. "Primeiro contato" não é criada para lead que nasce no WhatsApp quando o agente responde sozinho
--    (modo automático): o agente já fez o primeiro contato. Lead criado à mão no CRM continua igual.
-- 2. "Atender ... (passado pelo agente)" é concluída sozinha quando alguém da equipe manda mensagem
--    na conversa (pelo CRM ou pelo celular da loja) depois que a tarefa foi criada.
-- 3. Números internos (os números da loja, o WhatsApp pessoal dos atendentes e a lista
--    settings.agent.internal_phones) não viram lead nem tarefa, e o remarketing nunca vai para eles.
--
-- Aplicar ANTES do deploy (o código novo só lê settings.agent.internal_phones; o banco faz o resto).
-- Testes: tests/tarefas_do_agente.sql.
-- =====================================================================

-- Números internos da empresa (com e sem o 9): números conectados, WhatsApp dos atendentes,
-- donos de número e a lista internal_phones.
create function crm_private.numeros_internos(p_company uuid) returns text[]
language sql stable security definer set search_path = '' as $$
  with co as (select settings->'agent' a from public.crm_companies where id = p_company),
  base as (
    select regexp_replace(coalesce(phone_e164, ''), '\D', '', 'g') d from public.wa_accounts where company_id = p_company
    union all
    select regexp_replace(x.v, '\D', '', 'g') from co,
      jsonb_each_text(case when jsonb_typeof(co.a->'attendant_phones') = 'object' then co.a->'attendant_phones' else '{}'::jsonb end) x(k, v)
    union all
    select regexp_replace(x.k, '\D', '', 'g') from co,
      jsonb_each_text(case when jsonb_typeof(co.a->'number_owners') = 'object' then co.a->'number_owners' else '{}'::jsonb end) x(k, v)
    union all
    select regexp_replace(x.v, '\D', '', 'g') from co,
      jsonb_array_elements_text(case when jsonb_typeof(co.a->'internal_phones') = 'array' then co.a->'internal_phones' else '[]'::jsonb end) x(v)
  )
  select coalesce(array_agg(distinct t), '{}'::text[])
  from base, unnest(crm_private.br_variantes(base.d)) t
  where base.d ~ '^[1-9][0-9]{9,14}$'
$$;

create function crm_private.numero_interno(p_company uuid, p_wa_id text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(regexp_replace(p_wa_id, '\D', '', 'g') = any(crm_private.numeros_internos(p_company)), false)
$$;

revoke all on function crm_private.numeros_internos(uuid), crm_private.numero_interno(uuid, text) from public, anon, authenticated;

-- ---------------------------------------------------------------------
-- Lead do contato: igual à versão de 20261127120000_contato_oculto_anuncio.sql, mais:
--   número interno não vira lead (devolve null); sem "Primeiro contato" com o agente no automático.
-- ---------------------------------------------------------------------
create or replace function crm_private.wa_link_lead(p_company uuid, p_contact uuid)
returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.wa_contacts%rowtype; s jsonb; v_lead uuid; v_key text; v_short text; v_name text;
begin
  select * into c from public.wa_contacts where id = p_contact and company_id = p_company for update;
  if not found then raise exception 'Contato não encontrado'; end if;
  if c.crm_lead_id is not null then return c.crm_lead_id; end if;
  -- Número da loja ou da equipe: conversa interna, não é cliente.
  if c.phone_e164 is not null and crm_private.numero_interno(p_company, c.wa_id) then return null; end if;

  if c.phone_e164 is not null then
    v_key := 'phone:' || c.wa_id;
    v_short := case when c.wa_id like '55%' then 'phone:' || substr(c.wa_id, 3) end;
  else
    v_key := 'bsuid:' || c.wa_id; -- telefone oculto: o lead fica ligado ao ID do WhatsApp
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_company::text || v_key, 0));
  select lead_id into v_lead from crm_private.contact_links
   where company_id = p_company and contact_key in (v_key, coalesce(v_short, v_key))
   order by (contact_key = v_key) desc limit 1;

  if v_lead is null then
    select settings into s from public.crm_companies where id = p_company;
    v_lead := gen_random_uuid();
    v_name := coalesce(c.name, 'Contato do WhatsApp');
    insert into public.crm_records (id, company_id, kind, data) values (v_lead, p_company, 'leads',
      jsonb_build_object('id', v_lead, 'name', v_name, 'source', 'WhatsApp', 'phone', coalesce(c.phone_e164, ''),
        'email', '', 'business', '', 'notes', case when c.phone_e164 is null then 'Cliente escondeu o telefone no WhatsApp (responda pela conversa).' else '' end,
        'utm_campaign', '', 'stage', s->'stages'->>0,
        'owner', 'Equipe', 'value', 0, 'score', 0, 'checks', '[false,false,false,false]'::jsonb, 'created', now()));
    insert into crm_private.contact_links (company_id, contact_key, lead_id) values (p_company, v_key, v_lead)
    on conflict do nothing;
    -- Com o agente respondendo sozinho, o primeiro contato já é dele: não cria a tarefa.
    if coalesce((s->>'followup')::boolean, false)
       and not coalesce(s->'agent'->>'enabled' = 'true' and s->'agent'->>'mode' = 'automatico', false) then
      insert into public.crm_records (company_id, kind, data) values (p_company, 'tasks',
        jsonb_build_object('title', 'Primeiro contato · ' || v_name, 'leadId', v_lead,
          'due', (current_date + 1)::text, 'done', false, 'owner', 'Equipe', 'created', now()));
    end if;
    insert into public.crm_records (company_id, kind, data) values (p_company, 'activity',
      jsonb_build_object('text', 'Lead criado a partir do WhatsApp: ' || v_name, 'leadId', v_lead, 'created', now()));
  end if;

  update public.wa_contacts set crm_lead_id = v_lead where id = p_contact;
  return v_lead;
end $$;

-- Operador clicou "Criar lead" na conversa: igual à versão de 20261023130000_whatsapp_funcoes.sql,
-- com aviso claro quando o número é interno.
create or replace function crm_private.wa_create_lead(p_conversation uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.wa_conversations%rowtype; v_lead uuid;
begin
  c := crm_private.wa_my_conversation(p_conversation);
  v_lead := crm_private.wa_link_lead(c.company_id, c.contact_id);
  if v_lead is null then raise exception 'Este número é da loja ou da equipe (número interno): não vira lead.'; end if;
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (c.company_id, auth.uid(), 'user', 'contact.link_lead', 'contact', c.contact_id);
  return v_lead;
end $$;

-- ---------------------------------------------------------------------
-- Atendente respondeu: conclui a tarefa "Atender ... (passado pelo agente)" daquela conversa
-- criada antes da mensagem. Vale para mensagem pelo CRM ('crm') e pelo celular da loja ('app_echo').
-- ---------------------------------------------------------------------
create function crm_private.concluir_passagem_respondida() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_ts timestamptz := coalesce(new.provider_timestamp, new.created_at);
begin
  with fechadas as (
    update public.crm_records t
       set data = t.data || jsonb_build_object('done', true, 'done_at', now(), 'done_by', 'auto',
                                               'done_reason', 'Atendente respondeu o cliente no WhatsApp')
     where t.company_id = new.company_id and t.kind = 'tasks'
       and t.data->>'source' = 'agent_handoff'
       and coalesce(t.data->>'done', 'false') <> 'true'
       and t.data->>'conversationId' = new.conversation_id::text
       and coalesce(crm_private.ts_ou_nulo(t.data->>'created'), t.created_at) < v_ts
    returning t.id, t.data
  )
  insert into public.crm_records (company_id, kind, data)
  select new.company_id, 'activity',
         jsonb_build_object('text', 'Tarefa concluída sozinha (atendente respondeu no WhatsApp): ' || coalesce(f.data->>'title', ''),
                            'leadId', f.data->>'leadId', 'created', now())
  from fechadas f;
  return null;
end $$;
revoke all on function crm_private.concluir_passagem_respondida() from public, anon, authenticated;

create trigger wa_messages_conclui_passagem
after insert or update of source on public.wa_messages
for each row when (new.direction = 'outbound' and new.source in ('crm', 'app_echo'))
execute function crm_private.concluir_passagem_respondida();

-- ---------------------------------------------------------------------
-- Remarketing: igual à versão de 20261204120000_equipe_ativa.sql, mas usa todos os números internos
-- (antes eram só os atendentes; a loja chegou a virar lead e entraria na lista).
-- ---------------------------------------------------------------------
create or replace function crm_private.wa_remarketing_elegiveis(p_company uuid, p_now timestamptz)
returns table (lead_id uuid, lead_name text, owner text, wa_id text, contact_id uuid, conversation_id uuid,
               conv_account_id uuid, attempt int, last_contact_at timestamptz)
language sql stable security definer set search_path = '' as $$
  with co as (select settings s, crm_private.wa_remarketing_cfg(settings) c from public.crm_companies where id = p_company),
  atend as (select crm_private.numeros_internos(p_company) tels),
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
