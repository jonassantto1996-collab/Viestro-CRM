-- Índices nas chaves estrangeiras apontadas pelo Supabase Advisors (auditoria de 01/12/2026, item 6).
-- Sem eles, apagar/atualizar uma conversa ou mensagem obriga o banco a varrer a tabela inteira para
-- conferir as referências. Tabelas pequenas hoje: a criação é instantânea.
create index if not exists wa_agent_state_company_conversation_idx on public.wa_agent_state (company_id, conversation_id);
-- O índice só por empresa ficou redundante (o novo começa por company_id) e nunca foi usado.
drop index if exists public.wa_agent_state_company;
create index if not exists wa_remarketing_sends_conversation_idx on public.wa_remarketing_sends (conversation_id) where conversation_id is not null;
create index if not exists wa_remarketing_sends_message_idx on public.wa_remarketing_sends (message_id) where message_id is not null;
create index if not exists wa_team_alerts_company_conversation_idx on public.wa_team_alerts (company_id, conversation_id);
