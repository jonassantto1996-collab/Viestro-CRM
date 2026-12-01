-- Testes: perfil do comprador (crm_save pela equipe, wa_agent_profile pelo agente) e data do Ganho.
-- Tudo roda numa transação e é desfeito no final. Nunca usa números reais.
begin;
-- Empresa de teste: o cadastro aberto acabou (20261201120000), então os testes criam a empresa e o admin direto.
create function pg_temp.crm_bootstrap(p_name text, p_company text, p_niche text) returns uuid language plpgsql security definer set search_path = '' as $fx$
declare tid uuid; em text;
begin
  select company_id into tid from public.crm_members where user_id = auth.uid();
  if tid is not null then return tid; end if;
  select email into em from auth.users where id = auth.uid();
  insert into public.crm_companies(name, niche) values (p_company, p_niche) returning id into tid;
  insert into public.crm_members values (auth.uid(), tid, p_name, em, 'admin');
  return tid;
end $fx$;

insert into auth.users(id,email,email_confirmed_at) values
 ('cccccccc-0000-4000-8000-00000000f001','pf-admin-a@example.invalid',now()),
 ('dddddddd-0000-4000-8000-00000000f002','pf-admin-b@example.invalid',now());
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select pg_temp.crm_bootstrap('Admin A','Loja Perfil Teste','Motos');
select set_config('request.jwt.claims','{"sub":"dddddddd-0000-4000-8000-00000000f002","role":"authenticated"}',true);
select pg_temp.crm_bootstrap('Admin B','Loja B Perfil','Motos');
reset role;

update public.crm_companies set settings = settings || '{"wa_auto_lead":true}'
  where id = (select company_id from public.crm_members where user_id='cccccccc-0000-4000-8000-00000000f001');

create temp table fx as
with ca as (select company_id id from public.crm_members where user_id='cccccccc-0000-4000-8000-00000000f001'),
     ch as (insert into public.crm_channels(company_id,provider,external_id,label,enabled)
            select id,'whatsapp','996000111','WA Perfil',true from ca returning id, company_id),
     acc as (insert into public.wa_accounts(company_id,crm_channel_id,phone_number_id,waba_id,phone_e164,connection_status)
             select ch.company_id, ch.id, '996000111','996000222','+5594900006666','connected' from ch returning id, company_id)
select acc.id account_id, acc.company_id from acc;

-- Cliente manda mensagem: lead automático ligado à conversa
select public.wa_ingest(jsonb_build_array(jsonb_build_object('type','message','key','996000111:msg:wamid.PF1','phone_number_id','996000111',
  'payload', jsonb_build_object('wa_id','5594977770000','name','Cliente Perfil','wamid','wamid.PF1',
    'ts', to_char((now() - interval '30 seconds') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'),'type','text','body','Sou de Redenção, quero uma pra trabalhar'))));
select crm_private.wa_run_events(50);

create temp table ids as
select c.id conv, k.crm_lead_id lead from public.wa_conversations c join public.wa_contacts k on k.id=c.contact_id join fx on fx.company_id=c.company_id;
grant select on ids to authenticated;

do $$ declare v_conv uuid; v_lead uuid; d jsonb; n int; begin
  select conv, lead into v_conv, v_lead from ids;
  if v_lead is null then raise exception 'fixture: conversa sem lead'; end if;

  -- 1. Agente preenche só valores válidos; nunca o modelo comprado; ignora campo desconhecido e CPF/telefone
  if not public.wa_agent_profile(v_conv, '{"city":"Redenção","use":"trabalho","gender":"robo","age":"","bought":"ZUB L70","interest":"123.456.789-00","cpf":"12345678900"}') then raise exception 'Falha 1a'; end if;
  select data into d from public.crm_records where id=v_lead;
  if d->'profile' <> '{"city":"Redenção","use":"trabalho"}'::jsonb then raise exception 'Falha 1b: %', d->'profile'; end if;
  if d->'profile_by' <> '{"city":"agent","use":"agent"}'::jsonb then raise exception 'Falha 1c: %', d->'profile_by'; end if;
  if not exists (select 1 from public.crm_records r join fx on fx.company_id=r.company_id where r.kind='activity' and r.data->>'text' = 'Agente preencheu o perfil de Cliente Perfil: cidade, uso') then raise exception 'Falha 1d: atividade'; end if;
  if not exists (select 1 from public.wa_audit_logs a join fx on fx.company_id=a.company_id where a.action='agent.profile' and a.target_id=v_lead) then raise exception 'Falha 1e: auditoria'; end if;

  -- 2. Nada novo = não grava nem registra atividade
  select count(*) into n from public.crm_records r join fx on fx.company_id=r.company_id where r.kind='activity';
  if public.wa_agent_profile(v_conv, '{"city":"Redenção"}') then raise exception 'Falha 2a: gravou sem mudança'; end if;
  if public.wa_agent_profile(v_conv, '{}') then raise exception 'Falha 2b'; end if;
  if (select count(*) from public.crm_records r join fx on fx.company_id=r.company_id where r.kind='activity') <> n then raise exception 'Falha 2c'; end if;

  -- 3. Agente pode corrigir o que ele mesmo preencheu e completar campo vazio
  if not public.wa_agent_profile(v_conv, '{"city":"Xinguara","payment":"cartao","interest":"ZUB L70"}') then raise exception 'Falha 3a'; end if;
  select data into d from public.crm_records where id=v_lead;
  if d->'profile' <> '{"city":"Xinguara","use":"trabalho","payment":"cartao","interest":"ZUB L70"}'::jsonb then raise exception 'Falha 3b: %', d->'profile'; end if;

  -- 4. Conversa inexistente
  if public.wa_agent_profile(gen_random_uuid(), '{"city":"Belém"}') then raise exception 'Falha 4'; end if;
end $$;

-- 5. Equipe edita pela tela: só os campos mexidos mudam e viram da equipe; a tela velha não apaga o do agente
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select public.crm_save('leads', (select (data - 'profile_by') || '{"profile":{"city":"Marabá"},"profile_touched":["city","gender"]}'
                                  from public.crm_records where id=(select lead from ids)));
reset role;
do $$ declare v_conv uuid; v_lead uuid; d jsonb; begin
  select conv, lead into v_conv, v_lead from ids;
  select data into d from public.crm_records where id=v_lead;
  if d->'profile' <> '{"city":"Marabá","use":"trabalho","payment":"cartao","interest":"ZUB L70"}'::jsonb then raise exception 'Falha 5a: %', d->'profile'; end if;
  if d->>'profile_touched' is not null then raise exception 'Falha 5b: profile_touched gravado'; end if;
  if d->'profile_by'->>'city' <> 'team' or d->'profile_by'->>'gender' <> 'team' or d->'profile_by'->>'use' <> 'agent' then raise exception 'Falha 5c: %', d->'profile_by'; end if;

  -- 6. Agente nunca sobrescreve o que a equipe preencheu (nem o que a equipe apagou de propósito)
  if not public.wa_agent_profile(v_conv, '{"city":"Redenção","gender":"masculino","use":"passeio"}') then raise exception 'Falha 6a'; end if;
  select data into d from public.crm_records where id=v_lead;
  if d->'profile'->>'city' <> 'Marabá' or d->'profile' ? 'gender' or d->'profile'->>'use' <> 'passeio' then raise exception 'Falha 6b: %', d->'profile'; end if;
end $$;

-- 7. Ganho: marca won_at na entrada, mantém enquanto continua Ganho, sai se reabrir; valor e modelo comprado gravam
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select public.crm_save('leads', (select data || '{"stage":"Ganho","value":12990,"profile":{"bought":"ZUB L70"},"profile_touched":["bought"],"won_at":"2020-01-01T00:00:00Z"}'
                                  from public.crm_records where id=(select lead from ids)));
reset role;
create temp table ganho1 as select data->>'won_at' w from public.crm_records where id=(select lead from ids);
do $$ declare d jsonb; begin
  select data into d from public.crm_records where id=(select lead from ids);
  if d->>'stage' <> 'Ganho' or (d->>'value')::numeric <> 12990 or d->'profile'->>'bought' <> 'ZUB L70' then raise exception 'Falha 7a: %', d; end if;
  if d->>'won_at' is null or (d->>'won_at')::timestamptz < now() - interval '1 minute' then raise exception 'Falha 7b: won_at %', d->>'won_at'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select public.crm_save('leads', (select data || '{"won_at":"2020-01-01T00:00:00Z","notes":"cliente voltou"}' from public.crm_records where id=(select lead from ids)));
reset role;
do $$ begin
  if (select data->>'won_at' from public.crm_records where id=(select lead from ids)) is distinct from (select w from ganho1) then raise exception 'Falha 7c: won_at mudou'; end if;
end $$;
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select public.crm_save('leads', (select data || '{"stage":"Em contato"}' from public.crm_records where id=(select lead from ids)));
reset role;
do $$ begin
  if (select data ? 'won_at' from public.crm_records where id=(select lead from ids)) then raise exception 'Falha 7d: won_at ficou ao reabrir'; end if;
end $$;

-- 8. Lead novo pela tela: perfil limpo e marcado como da equipe
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"cccccccc-0000-4000-8000-00000000f001","role":"authenticated"}',true);
select public.crm_save('leads','{"name":"Lead Balcão","profile":{"city":" Parauapebas ","age":"36_50","payment":"pix"}}');
reset role;
do $$ declare d jsonb; begin
  select r.data into d from public.crm_records r join fx on fx.company_id=r.company_id where r.kind='leads' and r.data->>'name'='Lead Balcão';
  if d->'profile' <> '{"city":"Parauapebas","age":"36_50"}'::jsonb or d->'profile_by' <> '{"city":"team","age":"team"}'::jsonb then raise exception 'Falha 8: %', d; end if;
end $$;

-- 9. Só o servidor chama o agente; outra empresa não enxerga o lead
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"dddddddd-0000-4000-8000-00000000f002","role":"authenticated"}',true);
do $$ begin
  begin perform public.wa_agent_profile((select conv from ids), '{"city":"x"}'); raise exception 'Falha 9a: usuário chamou';
  exception when insufficient_privilege then null; end;
  begin perform public.crm_save('leads', jsonb_build_object('id',(select lead from ids),'name','Invasor','stage','Novo lead','profile_touched','["city"]'));
    raise exception 'Falha 9b: editou lead de outra empresa';
  exception when raise_exception then if sqlerrm like 'Falha 9b%' then raise; end if; end;
end $$;
reset role;

create temp table resultado_teste as select 'perfil_comprador: todos os testes passaram'::text as resultado;
select * from resultado_teste;
rollback;
