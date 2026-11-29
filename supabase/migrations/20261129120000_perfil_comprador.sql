-- Perfil do comprador no lead (todas as empresas, todos os campos opcionais), para LTV, público
-- semelhante na Meta e melhoria do agente. Sem tabela nova: fica no próprio lead (crm_records.data):
--   profile    = {city, gender, age, use, payment, interest, bought}
--   profile_by = {campo: 'team' | 'agent'}  (quem preencheu cada campo)
--   won_at     = quando o lead entrou em Ganho (para o tempo médio até a venda)
-- Regras (o banco decide, não a tela nem a IA):
--  * valores conferidos: opções fixas para gênero/idade/uso/pagamento; texto curto sem número longo,
--    e-mail ou link (não guarda CPF/telefone por engano);
--  * crm_save (equipe): só muda os campos que a pessoa mexeu (profile_touched) e marca como 'team';
--    uma tela aberta há tempo não apaga o que o agente preencheu depois;
--  * wa_agent_profile (agente, só service_role): só lead ligado à conversa; só preenche campo vazio
--    ou que o próprio agente preencheu; nunca o da equipe; nunca apaga; nunca o modelo comprado;
--    registra atividade e auditoria só quando muda.
-- Substitui crm_private.save mantendo tudo o que ela já fazia (mesma assinatura e permissões).

create function crm_private.perfil_limpo(p jsonb) returns jsonb
language sql immutable set search_path = '' as $$
  select coalesce(jsonb_object_agg(k, v), '{}'::jsonb) from (
    select k, case
      when k = 'gender'  then case when x in ('feminino', 'masculino', 'outro') then x end
      when k = 'age'     then case when x in ('ate_25', '26_35', '36_50', 'mais_50') then x end
      when k = 'use'     then case when x in ('trabalho', 'dia_a_dia', 'passeio', 'filho', 'pais', 'outro') then x end
      when k = 'payment' then case when x in ('a_vista', 'cartao', 'financiamento', 'troca', 'outro') then x end
      else case when length(t) between 1 and 80 and t !~ '\d[\d.\s-]{5,}\d' and t !~* '(@|https?:|www\.)' then t end
    end v
    from (
      select k, x, left(btrim(regexp_replace(regexp_replace(x, '[[:cntrl:]<>]', ' ', 'g'), '\s+', ' ', 'g')), 80) t
      from (select key k, value #>> '{}' x from jsonb_each(case when jsonb_typeof(p) = 'object' then p else '{}'::jsonb end)
            where jsonb_typeof(value) = 'string' and key in ('city', 'gender', 'age', 'use', 'payment', 'interest', 'bought')) a
    ) b
  ) c where v is not null
$$;
revoke all on function crm_private.perfil_limpo(jsonb) from public, anon, authenticated;

create or replace function crm_private.save(p_kind text,p_data jsonb) returns uuid language plpgsql security definer set search_path='' as $$
declare tid uuid:=crm_private.company(); rid uuid; d jsonb:=p_data; s jsonb; old jsonb; sc int; new_record boolean; stage text;
 prof jsonb; por jsonb; novo jsonb; k text;
begin
 if tid is null then raise exception 'Faça login'; end if;
 if p_kind not in ('leads','campaigns','tasks') or jsonb_typeof(d)<>'object' or octet_length(d::text)>20000 then raise exception 'Dados inválidos'; end if;
 select settings into s from public.crm_companies where id=tid for share;
 new_record:=coalesce(d->>'id','')='';
 if new_record then rid:=gen_random_uuid(); else
  rid:=(d->>'id')::uuid;
  select data into old from public.crm_records where id=rid and company_id=tid and kind=p_kind for update;
  if not found then raise exception 'Registro não encontrado'; end if;
 end if;
 if p_kind='leads' then
  if length(trim(coalesce(d->>'name','')))=0 or coalesce((d->>'value')::numeric,0)<0 then raise exception 'Nome ou valor inválido'; end if;
  if coalesce(d->>'campaignId','')<>'' and not exists(select 1 from public.crm_records where id=(d->>'campaignId')::uuid and company_id=tid and kind='campaigns') then raise exception 'Campanha inválida'; end if;
  d:=jsonb_set(d,'{checks}',(select jsonb_agg(coalesce(d->'checks'->i='true'::jsonb,false)) from generate_series(0,3) i));
  select count(*)*25 into sc from jsonb_array_elements(d->'checks') x where x='true'::jsonb;
  stage:=case when new_record then s->'stages'->>0 else d->>'stage' end;
  if not s->'stages' ? stage then raise exception 'Etapa inválida'; end if;
  if coalesce((s->>'qualify')::boolean,false) and sc>=(s->>'threshold')::int and s->'stages' ? 'Qualificado' and stage not in ('Ganho','Perdido') and (select ordinality from jsonb_array_elements_text(s->'stages') with ordinality where value=stage)<(select ordinality from jsonb_array_elements_text(s->'stages') with ordinality where value='Qualificado') then stage:='Qualificado'; end if;
  d:=d||jsonb_build_object('score',sc,'stage',stage);
  -- Perfil do comprador: parte do que está no banco e aplica só os campos que a equipe mexeu.
  novo:=crm_private.perfil_limpo(d->'profile');
  if new_record then
   prof:=novo;
   select coalesce(jsonb_object_agg(x,'team'),'{}'::jsonb) into por from jsonb_object_keys(prof) x;
  else
   prof:=crm_private.perfil_limpo(old->'profile');
   por:=case when jsonb_typeof(old->'profile_by')='object' then old->'profile_by' else '{}'::jsonb end;
   for k in select distinct t from jsonb_array_elements_text(case when jsonb_typeof(d->'profile_touched')='array' then d->'profile_touched' else '[]'::jsonb end) t
            where t in ('city','gender','age','use','payment','interest','bought') loop
    prof:=case when novo ? k then prof||jsonb_build_object(k,novo->k) else prof-k end;
    por:=por||jsonb_build_object(k,'team');
   end loop;
  end if;
  d:=(d-'profile_touched')||jsonb_build_object('profile',prof,'profile_by',por);
  -- Data do Ganho: marcada na entrada em Ganho; mantida enquanto continuar em Ganho; sai se reabrir.
  if stage='Ganho' then
   d:=(d-'won_at')||case when not new_record and old->>'stage'='Ganho' then case when old ? 'won_at' then jsonb_build_object('won_at',old->'won_at') else '{}'::jsonb end else jsonb_build_object('won_at',now()) end;
  else d:=d-'won_at'; end if;
 elsif p_kind='campaigns' then
  if length(trim(coalesce(d->>'name','')))=0 or coalesce((d->>'spend')::numeric,-1)<0 then raise exception 'Campanha inválida'; end if;
 else
  if length(trim(coalesce(d->>'title','')))=0 or coalesce(d->>'due','')!~'^\d{4}-\d{2}-\d{2}$' then raise exception 'Tarefa inválida'; end if;
 end if;
 d:=d||jsonb_build_object('id',rid,'created',coalesce(old->'created',to_jsonb(now())),'updated',now());
 insert into public.crm_records(id,company_id,kind,data) values(rid,tid,p_kind,d) on conflict(id) do update set data=excluded.data,updated_at=now();
 if new_record and p_kind='leads' then
  if coalesce((s->>'followup')::boolean,false) then
   insert into public.crm_records(company_id,kind,data) values(tid,'tasks',jsonb_build_object('title','Primeiro contato · '||(d->>'name'),'leadId',rid,'due',(current_date+1)::text,'done',false,'owner',coalesce(d->>'owner','Equipe'),'created',now()));
  end if;
  insert into public.crm_records(company_id,kind,data) values(tid,'activity',jsonb_build_object('text','Novo lead: '||(d->>'name'),'created',now()));
 end if;
 return rid;
end $$;

-- Agente preenche o perfil (modo automático, na mesma chamada da resposta).
create function public.wa_agent_profile(p_conversation uuid, p_profile jsonb)
returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_company uuid; v_lead uuid; v_data jsonb; v_prof jsonb; v_por jsonb; v_novo jsonb; v_mud text[] := '{}'; r record;
begin
  select c.company_id, k.crm_lead_id into v_company, v_lead
  from public.wa_conversations c join public.wa_contacts k on k.id = c.contact_id and k.company_id = c.company_id
  where c.id = p_conversation;
  if v_lead is null then return false; end if;

  select data into v_data from public.crm_records
  where id = v_lead and company_id = v_company and kind = 'leads' for update;
  if v_data is null then return false; end if;

  v_novo := crm_private.perfil_limpo(p_profile) - 'bought';
  v_prof := crm_private.perfil_limpo(v_data->'profile');
  v_por := case when jsonb_typeof(v_data->'profile_by') = 'object' then v_data->'profile_by' else '{}'::jsonb end;
  for r in select key, value from jsonb_each_text(v_novo)
           order by array_position(array['city', 'gender', 'age', 'use', 'payment', 'interest'], key) loop
    continue when v_por->>r.key = 'team' or v_prof->>r.key is not distinct from r.value;
    v_prof := v_prof || jsonb_build_object(r.key, r.value);
    v_por := v_por || jsonb_build_object(r.key, 'agent');
    v_mud := v_mud || r.key;
  end loop;
  if cardinality(v_mud) = 0 then return false; end if;

  update public.crm_records
  set data = data || jsonb_build_object('profile', v_prof, 'profile_by', v_por, 'profile_at', now(), 'updated', now()),
      updated_at = now()
  where id = v_lead;

  insert into public.crm_records (company_id, kind, data)
  values (v_company, 'activity', jsonb_build_object('text', 'Agente preencheu o perfil de ' || left(coalesce(nullif(trim(v_data->>'name'), ''), 'lead'), 80) || ': ' ||
    (select string_agg(case m when 'city' then 'cidade' when 'gender' then 'gênero' when 'age' then 'faixa de idade' when 'use' then 'uso'
                              when 'payment' then 'forma de pagamento' when 'interest' then 'modelo de interesse' else m end, ', ' order by o)
     from unnest(v_mud) with ordinality u(m, o)),
    'leadId', v_lead, 'created', now()));
  insert into public.wa_audit_logs (company_id, actor_user_id, actor_kind, action, target_type, target_id)
  values (v_company, null, 'agent', 'agent.profile', 'lead', v_lead);
  return true;
end $$;

revoke all on function public.wa_agent_profile(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.wa_agent_profile(uuid, jsonb) to service_role;
