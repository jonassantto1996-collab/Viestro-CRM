-- Testes: melhorias do agente (20261202120000): mensagens em partes, retomada em 24 h, visita + lembrete,
-- pós-venda, registro de passagens, agente com a loja fechada e remarketing medido em vendas.
-- Tudo numa transação desfeita no final. Nunca usa números reais.
begin;

insert into auth.users(id,email,email_confirmed_at) values ('c1000000-0000-4000-8000-0000000000a1','melhorias@example.invalid',now());
create temp table fx as
with co as (insert into public.crm_companies(name,niche,settings) values ('Loja Melhorias','Motos',
  '{"stages":["Novo lead","Em contato","Visita","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":false,"threshold":75,"wa_auto_lead":true,
    "agent":{"enabled":true,"mode":"automatico","name":"Bia","tone":"acolhedor","knowledge":"Loja de motos elétricas. Rua A, 10. Garantia de 1 ano.","handoff":"","followup":true,
             "store_hours":true,"office_days":"seg-sab","office_start":"08:00","office_end":"18:00"}}') returning id),
     ch as (insert into public.crm_channels(company_id,provider,external_id,label,enabled) select id,'whatsapp','997000111','WA',true from co returning id, company_id),
     acc as (insert into public.wa_accounts(company_id,crm_channel_id,phone_number_id,waba_id,phone_e164,connection_status)
             select ch.company_id, ch.id, '997000111','997000222','+5594900007777','connected' from ch returning id, company_id)
select acc.id account_id, acc.company_id from acc;
insert into public.crm_members values ('c1000000-0000-4000-8000-0000000000a1',(select company_id from fx),'Jonas','melhorias@example.invalid','admin');
grant select on fx to authenticated, service_role;

select public.wa_ingest(jsonb_build_array(jsonb_build_object('type','message','key','997000111:msg:wamid.ME1','phone_number_id','997000111',
  'payload', jsonb_build_object('wa_id','5594977770011','name','Ana Cliente','wamid','wamid.ME1',
    'ts', to_char((now() - interval '30 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body','Oi, tem a ZUB?'))));
select crm_private.wa_run_events(50);
create temp table ids as select c.id conv, c.last_inbound_at inb, k.crm_lead_id lead, c.account_id acc
  from public.wa_conversations c join public.wa_contacts k on k.id=c.contact_id join fx on fx.company_id=c.company_id;
grant select on ids to authenticated, service_role;

-- Loja "aberta" o tempo todo neste teste (a regra de horário tem teste próprio no item 6)
update public.crm_companies set settings = jsonb_set(settings, '{agent,office_end}', '"23:59"') || '{}'::jsonb where id=(select company_id from fx);
update public.crm_companies set settings = jsonb_set(settings, '{agent,office_start}', '"00:00"') where id=(select company_id from fx);
update public.crm_companies set settings = jsonb_set(settings, '{agent,office_days}', '"seg-sab"') where id=(select company_id from fx);

-- 1. Resposta em partes
do $$ declare v_conv uuid; v_in timestamptz; m1 uuid; m2 uuid; m3 uuid; n int; begin
  select conv, inb into v_conv, v_in from ids;
  m1 := public.wa_agent_send(v_conv, v_in, 'Tem sim! A ZUB L70 está com pronta entrega.', false, null, 10);
  if m1 is null then raise exception 'Falha 1a: 1ª parte não saiu'; end if;
  m2 := public.wa_agent_send_part(v_conv, v_in, 'Vai usar pra trabalho ou dia a dia?', 2, 3);
  if m2 is null then raise exception 'Falha 1b: 2ª parte não saiu'; end if;
  if public.wa_agent_send_part(v_conv, v_in, 'Vai usar pra trabalho ou dia a dia?', 2, 3) is not null then raise exception 'Falha 1c: parte repetida'; end if;
  if public.wa_agent_send_part(v_conv, v_in, 'quarta', 4, 3) is not null then raise exception 'Falha 1d: 4ª parte'; end if;
  if (select next_run from public.wa_outbox where message_id = m2) < now() + interval '2 seconds' then raise exception 'Falha 1e: sem pausa de digitação'; end if;
  if public.wa_agent_send_part(v_conv, v_in - interval '1 minute', 'outra', 3, 3) is not null then raise exception 'Falha 1f: parte de outra mensagem'; end if;
end $$;

-- 2. Retomada: 3 h depois da nossa última mensagem; depois 20 h após a do cliente; nunca com a equipe
do $$ declare v_conv uuid; v_in timestamptz; r record; m uuid; begin
  select conv, inb into v_conv, v_in from ids;
  if exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv) then raise exception 'Falha 2a: retomou cedo'; end if;
  -- passa o tempo: nossa última mensagem foi há 4 h, a do cliente há 4 h e 1 min
  update public.wa_conversations set last_inbound_at = now() - interval '4 hours 1 minute', last_outbound_at = now() - interval '4 hours',
         service_window_expires_at = now() + interval '20 hours' where id = v_conv;
  update public.wa_agent_state set last_answered_inbound_at = now() - interval '4 hours 1 minute', updated_at = now() - interval '4 hours' where conversation_id = v_conv;
  select * into r from public.wa_agent_followup_candidates(20) where conversation_id = v_conv;
  if r.step is distinct from 1 then raise exception 'Falha 2b: passo %', r.step; end if;
  -- desligado na empresa: não retoma
  update public.crm_companies set settings = jsonb_set(settings, '{agent,followup}', 'false') where id=(select company_id from fx);
  if exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv) then raise exception 'Falha 2c: retomou desligado'; end if;
  if public.wa_agent_followup_send(v_conv, r.last_inbound_at, 1, 'Oi!') is not null then raise exception 'Falha 2d'; end if;
  update public.crm_companies set settings = jsonb_set(settings, '{agent,followup}', 'true') where id=(select company_id from fx);
  m := public.wa_agent_followup_send(v_conv, r.last_inbound_at, 1, 'Ficou alguma dúvida sobre a ZUB? Posso te mandar a foto 😊');
  if m is null then raise exception 'Falha 2e: retomada não saiu'; end if;
  if public.wa_agent_followup_send(v_conv, r.last_inbound_at, 1, 'de novo') is not null then raise exception 'Falha 2f: retomada repetida'; end if;
  if exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv) then raise exception 'Falha 2g: passo 2 antes de 20 h'; end if;
  -- 21 h depois da mensagem do cliente: passo 2
  update public.wa_conversations set last_inbound_at = now() - interval '21 hours', service_window_expires_at = now() + interval '3 hours' where id = v_conv;
  update public.wa_agent_state set last_answered_inbound_at = now() - interval '21 hours', followup_inbound_at = now() - interval '21 hours' where conversation_id = v_conv;
  select * into r from public.wa_agent_followup_candidates(20) where conversation_id = v_conv;
  if r.step is distinct from 2 then raise exception 'Falha 2h: passo 2 = %', r.step; end if;
  -- agente decide não retomar (texto vazio): não tenta mais
  if public.wa_agent_followup_send(v_conv, r.last_inbound_at, 2, '') is not null then raise exception 'Falha 2i'; end if;
  if exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv) then raise exception 'Falha 2j: continuou depois de desistir'; end if;
  -- cliente respondeu: zera o ciclo; equipe respondendo bloqueia
  update public.wa_conversations set last_inbound_at = now() - interval '5 hours', last_outbound_at = now() - interval '4 hours',
         service_window_expires_at = now() + interval '19 hours' where id = v_conv;
  update public.wa_agent_state set last_answered_inbound_at = now() - interval '5 hours' where conversation_id = v_conv;
  if not exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv and step = 1) then raise exception 'Falha 2k: novo ciclo'; end if;
  insert into public.wa_messages (company_id, conversation_id, direction, source, message_type, body, message_status, created_at)
  values ((select company_id from fx), v_conv, 'outbound', 'app_echo', 'text', 'Oi, aqui é a Agna', 'sent', now() - interval '3 hours');
  if exists (select 1 from public.wa_agent_followup_candidates(20) where conversation_id = v_conv) then raise exception 'Falha 2l: retomou por cima da equipe'; end if;
end $$;

-- 3. Visita vira tarefa (uma só por lead) e lembrete na véspera
do $$ declare v_conv uuid; v_lead uuid; t1 uuid; t2 uuid; v_amanha date := (now() at time zone 'America/Sao_Paulo')::date + 1; r record; res text; begin
  select conv, lead into v_conv, v_lead from ids;
  t1 := public.wa_agent_schedule_visit(v_conv, v_amanha + 1, 'tarde', null, '🗓️ Visita · Ana Cliente (depois de amanhã à tarde)');
  if t1 is null then raise exception 'Falha 3a: visita não agendada'; end if;
  t2 := public.wa_agent_schedule_visit(v_conv, v_amanha, 'manha', '09:30', '🗓️ Visita · Ana Cliente (amanhã às 09:30)');
  if t2 <> t1 then raise exception 'Falha 3b: remarcar criou outra tarefa'; end if;
  if (select data->>'due' from public.crm_records where id = t1) <> v_amanha::text or (select data->'visit'->>'time' from public.crm_records where id = t1) <> '09:30' then raise exception 'Falha 3c'; end if;
  if public.wa_agent_schedule_visit(v_conv, v_amanha + 40, 'tarde', null, 'longe') is not null then raise exception 'Falha 3d: data longe demais'; end if;
  if public.wa_agent_schedule_visit(v_conv, v_amanha - 3, 'tarde', null, 'passado') is not null then raise exception 'Falha 3e: data passada'; end if;
  select * into r from public.wa_visit_reminders_due(50) where task_id = t1;
  if r.task_id is null or r.lead_name is null then raise exception 'Falha 3f: lembrete não listado'; end if;
  -- janela fechada: não manda, mas marca para não repetir
  update public.wa_conversations set service_window_expires_at = now() - interval '1 minute' where id = v_conv;
  res := public.wa_visit_remind(t1, 'Oi, Ana! Lembrete da visita amanhã.');
  if res <> 'janela_fechada' then raise exception 'Falha 3g: %', res; end if;
  if exists (select 1 from public.wa_visit_reminders_due(50) where task_id = t1) then raise exception 'Falha 3h: lembrete repetiria'; end if;
  -- remarcou: lembra de novo, agora com a janela aberta
  perform public.wa_agent_schedule_visit(v_conv, v_amanha, 'tarde', null, '🗓️ Visita · Ana Cliente (amanhã à tarde)');
  update public.wa_conversations set service_window_expires_at = now() + interval '10 hours' where id = v_conv;
  if public.wa_visit_remind(t1, 'Oi, Ana! Passando pra lembrar da sua visita amanhã à tarde 😊') <> 'enviado' then raise exception 'Falha 3i'; end if;
  if (select count(*) from public.wa_outbox where idempotency_key like 'visit-remind:' || t1 || '%') <> 1 then raise exception 'Falha 3j'; end if;
end $$;

-- 4. Pós-venda: só com a empresa ligada; texto com janela aberta; modelo aprovado com ela fechada; senão pula
do $$ declare v_lead uuid; v_conv uuid; r record; res text; begin
  select lead, conv into v_lead, v_conv from ids;
  update public.crm_records set data = data || jsonb_build_object('stage','Ganho','won_at', now() - interval '3 days','profile', '{"bought":"ZUB L70"}'::jsonb) where id = v_lead;
  if exists (select 1 from public.wa_post_sale_due(50) where lead_id = v_lead) then raise exception 'Falha 4a: pós-venda desligado enviou'; end if;
  update public.crm_companies set settings = jsonb_set(settings, '{agent,post_sale}', 'true') where id=(select company_id from fx);
  select * into r from public.wa_post_sale_due(50) where lead_id = v_lead;
  if r.step <> 'chegada' or not r.window_open or r.bought <> 'ZUB L70' then raise exception 'Falha 4b: %', row_to_json(r); end if;
  res := public.wa_post_sale_send(v_lead, 'chegada', r.conversation_id, 'Oi, Ana! Tudo certo com a sua ZUB L70?', 'pos_venda_chegada', '["Ana"]');
  if res <> 'texto' then raise exception 'Falha 4c: %', res; end if;
  if public.wa_post_sale_send(v_lead, 'chegada', r.conversation_id, 'de novo', 'pos_venda_chegada', '["Ana"]') <> 'ja_tratado' then raise exception 'Falha 4d'; end if;
  -- 8 dias: avaliação com a janela fechada e sem modelo aprovado = pula
  update public.crm_records set data = data || jsonb_build_object('won_at', now() - interval '8 days') where id = v_lead;
  update public.wa_conversations set service_window_expires_at = now() - interval '1 hour' where id = v_conv;
  select * into r from public.wa_post_sale_due(50) where lead_id = v_lead and step = 'avaliacao';
  if r.window_open then raise exception 'Falha 4e'; end if;
  if public.wa_post_sale_send(v_lead, 'avaliacao', r.conversation_id, 'x', 'pos_venda_avaliacao', '["Ana"]') <> 'pulado' then raise exception 'Falha 4f'; end if;
  -- 31 dias: indicação com modelo aprovado
  insert into public.wa_templates(company_id, account_id, name, language, category, status, components)
  values ((select company_id from fx), (select acc from ids), 'pos_venda_indicacao', 'pt_BR', 'MARKETING', 'APPROVED',
          '[{"type":"BODY","text":"Oi, {{1}}! Já faz um mês da sua compra."}]');
  update public.crm_records set data = data || jsonb_build_object('won_at', now() - interval '31 days') where id = v_lead;
  select * into r from public.wa_post_sale_due(50) where lead_id = v_lead and step = 'indicacao';
  if public.wa_post_sale_send(v_lead, 'indicacao', r.conversation_id, 'x', 'pos_venda_indicacao', '["Ana"]') <> 'modelo' then raise exception 'Falha 4g'; end if;
  if (select body from public.wa_messages m join public.wa_post_sale_sends s on s.message_id = m.id where s.lead_id = v_lead and s.step = 'indicacao') <> 'Oi, Ana! Já faz um mês da sua compra.' then raise exception 'Falha 4h: corpo do modelo'; end if;
  -- quem pediu para sair não recebe
  update public.crm_records set data = data || jsonb_build_object('won_at', now() - interval '2 days', 'marketing_opt_out', true) where id = v_lead;
  delete from public.wa_post_sale_sends where lead_id = v_lead;
  if exists (select 1 from public.wa_post_sale_due(50) where lead_id = v_lead) then raise exception 'Falha 4i: opt-out recebeu'; end if;
end $$;

-- 5. Cada passagem para a equipe fica registrada (lacunas)
do $$ declare v_conv uuid; n int; begin
  select conv into v_conv from ids;
  select count(*) into n from crm_private.agent_handoffs where conversation_id = v_conv;
  perform public.wa_agent_pause(v_conv, 'Cliente pediu boleto');
  update public.wa_agent_state set handoff_at = null where conversation_id = v_conv; -- na mesma transação now() não muda
  perform public.wa_agent_pause(v_conv, 'Cliente perguntou o preço');
  if (select count(*) from crm_private.agent_handoffs where conversation_id = v_conv) <> n + 2 then raise exception 'Falha 5a: passagens não registradas'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"c1000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ begin
  begin perform public.crm_admin_agent_gaps((select company_id from fx), 7); raise exception 'Falha 5b: não superadmin leu lacunas';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
end $$;
reset role;
insert into crm_private.platform_admins values ('c1000000-0000-4000-8000-0000000000a1');
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"c1000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ begin
  if jsonb_array_length(public.crm_admin_agent_gaps((select company_id from fx), 7)) < 2 then raise exception 'Falha 5c'; end if;
end $$;
reset role;

-- 6. Loja fechada + "voltar a atender": passagem (24 h) e resposta antiga da equipe não seguram o agente; pausa manual segura
do $$ declare a jsonb; v_conv uuid; begin
  select conv into v_conv from ids;
  a := '{"after_hours":true,"store_hours":true,"office_days":"seg-sex","office_start":"08:00","office_end":"18:00"}';
  if not crm_private.loja_aberta(a, '2026-12-02 15:00:00-03') then raise exception 'Falha 6a: quarta 15h aberta'; end if;
  if crm_private.loja_aberta(a, '2026-12-02 19:00:00-03') then raise exception 'Falha 6b: quarta 19h fechada'; end if;
  if crm_private.loja_aberta(a, '2026-12-05 10:00:00-03') then raise exception 'Falha 6c: sábado fechado (seg-sex)'; end if;
  if not crm_private.loja_aberta(a || '{"office_days":"seg-sab"}', '2026-12-05 10:00:00-03') then raise exception 'Falha 6d: sábado aberto (seg-sab)'; end if;
  -- loja fechada agora (expediente impossível), opção ligada
  a := '{"after_hours":true,"store_hours":true,"office_days":"seg-sex","office_start":"23:58","office_end":"23:59"}';
  if crm_private.agente_pausado(now() + interval '20 hours', a) then raise exception 'Falha 6e: passagem segurou com a loja fechada'; end if;
  if not crm_private.agente_pausado('infinity', a) then raise exception 'Falha 6f: pausa manual não segurou'; end if;
  if not crm_private.agente_pausado(now() + interval '20 hours', a || '{"after_hours":false}') then raise exception 'Falha 6g: sem a opção, passagem segura'; end if;
  -- equipe respondeu há 3 h (teste 2): com a loja fechada e a opção, o agente volta; sem a opção, fica quieto
  if crm_private.equipe_falou(v_conv, a) then raise exception 'Falha 6h: equipe há 3 h segurou com a loja fechada'; end if;
  if not crm_private.equipe_falou(v_conv, a || '{"after_hours":false}') then raise exception 'Falha 6i: regra de 12 h sumiu'; end if;
end $$;

-- 7. Remarketing medido em vendas (lead do envio virou Ganho depois)
insert into public.wa_remarketing_sends (company_id, lead_id, contact_id, conversation_id, account_id, attempt, template_name, day, outcome, created_at)
select company_id, (select lead from ids), null, (select conv from ids), (select acc from ids), 1, 'remarketing_parcela', current_date - 5, 'responded', now() - interval '5 days' from fx;
update public.crm_records set data = data || jsonb_build_object('stage','Ganho','won_at', now() - interval '1 day') where id = (select lead from ids);
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"c1000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ declare r record; begin
  select * into r from public.crm_remarketing_results(90) where template_name = 'remarketing_parcela';
  if r.enviados <> 1 or r.responderam <> 1 or r.vendas <> 1 then raise exception 'Falha 7: %', row_to_json(r); end if;
  begin perform public.wa_agent_followup_candidates(5); raise exception 'Falha 7b: usuário chamou função do servidor';
  exception when insufficient_privilege then null; end;
end $$;
reset role;

create temp table resultado_teste as select 'agente_melhorias: todos os testes passaram'::text as resultado;
select * from resultado_teste;
rollback;
