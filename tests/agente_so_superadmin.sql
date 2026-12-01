-- Testes: configuração do agente só para o superadmin (leitura, escrita, histórico) e o servidor
-- (atendimento automático) continua lendo tudo. Transação desfeita no final; nada real.
begin;

insert into auth.users(id,email,email_confirmed_at) values
 ('b0000000-0000-4000-8000-0000000000a1','sa2@example.invalid',now()),
 ('b0000000-0000-4000-8000-0000000000b1','admin2@example.invalid',now()),
 ('b0000000-0000-4000-8000-0000000000b2','atendente2@example.invalid',now());
create temp table emp as
with l as (insert into public.crm_companies(name,niche,settings) values ('Loja Agente','Motos',
  '{"stages":["Novo lead","Em contato","Qualificado","Proposta","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":true,"threshold":75,
    "remarketing":{"enabled":false},
    "agent":{"enabled":true,"mode":"automatico","name":"Bia","tone":"acolhedor","knowledge":"SEGREDO DA BASE: preço da ZUB","sales":"SEGREDO DO ROTEIRO",
             "handoff":"","funnel":"","attendants":["Agna","Cleudo"],"photos":{"ZUB L70":"https://exemplo.invalid/zub.jpg"},"model":"avancado"}}') returning id)
select (select id from l) loja;
grant select on emp to authenticated, service_role;
insert into public.crm_members values
 ('b0000000-0000-4000-8000-0000000000a1',(select loja from emp),'Jonas','sa2@example.invalid','admin'),
 ('b0000000-0000-4000-8000-0000000000b1',(select loja from emp),'Regis','admin2@example.invalid','admin'),
 ('b0000000-0000-4000-8000-0000000000b2',(select loja from emp),'Agna','atendente2@example.invalid','member');
insert into crm_private.platform_admins values ('b0000000-0000-4000-8000-0000000000a1');

-- 1. Atendente: não lê a coluna de configurações; o resumo não traz nenhum texto do agente
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-0000000000b2","role":"authenticated"}',true);
do $$ declare s jsonb; begin
  begin perform settings from public.crm_companies; raise exception 'Falha 1a: leu settings direto';
  exception when insufficient_privilege then null; end;
  if (select name from public.crm_companies) <> 'Loja Agente' then raise exception 'Falha 1b: não lê o nome'; end if;
  s := public.crm_company_settings();
  if s::text like '%SEGREDO%' then raise exception 'Falha 1c: texto do agente vazou: %', s; end if;
  if s->'agent' <> '{"enabled":true,"mode":"automatico","attendants":["Agna","Cleudo"],"models":["ZUB L70"]}'::jsonb then raise exception 'Falha 1d: %', s->'agent'; end if;
  if s->'stages'->>0 <> 'Novo lead' or s->'remarketing' is null then raise exception 'Falha 1e: faltou configuração da equipe'; end if;
  begin perform public.crm_admin_agent_get((select loja from emp)); raise exception 'Falha 1f';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
  begin perform public.crm_admin_agent_save((select loja from emp), '{"enabled":false}'); raise exception 'Falha 1g: atendente alterou';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
end $$;

-- 2. Admin da empresa: salva etapas, mas o agente que mandou é ignorado
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-0000000000b1","role":"authenticated"}',true);
select public.crm_settings('Loja Agente','Motos',
  '{"stages":["Novo lead","Em contato","Qualificado","Proposta","Visita","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":true,"threshold":75,
    "agent":{"enabled":false,"knowledge":"HACK"}}');
do $$ begin
  begin perform public.crm_admin_agent_version(1); raise exception 'Falha 2a';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
end $$;
reset role;
do $$ declare s jsonb; begin
  select settings into s from public.crm_companies where id=(select loja from emp);
  if jsonb_array_length(s->'stages') <> 7 then raise exception 'Falha 2b: etapas não salvaram'; end if;
  if s->'agent'->>'knowledge' <> 'SEGREDO DA BASE: preço da ZUB' or (s->'agent'->>'enabled')::boolean is not true then raise exception 'Falha 2c: admin mexeu no agente: %', s->'agent'; end if;
end $$;
-- Sem agente enviado também não apaga
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-0000000000b1","role":"authenticated"}',true);
select public.crm_settings('Loja Agente','Motos','{"stages":["Novo lead","Em contato","Qualificado","Proposta","Visita","Ganho","Perdido"],"criteria":["a","b","c","d"],"followup":true,"qualify":true,"threshold":75}');
reset role;
do $$ begin
  if (select settings->'agent'->>'sales' from public.crm_companies where id=(select loja from emp)) <> 'SEGREDO DO ROTEIRO' then raise exception 'Falha 2d: agente sumiu'; end if;
end $$;

-- 3. Superadmin: lê tudo, salva (com versão e auditoria) e restaura
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"b0000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ declare g jsonb; v1 bigint; v2 bigint; velho jsonb; begin
  g := public.crm_admin_agent_get((select loja from emp));
  if g->'agent'->>'knowledge' <> 'SEGREDO DA BASE: preço da ZUB' or g->'company'->>'name' <> 'Loja Agente' then raise exception 'Falha 3a'; end if;
  velho := g->'agent';
  v1 := public.crm_admin_agent_save((select loja from emp), velho || '{"knowledge":"Base nova da loja"}', 'Primeira versão');
  v2 := public.crm_admin_agent_save((select loja from emp), velho || '{"knowledge":"Base errada"}', null);
  g := public.crm_admin_agent_get((select loja from emp));
  if jsonb_array_length(g->'versions') <> 2 or (g->'versions'->0->>'id')::bigint <> v2 or g->'versions'->1->>'note' <> 'Primeira versão' then raise exception 'Falha 3b: %', g->'versions'; end if;
  if g->'versions'->0->>'by' <> 'Jonas' then raise exception 'Falha 3c'; end if;
  -- restaurar = salvar de novo o conteúdo da versão escolhida
  perform public.crm_admin_agent_save((select loja from emp), public.crm_admin_agent_version(v1)->'agent', 'Restaurada a versão ' || v1);
  begin perform public.crm_admin_agent_save((select loja from emp), '"texto"'); raise exception 'Falha 3d';
  exception when raise_exception then if sqlerrm <> 'Configuração do agente inválida' then raise; end if; end;
  begin perform public.crm_admin_agent_save(gen_random_uuid(), '{}'); raise exception 'Falha 3e';
  exception when raise_exception then if sqlerrm <> 'Empresa não encontrada' then raise; end if; end;
end $$;
reset role;

-- 4. O servidor (atendimento automático no WhatsApp) segue lendo a configuração completa
set local role service_role;
do $$ begin
  if (select settings->'agent'->>'knowledge' from public.crm_companies where id=(select loja from emp)) <> 'Base nova da loja' then raise exception 'Falha 4: servidor não lê o texto novo'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.wa_audit_logs where action='admin.agent.save' and company_id=(select loja from emp)) <> 3 then raise exception 'Falha 5: auditoria'; end if;
end $$;

create temp table resultado_teste as select 'agente_so_superadmin: todos os testes passaram'::text as resultado;
select * from resultado_teste;
rollback;
