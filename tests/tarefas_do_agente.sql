-- Testes: tarefas com o agente ligado (20261205120000_tarefas_do_agente.sql).
-- Tudo numa transação desfeita no final. Nunca usa números reais.
begin;

insert into auth.users(id,email,email_confirmed_at) values ('c3000000-0000-4000-8000-0000000000a1','tarefas@example.invalid',now());
create temp table fx as
with co as (insert into public.crm_companies(name,niche,settings) values ('Loja Tarefas','Motos',
  '{"stages":["Novo lead","Em contato","Visita","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":false,"threshold":75,"wa_auto_lead":true,
    "agent":{"enabled":true,"mode":"automatico","name":"Bia","tone":"acolhedor","knowledge":"Loja de motos elétricas. Rua A, 10. Garantia de 1 ano.","handoff":"",
             "attendants":["Cleudo"],"attendant_phones":{"Cleudo":"5594988885653"},"internal_phones":["5594933331111"]}}') returning id),
     ch as (insert into public.crm_channels(company_id,provider,external_id,label,enabled) select id,'whatsapp','997000111','WA',true from co returning id, company_id),
     acc as (insert into public.wa_accounts(company_id,crm_channel_id,phone_number_id,waba_id,phone_e164,connection_status)
             select ch.company_id, ch.id, '997000111','997000222','+5594900007777','connected' from ch returning id, company_id)
select acc.id account_id, acc.company_id from acc;
grant select on fx to authenticated, service_role;

create function pg_temp.entra(p_wamid text, p_wa text, p_body text, p_ago interval) returns void language plpgsql as $$ begin
  perform public.wa_ingest(jsonb_build_array(jsonb_build_object('type','message','key','997000111:msg:'||p_wamid,'phone_number_id','997000111',
    'payload', jsonb_build_object('wa_id',p_wa,'name','Cliente '||right(p_wa,4),'wamid',p_wamid,
      'ts', to_char((now() - p_ago) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body',p_body))));
  perform crm_private.wa_run_events(50);
end $$;
create function pg_temp.equipe(p_wamid text, p_wa text, p_ago interval) returns void language plpgsql as $$ begin
  perform public.wa_ingest(jsonb_build_array(jsonb_build_object('type','echo','key','997000111:echo:'||p_wamid,'phone_number_id','997000111',
    'payload', jsonb_build_object('wa_id',p_wa,'wamid',p_wamid,
      'ts', to_char((now() - p_ago) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body','Oi! Aqui é o Cleudo.'))));
  perform crm_private.wa_run_events(50);
end $$;
create function pg_temp.conv(p_wa text) returns uuid language sql as $$
  select c.id from public.wa_conversations c join public.wa_contacts k on k.id = c.contact_id where k.wa_id = p_wa
$$;
create function pg_temp.lead(p_wa text) returns uuid language sql as $$
  select crm_lead_id from public.wa_contacts where wa_id = p_wa
$$;
create function pg_temp.tarefas(p_lead uuid, p_titulo text) returns int language sql as $$
  select count(*)::int from public.crm_records where kind = 'tasks' and data->>'leadId' = p_lead::text and data->>'title' like p_titulo || '%'
$$;

-- 1. Agente no automático: lead do WhatsApp nasce sem "Primeiro contato"
do $$ declare v uuid; begin
  perform pg_temp.entra('wamid.T1', '5594977772001', 'Oi, quero ver a moto', interval '1 minute');
  v := pg_temp.lead('5594977772001');
  if v is null then raise exception 'Falha 1a: lead automático não foi criado'; end if;
  if pg_temp.tarefas(v, 'Primeiro contato') <> 0 then raise exception 'Falha 1b: criou "Primeiro contato" com o agente no automático'; end if;
end $$;

-- 2. Agente em sugestão (ou desligado): "Primeiro contato" continua
update public.crm_companies set settings = jsonb_set(settings, '{agent,mode}', '"sugestao"') where id = (select company_id from fx);
do $$ declare v uuid; begin
  perform pg_temp.entra('wamid.T2', '5594977772002', 'Bom dia', interval '1 minute');
  v := pg_temp.lead('5594977772002');
  if pg_temp.tarefas(v, 'Primeiro contato') <> 1 then raise exception 'Falha 2: sem o agente automático a tarefa devia existir'; end if;
end $$;
update public.crm_companies set settings = jsonb_set(settings, '{agent,mode}', '"automatico"') where id = (select company_id from fx);

-- 3. Números internos não viram lead: loja, atendente (com e sem o 9) e a lista internal_phones
do $$ declare e uuid := (select company_id from fx); begin
  perform pg_temp.entra('wamid.T3a', '5594900007777', 'teste da loja', interval '1 minute');     -- o próprio número
  perform pg_temp.entra('wamid.T3b', '559488885653', 'vi o alerta', interval '1 minute');        -- atendente, chega sem o 9
  perform pg_temp.entra('wamid.T3c', '5594933331111', 'oi, é da outra loja', interval '1 minute'); -- lista internal_phones
  if pg_temp.lead('5594900007777') is not null or pg_temp.lead('559488885653') is not null or pg_temp.lead('5594933331111') is not null then
    raise exception 'Falha 3a: número interno virou lead'; end if;
  if exists (select 1 from public.crm_records where company_id = e and kind = 'leads' and data->>'phone' in ('+5594900007777','+559488885653','+5594933331111')) then
    raise exception 'Falha 3b: lead de número interno'; end if;
  if crm_private.numero_interno(e, '5594977772001') then raise exception 'Falha 3c: cliente marcado como interno'; end if;
  if not crm_private.numero_interno(e, '+55 (94) 3333-1111') then raise exception 'Falha 3d: interno sem o 9 não reconhecido'; end if;
  -- operador tenta criar lead pela conversa: aviso claro
  begin
    perform crm_private.wa_link_lead(e, (select id from public.wa_contacts where wa_id = '5594933331111'));
    if pg_temp.lead('5594933331111') is not null then raise exception 'Falha 3e: wa_link_lead ligou número interno'; end if;
  end;
  -- conversa interna continua registrada (só não vira lead)
  if pg_temp.conv('5594933331111') is null then raise exception 'Falha 3f: conversa interna sumiu'; end if;
end $$;

-- 4. Passagem do agente: conclui sozinha quando a equipe responde depois dela
do $$ declare e uuid := (select company_id from fx); c uuid; t uuid; v_lead uuid; begin
  perform pg_temp.entra('wamid.T4', '5594977772004', 'Quero comprar à vista, qual o preço?', interval '3 minutes');
  c := pg_temp.conv('5594977772004'); v_lead := pg_temp.lead('5594977772004');
  perform public.wa_agent_assign(c, 'Quer preço à vista', true);
  select id into t from public.crm_records where company_id = e and kind = 'tasks' and data->>'source' = 'agent_handoff' and data->>'conversationId' = c::text;
  if t is null then raise exception 'Falha 4a: passagem sem tarefa'; end if;
  -- mensagem da equipe de ANTES da passagem (chegou atrasada): não conclui
  perform pg_temp.equipe('wamid.T4old', '5594977772004', interval '2 minutes');
  if (select data->>'done' from public.crm_records where id = t) = 'true' then raise exception 'Falha 4b: concluiu com mensagem anterior à tarefa'; end if;
  -- mensagem do agente: não conclui
  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status)
  values (e, c, 'outbound', 'agent', 'text', 'Já chamei o atendente!', 'queued');
  if (select data->>'done' from public.crm_records where id = t) = 'true' then raise exception 'Falha 4c: mensagem do agente concluiu a tarefa'; end if;
  -- atendente responde pelo celular da loja: conclui e registra atividade
  perform pg_temp.equipe('wamid.T4new', '5594977772004', interval '-1 minute'); -- (now() é o início da transação; a tarefa usa clock_timestamp)
  if (select data->>'done' from public.crm_records where id = t) is distinct from 'true' then raise exception 'Falha 4d: tarefa não concluiu com a resposta da equipe'; end if;
  if (select data->>'done_by' from public.crm_records where id = t) is distinct from 'auto' then raise exception 'Falha 4e: sem marca de conclusão automática'; end if;
  if not exists (select 1 from public.crm_records where company_id = e and kind = 'activity' and data->>'leadId' = v_lead::text and data->>'text' like 'Tarefa concluída sozinha%') then
    raise exception 'Falha 4f: sem atividade da conclusão'; end if;
end $$;

-- 5. Mensagem pelo CRM também conclui; só a tarefa daquela conversa
do $$ declare e uuid := (select company_id from fx); c5 uuid; c6 uuid; t5 uuid; t6 uuid; begin
  perform pg_temp.entra('wamid.T5', '5594977772005', 'Tem a X16?', interval '1 minute');
  perform pg_temp.entra('wamid.T6', '5594977772006', 'Tem a M8?', interval '1 minute');
  c5 := pg_temp.conv('5594977772005'); c6 := pg_temp.conv('5594977772006');
  perform public.wa_agent_assign(c5, 'Quer a X16', false);
  perform public.wa_agent_assign(c6, 'Quer a M8', false);
  select id into t5 from public.crm_records where kind = 'tasks' and data->>'conversationId' = c5::text;
  select id into t6 from public.crm_records where kind = 'tasks' and data->>'conversationId' = c6::text;
  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status, sent_by_user_id, created_at)
  values (e, c5, 'outbound', 'crm', 'text', 'Temos sim!', 'queued', 'c3000000-0000-4000-8000-0000000000a1', clock_timestamp() + interval '1 second');
  if (select data->>'done' from public.crm_records where id = t5) is distinct from 'true' then raise exception 'Falha 5a: mensagem pelo CRM não concluiu'; end if;
  if (select data->>'done' from public.crm_records where id = t6) = 'true' then raise exception 'Falha 5b: concluiu a tarefa de outra conversa'; end if;
end $$;

-- 6. Remarketing nunca vai para número interno (loja que virou lead antes desta regra)
do $$ declare e uuid := (select company_id from fx); v_lead uuid; v_k uuid; begin
  insert into public.crm_records (company_id, kind, data) values (e, 'leads',
    jsonb_build_object('name','Loja (antiga)','phone','+5594933331111','stage','Novo lead','created', now() - interval '40 days')) returning id into v_lead;
  v_k := (select id from public.wa_contacts where wa_id = '5594933331111');
  update public.wa_contacts set crm_lead_id = v_lead where id = v_k;
  if exists (select 1 from crm_private.wa_remarketing_elegiveis(e, now() + interval '30 days') x where x.lead_id = v_lead) then
    raise exception 'Falha 6: remarketing para número interno'; end if;
end $$;

-- 7. Funções internas fechadas
do $$ begin
  if has_function_privilege('authenticated', 'crm_private.numeros_internos(uuid)', 'execute')
     or has_function_privilege('anon', 'crm_private.numero_interno(uuid,text)', 'execute') then raise exception 'Falha 7: exposta'; end if;
end $$;

select 'ok: tarefas do agente' as resultado;
rollback;
