-- Testes: equipe sem resposta, o agente cobre (20261203120000_equipe_sem_resposta.sql).
-- Tudo numa transação desfeita no final. Nunca usa números reais.
begin;

insert into auth.users(id,email,email_confirmed_at) values ('c2000000-0000-4000-8000-0000000000a1','cobre@example.invalid',now());
create temp table fx as
with co as (insert into public.crm_companies(name,niche,settings) values ('Loja Cobre','Motos',
  '{"stages":["Novo lead","Em contato","Visita","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":false,"threshold":75,"wa_auto_lead":true,
    "agent":{"enabled":true,"mode":"automatico","name":"Bia","tone":"acolhedor","knowledge":"Loja de motos elétricas. Rua A, 10. Garantia de 1 ano.","handoff":""}}') returning id),
     ch as (insert into public.crm_channels(company_id,provider,external_id,label,enabled) select id,'whatsapp','998000111','WA',true from co returning id, company_id),
     acc as (insert into public.wa_accounts(company_id,crm_channel_id,phone_number_id,waba_id,phone_e164,connection_status)
             select ch.company_id, ch.id, '998000111','998000222','+5594900008888','connected' from ch returning id, company_id)
select acc.id account_id, acc.company_id from acc;
grant select on fx to authenticated, service_role;

create function pg_temp.entra(p_wamid text, p_wa text, p_body text, p_ago interval) returns void language plpgsql as $$ begin
  perform public.wa_ingest(jsonb_build_array(jsonb_build_object('type','message','key','998000111:msg:'||p_wamid,'phone_number_id','998000111',
    'payload', jsonb_build_object('wa_id',p_wa,'name','Cliente','wamid',p_wamid,
      'ts', to_char((now() - p_ago) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body',p_body))));
  perform crm_private.wa_run_events(50);
end $$;
create function pg_temp.equipe(p_wamid text, p_wa text, p_ago interval) returns void language plpgsql as $$ begin
  perform public.wa_ingest(jsonb_build_array(jsonb_build_object('type','echo','key','998000111:echo:'||p_wamid,'phone_number_id','998000111',
    'payload', jsonb_build_object('wa_id',p_wa,'wamid',p_wamid,
      'ts', to_char((now() - p_ago) at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body','BOM DIA, COMO PODERIA LHE AJUDAR?'))));
  perform crm_private.wa_run_events(50);
end $$;
create function pg_temp.conv(p_wa text) returns uuid language sql as $$
  select c.id from public.wa_conversations c join public.wa_contacts k on k.id = c.contact_id where k.wa_id = p_wa
$$;
create function pg_temp.candidata(p_wa text) returns boolean language sql as $$
  select exists (select 1 from public.wa_agent_candidates(2, 50) x where x.conversation_id = pg_temp.conv(p_wa))
$$;

-- 1. Sem team_timeout (como antes): equipe falou → agente calado mesmo com o cliente esperando
do $$ declare v uuid; begin
  perform pg_temp.equipe('wamid.E1', '5594977771001', interval '3 minutes');
  perform pg_temp.entra('wamid.C1', '5594977771001', 'Qual é o endereço pfv', interval '2 minutes');
  v := pg_temp.conv('5594977771001');
  if pg_temp.candidata('5594977771001') then raise exception 'Falha 1a: sem tempo configurado o agente não devia cobrir'; end if;
  if public.wa_agent_send(v, (select last_inbound_at from public.wa_conversations where id = v), 'Rua A, 10.', false, null, 10) is not null then
    raise exception 'Falha 1b: envio passou sem tempo configurado'; end if;
  if public.wa_agent_cobertura_espera() is not null then raise exception 'Falha 1c: espera sem tempo configurado'; end if;
end $$;

-- 2. Com team_timeout 45 s: o mesmo caso passa a ser do agente (cliente esperando há 2 min)
update public.crm_companies set settings = jsonb_set(settings, '{agent,team_timeout}', '45') where id = (select company_id from fx);
do $$ declare v uuid; m uuid; begin
  v := pg_temp.conv('5594977771001');
  if not pg_temp.candidata('5594977771001') then raise exception 'Falha 2a: equipe demorou e o agente não cobriu'; end if;
  m := public.wa_agent_send(v, (select last_inbound_at from public.wa_conversations where id = v), 'Fica na Rua A, 10.', false, null, 10);
  if m is null then raise exception 'Falha 2b: envio da cobertura não saiu'; end if;
  -- respondida: não é mais candidata
  if pg_temp.candidata('5594977771001') then raise exception 'Falha 2c: continuou candidata depois da resposta'; end if;
end $$;

-- 3. Dentro do tempo da equipe: espera (e a função diz quanto falta)
do $$ declare s int; begin
  perform pg_temp.equipe('wamid.E3', '5594977771003', interval '2 minutes');
  perform pg_temp.entra('wamid.C3', '5594977771003', 'Quanto custa?', interval '10 seconds');
  if pg_temp.candidata('5594977771003') then raise exception 'Falha 3a: cobriu antes do tempo da equipe'; end if;
  s := public.wa_agent_cobertura_espera();
  if s is null or s not between 30 and 40 then raise exception 'Falha 3b: espera % (esperado ~35 s)', s; end if;
  -- conversa nova sem a equipe: o agente responde na hora, ninguém espera os 45 s
  perform pg_temp.entra('wamid.C3n', '5594977771033', 'Oi', interval '5 seconds');
  if public.wa_agent_cobertura_espera() not between 30 and 40 then raise exception 'Falha 3d: conversa sem a equipe entrou na espera'; end if;
  if not pg_temp.candidata('5594977771033') then raise exception 'Falha 3e: conversa normal deixou de ser do agente'; end if;
  -- a equipe respondeu a tempo: nada para cobrir
  perform pg_temp.equipe('wamid.E3b', '5594977771003', interval '1 second');
  if pg_temp.candidata('5594977771003') then raise exception 'Falha 3c: cobriu com a equipe respondendo'; end if;
end $$;

-- 4. Passagem (pausa de 24 h): o agente cobre depois do tempo; pausa manual, limite diário e atendente seguram
do $$ declare v uuid; begin
  perform pg_temp.entra('wamid.C4', '5594977771004', 'Mandei o comprovante', interval '2 minutes');
  v := pg_temp.conv('5594977771004');
  insert into public.wa_agent_state (conversation_id, company_id, paused_until, paused_reason, handoff_at, updated_at)
  values (v, (select company_id from fx), now() + interval '23 hours', 'Cliente enviou comprovante', now() - interval '1 hour', now());
  if not pg_temp.candidata('5594977771004') then raise exception 'Falha 4a: passagem sem resposta da equipe não foi coberta'; end if;
  update public.wa_agent_state set paused_until = 'infinity', paused_reason = 'Pausado pela equipe' where conversation_id = v;
  if pg_temp.candidata('5594977771004') then raise exception 'Falha 4b: cobriu com pausa manual'; end if;
  update public.wa_agent_state set paused_until = now() + interval '23 hours', paused_reason = 'Limite diário de respostas automáticas' where conversation_id = v;
  if pg_temp.candidata('5594977771004') then raise exception 'Falha 4c: cobriu com limite diário'; end if;
  update public.wa_agent_state set paused_reason = 'Conversa de atendente da equipe' where conversation_id = v;
  if pg_temp.candidata('5594977771004') then raise exception 'Falha 4d: cobriu conversa de atendente'; end if;
  if public.wa_agent_send(v, (select last_inbound_at from public.wa_conversations where id = v), 'Oi', false, null, 10) is not null then
    raise exception 'Falha 4e: envio passou com conversa de atendente'; end if;
end $$;

-- 5. Mensagem velha (mais de 15 min) não é coberta; tempo inválido desliga
do $$ begin
  perform pg_temp.equipe('wamid.E5', '5594977771005', interval '30 minutes');
  perform pg_temp.entra('wamid.C5', '5594977771005', 'oi', interval '20 minutes');
  if pg_temp.candidata('5594977771005') then raise exception 'Falha 5a: cobriu mensagem de 20 min atrás'; end if;
  update public.crm_companies set settings = jsonb_set(settings, '{agent,team_timeout}', '5') where id = (select company_id from fx);
  if crm_private.espera_da_equipe((select settings->'agent' from public.crm_companies where id = (select company_id from fx))) is not null then
    raise exception 'Falha 5b: tempo de 5 s aceito'; end if;
  if pg_temp.candidata('5594977771001') or public.wa_agent_cobertura_espera() is not null then raise exception 'Falha 5c'; end if;
  update public.crm_companies set settings = jsonb_set(settings, '{agent,team_timeout}', '"abc"') where id = (select company_id from fx);
  if crm_private.espera_da_equipe((select settings->'agent' from public.crm_companies where id = (select company_id from fx))) is not null then
    raise exception 'Falha 5d: texto aceito como tempo'; end if;
end $$;

-- 6. Funções internas fechadas; a espera só para o servidor
do $$ begin
  if has_function_privilege('authenticated', 'public.wa_agent_cobertura_espera()', 'execute')
     or has_function_privilege('anon', 'crm_private.equipe_demorou(uuid,jsonb)', 'execute') then raise exception 'Falha 6a: exposta'; end if;
  if not has_function_privilege('service_role', 'public.wa_agent_cobertura_espera()', 'execute') then raise exception 'Falha 6b'; end if;
end $$;

select 'equipe_sem_resposta: ok' as resultado;
rollback;
