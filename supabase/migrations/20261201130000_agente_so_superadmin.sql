-- Configuração do agente de IA só para o superadmin (Parte 2).
-- O agente continua guardado em crm_companies.settings.agent (o atendimento automático, o alerta, o
-- remarketing e as funções do banco seguem lendo do mesmo lugar, pelo servidor, sem mudança).
-- O que muda é quem lê e quem escreve:
--  * usuário logado NÃO lê mais a coluna settings direto (privilégio por coluna). As configurações da
--    empresa chegam por crm_company_settings(), que troca o agente por um resumo sem texto nenhum
--    (ligado, modo, atendentes e nomes dos modelos com foto: o que a tela da equipe precisa);
--  * crm_settings (admin da empresa) não altera mais o agente: mantém o que está salvo, mesmo que a
--    chamada mande outro;
--  * só o superadmin lê e altera o agente (crm_admin_agent_*), e cada versão salva fica guardada
--    em crm_private.agent_versions para restaurar.

-- 1. Leitura direta: só as colunas sem configuração
revoke select on public.crm_companies from authenticated;
grant select (id, name, niche, created_at) on public.crm_companies to authenticated;

create function crm_private.agente_publico(a jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select case when jsonb_typeof(a) = 'object' then jsonb_strip_nulls(jsonb_build_object(
    'enabled', a->'enabled',
    'mode', a->'mode',
    'attendants', case when jsonb_typeof(a->'attendants') = 'array' then a->'attendants' end,
    'models', case when jsonb_typeof(a->'photos') = 'object' then (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from jsonb_object_keys(a->'photos') k) end
  )) end
$$;
revoke all on function crm_private.agente_publico(jsonb) from public, anon, authenticated;

create function public.crm_company_settings() returns jsonb
language sql stable security definer set search_path = '' as $$
  select (settings - 'agent') || case when settings ? 'agent' then jsonb_build_object('agent', crm_private.agente_publico(settings->'agent')) else '{}'::jsonb end
  from public.crm_companies where id = crm_private.company()
$$;
revoke all on function public.crm_company_settings() from public, anon, authenticated;
grant execute on function public.crm_company_settings() to authenticated;

-- 2. Configurações pelo admin da empresa: igual a antes, mas o agente salvo nunca muda por aqui.
create or replace function crm_private.settings(p_name text,p_niche text,p_settings jsonb) returns void language plpgsql security definer set search_path='' as $$
declare tid uuid:=crm_private.company(); s jsonb:=p_settings; atual jsonb;
begin
 if not crm_private.is_admin() then raise exception 'Apenas administradores'; end if;
 select settings into atual from public.crm_companies where id=tid for update;
 if jsonb_typeof(s->'stages') is distinct from 'array' or jsonb_array_length(s->'stages') not between 3 and 8 or not(s->'stages' ?& array['Ganho','Perdido']) or jsonb_typeof(s->'criteria') is distinct from 'array' or jsonb_array_length(s->'criteria')<>4 or coalesce((s->>'threshold')::int,0) not between 25 and 100 or jsonb_typeof(s->'followup') is distinct from 'boolean' or jsonb_typeof(s->'qualify') is distinct from 'boolean' then raise exception 'Configurações inválidas'; end if;
 if (select count(distinct value) from jsonb_array_elements_text(s->'stages'))<>jsonb_array_length(s->'stages') or exists(select 1 from jsonb_array_elements_text(s->'stages') where length(trim(value)) not between 1 and 35) or exists(select 1 from jsonb_array_elements_text(s->'criteria') where length(trim(value)) not between 1 and 100) then raise exception 'Etapas ou critérios inválidos'; end if;
 if exists(select 1 from public.crm_records where company_id=tid and kind='leads' and not(s->'stages' ? (data->>'stage'))) then raise exception 'Mova os leads antes de remover a etapa'; end if;
 -- Agente: só o superadmin altera (crm_admin_agent_save). Aqui fica sempre o que já estava salvo.
 s:=(s-'agent')||case when atual ? 'agent' then jsonb_build_object('agent',atual->'agent') else '{}'::jsonb end;
 update public.crm_companies set name=left(coalesce(nullif(trim(p_name),''),name),120),niche=left(coalesce(p_niche,niche),120),settings=s where id=tid;
end $$;

-- 3. Histórico de versões do agente (para restaurar)
create table crm_private.agent_versions (
  id         bigint generated always as identity primary key,
  company_id uuid not null references public.crm_companies(id) on delete cascade,
  agent      jsonb not null check (jsonb_typeof(agent) = 'object' and octet_length(agent::text) <= 60000),
  saved_by   uuid references auth.users(id) on delete set null,
  saved_at   timestamptz not null default now(),
  note       text check (length(note) <= 200)
);
create index agent_versions_company_idx on crm_private.agent_versions(company_id, saved_at desc);
revoke all on crm_private.agent_versions from public, anon, authenticated;

-- Ponto de partida: a configuração de hoje de cada empresa.
insert into crm_private.agent_versions(company_id, agent, note)
select id, settings->'agent', 'Configuração antes da mudança de 01/12/2026'
from public.crm_companies where jsonb_typeof(settings->'agent') = 'object';

-- 4. Painel do superadmin
create function public.crm_admin_agent_get(p_company uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform crm_private.exige_superadmin();
  select jsonb_build_object(
    'company', jsonb_build_object('id', c.id, 'name', c.name, 'niche', c.niche,
                                  'stages', c.settings->'stages', 'criteria', c.settings->'criteria'),
    'agent', coalesce(c.settings->'agent', '{}'::jsonb),
    'versions', coalesce((select jsonb_agg(jsonb_build_object('id', v.id, 'saved_at', v.saved_at, 'note', v.note,
                                                              'by', coalesce(m.name, u.email, 'Viestro'),
                                                              'knowledge_len', length(coalesce(v.agent->>'knowledge', ''))) order by v.saved_at desc, v.id desc)
                          from (select * from crm_private.agent_versions where company_id = c.id order by saved_at desc, id desc limit 30) v
                          left join public.crm_members m on m.user_id = v.saved_by
                          left join auth.users u on u.id = v.saved_by), '[]'::jsonb))
  into r from public.crm_companies c where c.id = p_company;
  if r is null then raise exception 'Empresa não encontrada'; end if;
  return r;
end $$;

create function public.crm_admin_agent_version(p_id bigint) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform crm_private.exige_superadmin();
  select jsonb_build_object('company_id', company_id, 'agent', agent, 'saved_at', saved_at) into r from crm_private.agent_versions where id = p_id;
  if r is null then raise exception 'Versão não encontrada'; end if;
  return r;
end $$;

-- Salva o agente da empresa e guarda a versão. A validação dos campos é a mesma da tela (agenteValido, na rota).
create function public.crm_admin_agent_save(p_company uuid, p_agent jsonb, p_note text default null) returns bigint
language plpgsql security definer set search_path = '' as $$
declare v_id bigint;
begin
  perform crm_private.exige_superadmin();
  if jsonb_typeof(p_agent) is distinct from 'object' or octet_length(p_agent::text) > 60000 then raise exception 'Configuração do agente inválida'; end if;
  update public.crm_companies set settings = jsonb_set(settings, '{agent}', p_agent) where id = p_company;
  if not found then raise exception 'Empresa não encontrada'; end if;
  insert into crm_private.agent_versions(company_id, agent, saved_by, note)
  values (p_company, p_agent, auth.uid(), left(nullif(trim(p_note), ''), 200)) returning id into v_id;
  insert into public.wa_audit_logs(company_id, actor_user_id, actor_kind, action, target_type, metadata)
  values (p_company, auth.uid(), 'platform_admin', 'admin.agent.save', 'agent', jsonb_build_object('version', v_id));
  return v_id;
end $$;

revoke all on function public.crm_admin_agent_get(uuid), public.crm_admin_agent_version(bigint), public.crm_admin_agent_save(uuid, jsonb, text)
  from public, anon, authenticated;
grant execute on function public.crm_admin_agent_get(uuid), public.crm_admin_agent_version(bigint), public.crm_admin_agent_save(uuid, jsonb, text)
  to authenticated;
