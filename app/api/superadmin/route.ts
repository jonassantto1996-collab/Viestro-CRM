import {serviceClient, sessionClient} from '@/lib/supabase/server';
import {reply, body, sameOrigin} from '@/lib/http';
import {ehSuperadmin} from '@/lib/superadmin';
import {agenteValido} from '@/lib/agente.mjs';
import {agruparLacunas} from '@/lib/agente-extra.mjs';

export const dynamic = 'force-dynamic';

// Painel do superadmin (Viestro): empresas e usuários de todas as empresas.
// Dupla trava: a rota confere o superadmin e cada função crm_admin_* confere de novo no banco
// (com a sessão de quem chamou). A chave secreta só cria usuário e troca senha (API do Auth).
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const senhaOk = (s: unknown) => typeof s === 'string' && s.length >= 10 && s.length <= 200;
const ERROS_DO_BANCO = ['Apenas a Viestro', 'Papel inválido', 'Informe o nome', 'Informe o nome da empresa', 'Empresa não encontrada', 'Usuário não encontrado',
  'Este usuário já pertence a outra empresa', 'Você não pode remover o seu próprio acesso', 'Você não pode tirar o seu próprio acesso de administrador',
  'Versão não encontrada', 'Configuração do agente inválida'];
const msg = (e: any) => ERROS_DO_BANCO.find(m => String(e?.message || '').includes(m)) || 'Não foi possível concluir. Tente de novo.';

async function sessao() {
  const db = await sessionClient();
  const {data: {user}} = await db.auth.getUser();
  if (!user) return {erro: reply({error: 'Faça login para continuar.'}, 401)};
  if (!(await ehSuperadmin(db, user))) return {erro: reply({error: 'Disponível só para a Viestro.'}, 403)};
  return {db, user};
}

export async function GET() {
  try {
    const s = await sessao();
    if (s.erro) return s.erro;
    const {data, error} = await s.db.rpc('crm_admin_companies');
    if (error) throw error;
    return reply({empresas: data || []});
  } catch {
    return reply({error: 'Não foi possível carregar as empresas.'}, 500);
  }
}

export async function POST(req: Request) {
  try {
    if (!sameOrigin(req)) return reply({error: 'Origem inválida'}, 403);
    const s = await sessao();
    if (s.erro) return s.erro;
    const {db} = s;
    const b = await body(req, 80000); // o agente completo (base + roteiro + fotos) passa de 30 kB
    switch (b.action) {
      case 'create_company': {
        const {data, error} = await db.rpc('crm_admin_create_company', {p_name: String(b.name || '').slice(0, 120), p_niche: String(b.niche || '').slice(0, 120)});
        if (error) return reply({error: msg(error)}, 400);
        return reply({ok: true, id: data});
      }
      case 'create_user': {
        const email = String(b.email || '').trim().toLowerCase(), nome = String(b.name || '').trim().slice(0, 120);
        if (!UUID.test(String(b.company)) || !EMAIL.test(email) || !nome || !['admin', 'member'].includes(b.role)) return reply({error: 'Preencha empresa, nome, e-mail e papel.'}, 400);
        // Já tem conta (o Supabase é compartilhado com outros produtos)? Liga a conta existente, sem mexer na senha.
        let {data: id} = await db.rpc('crm_admin_user_id', {p_email: email});
        let criado = false;
        if (!id) {
          if (!senhaOk(b.password)) return reply({error: 'Senha inicial com pelo menos 10 caracteres.'}, 400);
          const {data, error} = await serviceClient().auth.admin.createUser({email, password: b.password, email_confirm: true, user_metadata: {name: nome}});
          if (error || !data.user) return reply({error: 'Não foi possível criar o login. Confira o e-mail.'}, 400);
          id = data.user.id; criado = true;
        }
        const {error} = await db.rpc('crm_admin_set_member', {p_user: id, p_company: b.company, p_name: nome, p_role: b.role});
        if (error) {
          // Não deixa login solto se o vínculo falhou.
          if (criado) await serviceClient().auth.admin.deleteUser(id as string).catch(() => null);
          return reply({error: msg(error)}, 400);
        }
        return reply({ok: true, existente: !criado});
      }
      case 'set_role': {
        if (!UUID.test(String(b.user)) || !UUID.test(String(b.company))) return reply({error: 'Dados inválidos'}, 400);
        const {error} = await db.rpc('crm_admin_set_member', {p_user: b.user, p_company: b.company, p_name: String(b.name || '').slice(0, 120), p_role: b.role});
        if (error) return reply({error: msg(error)}, 400);
        return reply({ok: true});
      }
      case 'remove_member': {
        if (!UUID.test(String(b.user))) return reply({error: 'Dados inválidos'}, 400);
        const {error} = await db.rpc('crm_admin_remove_member', {p_user: b.user});
        if (error) return reply({error: msg(error)}, 400);
        return reply({ok: true});
      }
      case 'reset_password': {
        if (!UUID.test(String(b.user))) return reply({error: 'Dados inválidos'}, 400);
        if (!senhaOk(b.password)) return reply({error: 'Nova senha com pelo menos 10 caracteres.'}, 400);
        // Só usuário do CRM (nunca a conta de alguém de outro produto que não está aqui).
        const {data: empresa, error: e1} = await db.rpc('crm_admin_member_company', {p_user: b.user});
        if (e1 || !empresa) return reply({error: 'Usuário não encontrado no CRM.'}, 404);
        const {error} = await serviceClient().auth.admin.updateUserById(b.user, {password: b.password});
        if (error) return reply({error: 'Não foi possível trocar a senha.'}, 400);
        await db.rpc('crm_admin_log_password', {p_user: b.user});
        return reply({ok: true});
      }
      // ── Agente de IA (só aqui; a equipe da empresa não lê nem altera) ──
      case 'agent_get': {
        if (!UUID.test(String(b.company))) return reply({error: 'Dados inválidos'}, 400);
        const {data, error} = await db.rpc('crm_admin_agent_get', {p_company: b.company});
        if (error) return reply({error: msg(error)}, 400);
        return reply(data);
      }
      // O que o agente não soube resolver (passagens para a equipe), agrupado por tema.
      case 'agent_gaps': {
        if (!UUID.test(String(b.company))) return reply({error: 'Dados inválidos'}, 400);
        const dias = [7, 14, 30].includes(Number(b.days)) ? Number(b.days) : 7;
        const {data, error} = await db.rpc('crm_admin_agent_gaps', {p_company: b.company, p_days: dias});
        if (error) return reply({error: msg(error)}, 400);
        const itens = (data || []) as {reason: string | null}[];
        return reply({dias, total: itens.length, grupos: agruparLacunas(itens.map(i => ({reason: i.reason || ''})))});
      }
      case 'agent_save':
      case 'agent_restore': {
        if (!UUID.test(String(b.company))) return reply({error: 'Dados inválidos'}, 400);
        let agente = b.agent, nota = String(b.note || '').slice(0, 200);
        if (b.action === 'agent_restore') {
          const {data: v, error} = await db.rpc('crm_admin_agent_version', {p_id: Number(b.version)});
          if (error || !v) return reply({error: msg(error)}, 400);
          if ((v as any).company_id !== b.company) return reply({error: 'Versão de outra empresa.'}, 400);
          agente = (v as any).agent;
          nota = `Restaurada a versão de ${new Date((v as any).saved_at).toLocaleString('pt-BR', {timeZone: 'America/Sao_Paulo'})}`;
        }
        // Mesma validação da tela antiga (tamanhos, horário, atendentes, telefones, fotos, modelo).
        if (!agente || typeof agente !== 'object' || !agenteValido(agente)) return reply({error: 'Revise os campos do agente.'}, 400);
        const {data, error} = await db.rpc('crm_admin_agent_save', {p_company: b.company, p_agent: agente, p_note: nota || null});
        if (error) return reply({error: msg(error)}, 400);
        return reply({ok: true, version: data});
      }
      default:
        return reply({error: 'Ação inválida'}, 400);
    }
  } catch {
    return reply({error: 'Não foi possível concluir. Tente de novo.'}, 400);
  }
}
