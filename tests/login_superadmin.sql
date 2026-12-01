-- Testes: login obrigatório (sem cadastro aberto), isolamento por empresa e painel do superadmin.
-- Tudo roda numa transação e é desfeito no final. Nunca usa dados reais.
begin;

insert into auth.users(id,email,email_confirmed_at) values
 ('a0000000-0000-4000-8000-0000000000a1','sa-viestro@example.invalid',now()),
 ('a0000000-0000-4000-8000-0000000000b1','admin-loja@example.invalid',now()),
 ('a0000000-0000-4000-8000-0000000000b2','atendente-loja@example.invalid',now()),
 ('a0000000-0000-4000-8000-0000000000c1','admin-outra@example.invalid',now()),
 ('a0000000-0000-4000-8000-0000000000d1','outro-produto@example.invalid',now());

create temp table emp as
with v as (insert into public.crm_companies(name,niche) values ('Viestro Teste','TI') returning id),
     l as (insert into public.crm_companies(name,niche) values ('Loja Teste','Motos') returning id),
     o as (insert into public.crm_companies(name,niche) values ('Outra Teste','Clínica') returning id)
select (select id from v) viestro, (select id from l) loja, (select id from o) outra;
grant select on emp to authenticated, anon;
insert into public.crm_members values
 ('a0000000-0000-4000-8000-0000000000a1',(select viestro from emp),'Jonas','sa-viestro@example.invalid','admin'),
 ('a0000000-0000-4000-8000-0000000000b1',(select loja from emp),'Regis','admin-loja@example.invalid','admin'),
 ('a0000000-0000-4000-8000-0000000000b2',(select loja from emp),'Agna','atendente-loja@example.invalid','member'),
 ('a0000000-0000-4000-8000-0000000000c1',(select outra from emp),'Outra','admin-outra@example.invalid','admin');
insert into crm_private.platform_admins values ('a0000000-0000-4000-8000-0000000000a1');
insert into public.crm_records(company_id,kind,data) values
 ((select loja from emp),'leads','{"name":"Lead da Loja","stage":"Novo lead"}'),
 ((select outra from emp),'leads','{"name":"Lead da Outra","stage":"Novo lead"}');

-- 1. Sem login: nenhuma linha de nenhuma empresa e nenhuma função do painel
set local role anon;
select set_config('request.jwt.claims','',true);
do $$ begin
  begin perform 1 from public.crm_records; raise exception 'Falha 1a: anon leu crm_records'; exception when insufficient_privilege then null; end;
  begin perform 1 from public.crm_companies; raise exception 'Falha 1b: anon leu crm_companies'; exception when insufficient_privilege then null; end;
  begin perform public.crm_admin_companies(); raise exception 'Falha 1c: anon chamou o painel'; exception when insufficient_privilege then null; end;
  begin perform public.crm_bootstrap('x','y','z'); raise exception 'Falha 1d'; exception when insufficient_privilege or raise_exception then if sqlerrm like 'Falha%' then raise; end if; end;
end $$;
reset role;

-- 2. Usuário de outro produto (sem empresa, sem convite) entra: NÃO cria empresa
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000d1","role":"authenticated"}',true);
do $$ begin
  begin perform public.crm_bootstrap('Intruso','Empresa Nova','Teste'); raise exception 'Falha 2a: criou empresa';
  exception when raise_exception then if sqlerrm <> 'Acesso não liberado' then raise exception 'Falha 2b: %', sqlerrm; end if; end;
  if exists (select 1 from public.crm_records) or exists (select 1 from public.crm_companies) then raise exception 'Falha 2c: sem empresa viu dados'; end if;
  if public.crm_is_superadmin() then raise exception 'Falha 2d'; end if;
end $$;
reset role;
do $$ begin
  if exists (select 1 from public.crm_companies where name='Empresa Nova') then raise exception 'Falha 2e: empresa criada'; end if;
end $$;

-- 3. Atendente da loja vê só a loja; não é superadmin; não usa o painel
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000b2","role":"authenticated"}',true);
do $$ begin
  if (select count(*) from public.crm_companies) <> 1 or (select id from public.crm_companies) <> (select loja from emp) then raise exception 'Falha 3a: empresas visíveis'; end if;
  if (select string_agg(data->>'name',',') from public.crm_records where kind='leads') <> 'Lead da Loja' then raise exception 'Falha 3b: leads de outra empresa'; end if;
  if (select count(*) from public.crm_members) <> 2 then raise exception 'Falha 3c: membros de outra empresa'; end if;
  if public.crm_is_superadmin() then raise exception 'Falha 3d'; end if;
  begin perform public.crm_admin_companies(); raise exception 'Falha 3e';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
  begin perform public.crm_admin_set_member('a0000000-0000-4000-8000-0000000000b2',(select loja from emp),'Agna','admin'); raise exception 'Falha 3f: atendente virou admin';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
  begin perform public.crm_admin_user_id('sa-viestro@example.invalid'); raise exception 'Falha 3g';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
end $$;

-- 4. Admin da loja também não usa o painel nem vê a outra empresa
select set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000b1","role":"authenticated"}',true);
do $$ begin
  begin perform public.crm_admin_create_company('Nova','x'); raise exception 'Falha 4a';
  exception when raise_exception then if sqlerrm <> 'Apenas a Viestro' then raise; end if; end;
  if exists (select 1 from public.crm_records where company_id=(select outra from emp)) then raise exception 'Falha 4b'; end if;
end $$;

-- 5. Superadmin: lista todas, cria empresa, cadastra/atualiza/remove usuário; travas de segurança
select set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000a1","role":"authenticated"}',true);
do $$ declare lista jsonb; nova uuid; begin
  if not public.crm_is_superadmin() then raise exception 'Falha 5a'; end if;
  lista := public.crm_admin_companies();
  if jsonb_array_length(lista) <> 3 then raise exception 'Falha 5b: %', jsonb_array_length(lista); end if;
  if (select (e->>'leads')::int from jsonb_array_elements(lista) e where e->>'name'='Loja Teste') <> 1 then raise exception 'Falha 5c'; end if;
  nova := public.crm_admin_create_company('Clínica Nova', 'Saúde');
  if public.crm_admin_user_id('OUTRO-PRODUTO@example.invalid') <> 'a0000000-0000-4000-8000-0000000000d1' then raise exception 'Falha 5d'; end if;
  perform public.crm_admin_set_member('a0000000-0000-4000-8000-0000000000d1', nova, 'Dra. Ana', 'member');
  perform public.crm_admin_set_member('a0000000-0000-4000-8000-0000000000d1', nova, 'Dra. Ana', 'admin');
  if (select role from public.crm_members where user_id='a0000000-0000-4000-8000-0000000000d1') <> 'admin' then raise exception 'Falha 5e'; end if;
  if public.crm_admin_member_company('a0000000-0000-4000-8000-0000000000d1') <> nova then raise exception 'Falha 5f'; end if;
  begin perform public.crm_admin_set_member('a0000000-0000-4000-8000-0000000000d1', (select loja from emp), 'Dra. Ana', 'member'); raise exception 'Falha 5g';
  exception when raise_exception then if sqlerrm <> 'Este usuário já pertence a outra empresa' then raise; end if; end;
  begin perform public.crm_admin_set_member('a0000000-0000-4000-8000-0000000000b2', (select loja from emp), 'Agna', 'dono'); raise exception 'Falha 5h';
  exception when raise_exception then if sqlerrm <> 'Papel inválido' then raise; end if; end;
  begin perform public.crm_admin_remove_member('a0000000-0000-4000-8000-0000000000a1'); raise exception 'Falha 5i';
  exception when raise_exception then if sqlerrm <> 'Você não pode remover o seu próprio acesso' then raise; end if; end;
  perform public.crm_admin_log_password('a0000000-0000-4000-8000-0000000000b2');
  perform public.crm_admin_remove_member('a0000000-0000-4000-8000-0000000000d1');
  if public.crm_admin_member_company('a0000000-0000-4000-8000-0000000000d1') is not null then raise exception 'Falha 5j'; end if;
end $$;
reset role;
do $$ begin
  if (select count(*) from public.wa_audit_logs where actor_kind='platform_admin' and action like 'admin.%') <> 5 then
    raise exception 'Falha 6: auditoria %', (select string_agg(action, ',') from public.wa_audit_logs where actor_kind='platform_admin'); end if;
end $$;

-- 7. Usuário removido perde o acesso na hora
set local role authenticated;
select set_config('request.jwt.claims','{"sub":"a0000000-0000-4000-8000-0000000000d1","role":"authenticated"}',true);
do $$ begin
  if exists (select 1 from public.crm_companies) then raise exception 'Falha 7'; end if;
end $$;
reset role;

create temp table resultado_teste as select 'login_superadmin: todos os testes passaram'::text as resultado;
select * from resultado_teste;
rollback;
