-- Login obrigatório e papéis (Parte 1).
-- Papéis: superadmin (Viestro, crm_private.platform_admins: vê e gerencia todas as empresas pelo painel),
-- admin_empresa (crm_members.role = 'admin') e atendente (crm_members.role = 'member').
-- Os valores 'admin'/'member' ficam como estão: dezenas de funções já conferem esses nomes.
-- Mudanças:
--  * fim do cadastro aberto: login sem empresa NÃO cria empresa nova (o Supabase é compartilhado com
--    outros produtos; um usuário de outro produto ganhava uma empresa ao entrar). Convite continua valendo;
--  * superadmin no banco (não só no front): funções crm_admin_* conferem crm_private.is_superadmin();
--  * cada ação do painel fica na auditoria da empresa (actor_kind 'platform_admin').
-- A leitura por empresa continua garantida por RLS (company_id = crm_private.company()) em todas as tabelas.

create table crm_private.platform_admins (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  created_at timestamptz not null default now()
);
revoke all on crm_private.platform_admins from public, anon, authenticated;

-- Jonas (Viestro). Só existe neste projeto; em outro banco não insere nada.
insert into crm_private.platform_admins(user_id)
select id from auth.users where id = 'f41c3910-e987-4749-adb3-d2f1450b59d4'
on conflict do nothing;

create function crm_private.is_superadmin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from crm_private.platform_admins where user_id = (select auth.uid()))
$$;
revoke all on function crm_private.is_superadmin() from public, anon, authenticated;

create function public.crm_is_superadmin() returns boolean
language sql stable security definer set search_path = '' as $$ select crm_private.is_superadmin() $$;
revoke all on function public.crm_is_superadmin() from public, anon, authenticated;
grant execute on function public.crm_is_superadmin() to authenticated;

-- Entrada (mantém o bloqueio do CacauTech que já estava em produção): quem já é membro entra; convite válido vira membro; sem empresa e sem convite = sem acesso.
create or replace function crm_private.bootstrap(p_name text,p_company text,p_niche text,p_invite text default null) returns uuid language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); tid uuid; em text; inv crm_private.invites%rowtype;
begin
 if uid is null then raise exception 'Faça login'; end if;
 -- CacauTech: contas de produtor de cacau não usam o CRM (regra que já estava em produção).
 if exists (select 1 from auth.users where id=uid and coalesce(raw_app_meta_data->>'app','')='cacautech') then
  raise exception 'Esta conta é do CacauTech e não tem acesso ao CRM';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(uid::text,0));
 select company_id into tid from public.crm_members where user_id=uid;
 if tid is not null then return tid; end if;
 select email into em from auth.users where id=uid and email_confirmed_at is not null;
 if em is null then raise exception 'Confirme seu e-mail'; end if;
 if p_invite is not null and p_invite<>'' then
  select * into inv from crm_private.invites where token_hash=encode(extensions.digest(p_invite,'sha256'),'hex') and lower(email)=lower(em) and expires_at>now() for update;
  if not found then raise exception 'Convite inválido ou expirado'; end if;
  tid:=inv.company_id;
  insert into public.crm_members values(uid,tid,left(inv.name,120),em,'member');
  delete from crm_private.invites where token_hash=inv.token_hash;
 else
  raise exception 'Acesso não liberado';
 end if;
 return tid;
end $$;

-- ── Painel do superadmin ───────────────────────────────────────────────────────────────
create function crm_private.exige_superadmin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not crm_private.is_superadmin() then raise exception 'Apenas a Viestro'; end if;
end $$;
revoke all on function crm_private.exige_superadmin() from public, anon, authenticated;

create function public.crm_admin_companies() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_private.exige_superadmin();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', c.id, 'name', c.name, 'niche', c.niche, 'created_at', c.created_at,
      'leads', (select count(*) from public.crm_records r where r.company_id = c.id and r.kind = 'leads'),
      'conversas', (select count(*) from public.wa_conversations w where w.company_id = c.id),
      'members', coalesce((select jsonb_agg(jsonb_build_object('user_id', m.user_id, 'name', m.name, 'email', m.email, 'role', m.role,
                                                               'last_sign_in_at', u.last_sign_in_at,
                                                               'superadmin', exists (select 1 from crm_private.platform_admins a where a.user_id = m.user_id))
                                            order by m.role, m.name)
                           from public.crm_members m left join auth.users u on u.id = m.user_id where m.company_id = c.id), '[]'::jsonb)
    ) order by c.name)
    from public.crm_companies c), '[]'::jsonb);
end $$;

create function public.crm_admin_create_company(p_name text, p_niche text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  perform crm_private.exige_superadmin();
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'Informe o nome da empresa'; end if;
  insert into public.crm_companies(name, niche) values (trim(p_name), left(coalesce(nullif(trim(p_niche), ''), 'Serviços'), 120)) returning id into v_id;
  insert into public.wa_audit_logs(company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (v_id, auth.uid(), 'platform_admin', 'admin.company.create', 'company', v_id);
  return v_id;
end $$;

-- Usuário do Auth pelo e-mail (para ligar quem já tem conta). Só o superadmin.
create function public.crm_admin_user_id(p_email text) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_private.exige_superadmin();
  return (select id from auth.users where lower(email) = lower(trim(p_email)) limit 1);
end $$;

-- Empresa do usuário (null = não é usuário do CRM). A troca de senha só vale para usuário do CRM.
create function public.crm_admin_member_company(p_user uuid) returns uuid
language plpgsql stable security definer set search_path = '' as $$
begin
  perform crm_private.exige_superadmin();
  return (select company_id from public.crm_members where user_id = p_user);
end $$;

-- Cadastra ou atualiza o acesso de um usuário a uma empresa (papel admin = admin_empresa, member = atendente).
create function public.crm_admin_set_member(p_user uuid, p_company uuid, p_name text, p_role text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_email text; v_atual uuid;
begin
  perform crm_private.exige_superadmin();
  if p_role not in ('admin', 'member') then raise exception 'Papel inválido'; end if;
  if length(trim(coalesce(p_name, ''))) not between 1 and 120 then raise exception 'Informe o nome'; end if;
  if not exists (select 1 from public.crm_companies where id = p_company) then raise exception 'Empresa não encontrada'; end if;
  select email into v_email from auth.users where id = p_user;
  if v_email is null then raise exception 'Usuário não encontrado'; end if;
  select company_id into v_atual from public.crm_members where user_id = p_user for update;
  if v_atual is not null and v_atual <> p_company then raise exception 'Este usuário já pertence a outra empresa'; end if;
  if p_user = auth.uid() and p_role <> 'admin' then raise exception 'Você não pode tirar o seu próprio acesso de administrador'; end if;
  insert into public.crm_members(user_id, company_id, name, email, role)
  values (p_user, p_company, trim(p_name), v_email, p_role)
  on conflict (user_id) do update set name = excluded.name, role = excluded.role, email = excluded.email;
  insert into public.wa_audit_logs(company_id, actor_user_id, actor_kind, action, target_type, target_id, metadata)
  values (p_company, auth.uid(), 'platform_admin', case when v_atual is null then 'admin.member.create' else 'admin.member.update' end, 'user', p_user,
          jsonb_build_object('role', p_role));
end $$;

create function public.crm_admin_remove_member(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  perform crm_private.exige_superadmin();
  if p_user = auth.uid() then raise exception 'Você não pode remover o seu próprio acesso'; end if;
  delete from public.crm_members where user_id = p_user returning company_id into v_company;
  if v_company is null then raise exception 'Usuário não encontrado'; end if;
  insert into public.wa_audit_logs(company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (v_company, auth.uid(), 'platform_admin', 'admin.member.remove', 'user', p_user);
end $$;

-- Registro da troca de senha feita pelo painel (a troca em si é pela API de administração do Auth).
create function public.crm_admin_log_password(p_user uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  perform crm_private.exige_superadmin();
  select company_id into v_company from public.crm_members where user_id = p_user;
  if v_company is null then raise exception 'Usuário não encontrado'; end if;
  insert into public.wa_audit_logs(company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (v_company, auth.uid(), 'platform_admin', 'admin.member.password', 'user', p_user);
end $$;

revoke all on function public.crm_admin_companies(), public.crm_admin_create_company(text, text), public.crm_admin_user_id(text),
  public.crm_admin_member_company(uuid), public.crm_admin_set_member(uuid, uuid, text, text), public.crm_admin_remove_member(uuid),
  public.crm_admin_log_password(uuid) from public, anon, authenticated;
grant execute on function public.crm_admin_companies(), public.crm_admin_create_company(text, text), public.crm_admin_user_id(text),
  public.crm_admin_member_company(uuid), public.crm_admin_set_member(uuid, uuid, text, text), public.crm_admin_remove_member(uuid),
  public.crm_admin_log_password(uuid) to authenticated;
