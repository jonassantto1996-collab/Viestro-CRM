import {sessionClient} from '@/lib/supabase/server';
import {reply,body,sameOrigin} from '@/lib/http';
import {settingsValid} from '@/lib/validation';
import {agentePublico} from '@/lib/agente.mjs';
import {lerTudo} from '@/lib/paginar.mjs';
import {ehSuperadmin} from '@/lib/superadmin';
export const dynamic='force-dynamic';
async function identity(db:any){const {data:{user}}=await db.auth.getUser();return user;}
// Configurações da empresa para a tela: o agente vem só como resumo (sem prompt). Depois da migration
// 20261201130000 o banco já entrega assim (crm_company_settings) e a coluna settings não é mais legível
// pela sessão; antes dela, lê a coluna e resume aqui.
async function settingsDaEmpresa(db:any,companyId:string){const r=await db.rpc('crm_company_settings');if(!r.error)return {settings:r.data,protegido:true};const {data,error}=await db.from('crm_companies').select('settings').eq('id',companyId).single();if(error)throw error;const s={...(data.settings||{})};if(s.agent)s.agent=agentePublico(s.agent);else delete s.agent;return {settings:s,protegido:false,completo:data.settings};}
async function bootstrap(db:any,user:any,invite?:string){const m=user.user_metadata||{};const {error}=await db.rpc('crm_bootstrap',{p_name:m.name||user.email?.split('@')[0]||'Usuário',p_company:m.company||'Minha empresa',p_niche:m.niche||'Serviços',p_invite:invite||m.invite||null});if(error)throw error;}
// Sem login = nada (a tela mostra só o login). Logado sem empresa (ex.: usuário de outro produto do Supabase) = sem acesso.
export async function GET(){try{const db=await sessionClient(),u=await identity(db);if(!u)return reply({user:null});try{await bootstrap(db,u)}catch(e:any){if(/Acesso não liberado|não tem acesso ao CRM/.test(String(e?.message)))return reply({user:null,noAccess:true,email:u.email});throw e}const {data:member,error:me}=await db.from('crm_members').select('*').eq('user_id',u.id).single();if(me)throw me;
 // Registros por tipo: leads, tarefas e campanhas inteiros (em páginas de 1.000, o teto do Supabase por consulta);
 // atividades só as 30 últimas. Antes vinha tudo numa consulta só de 1.000 e os leads antigos sumiam da tela.
 const cid=member.company_id;
 const porTipo=(kind:string,max:number)=>lerTudo((de:number,ate:number)=>db.from('crm_records').select('id,data').eq('company_id',cid).eq('kind',kind).order('created_at',{ascending:false}).order('id').range(de,ate),{max});
 const results=await Promise.all([db.from('crm_companies').select('id,name,niche,created_at').eq('id',cid).single(),db.from('crm_members').select('*').eq('company_id',cid),db.from('crm_records').select('id,data').eq('company_id',cid).eq('kind','activity').order('created_at',{ascending:false}).limit(30),db.from('crm_channels').select('provider,label,enabled'),db.from('crm_jobs').select('id,status,attempts,created_at').order('created_at',{ascending:false}).limit(20)]);
 for(const r of results)if(r.error)throw r.error;const [co,ms,act,ch,jobs]=results;
 const MAX_LEADS=20000;const [leads,tasks,campaigns,{settings}]=await Promise.all([porTipo('leads',MAX_LEADS),porTipo('tasks',5000),porTipo('campaigns',1000),settingsDaEmpresa(db,cid)]);
 const comId=(rows:any[])=>rows.map((r:any)=>({...r.data,id:r.id}));
 return reply({user:{id:u.id,email:u.email,name:member.name,tenant:cid,role:member.role,owner:await ehSuperadmin(db,u)},company:{...co.data,settings},members:(ms.data as any[]).map(m=>({...m,id:m.user_id})),leads:comId(leads),campaigns:comId(campaigns),tasks:comId(tasks),activity:comId(act.data||[]),channels:ch.data,jobs:jobs.data,limited:leads.length>=MAX_LEADS});
 }catch{return reply({error:'Não foi possível carregar sua empresa. Confira sua conexão e confirmação de e-mail.'},500)}}
export async function POST(req:Request){try{
 if(!sameOrigin(req))return reply({error:'Origem inválida'},403);const b=await body(req),db=await sessionClient(),action=b.action;
 if(action==='login'||action==='register'){
  const email=String(b.email||'').trim().toLowerCase(),password=String(b.password||'');if(password.length<10||password.length>200||!email.includes('@'))return reply({error:'Informe e-mail e senha com pelo menos 10 caracteres.'},400);
  if(action==='register'){
   // Cadastro só por convite: empresas e usuários novos são criados pela Viestro no painel.
   if(!String(b.invite||'').trim())return reply({error:'O acesso é criado pela Viestro. Fale com a gente para receber seu login.'},403);
   if(!b.name?.trim())return reply({error:'Informe seu nome.'},400);
   const {data,error}=await db.auth.signUp({email,password,options:{emailRedirectTo:`${process.env.NEXT_PUBLIC_SITE_URL||new URL(req.url).origin}/auth/confirm`,data:{name:String(b.name).slice(0,120),company:String(b.company||'').slice(0,120),niche:String(b.niche||'Serviços').slice(0,120),invite:String(b.invite||'').slice(0,100)}}});
   if(error)return reply({error:'Não foi possível cadastrar. Verifique os dados ou tente novamente mais tarde.'},error.status===429?429:400);
   if(!data.session)return reply({ok:true,confirmation:true});if(data.user)await bootstrap(db,data.user,b.invite);
  }else{const {data,error}=await db.auth.signInWithPassword({email,password});if(error)return reply({error:'E-mail ou senha incorretos, ou e-mail ainda não confirmado.'},error.status===429?429:401);try{await bootstrap(db,data.user,b.invite)}catch(e:any){if(!/Acesso não liberado|não tem acesso ao CRM/.test(String(e?.message)))throw e;await db.auth.signOut();return reply({error:'Seu acesso ainda não foi liberado. Fale com a Viestro.'},403)}}
  return reply({ok:true});
 }
 if(action==='recover'){await db.auth.resetPasswordForEmail(String(b.email||''),{redirectTo:`${process.env.NEXT_PUBLIC_SITE_URL||new URL(req.url).origin}/auth/confirm?next=recover`});return reply({ok:true,message:'Se o e-mail estiver cadastrado, você receberá instruções.'});}
 const user=await identity(db);if(!user)return reply({error:'Faça login para continuar.'},401);
 if(action==='logout'){await db.auth.signOut();return reply({ok:true});}
 if(action==='password'){if(String(b.password||'').length<10)return reply({error:'Use pelo menos 10 caracteres.'},400);const {error}=await db.auth.updateUser({password:b.password});if(error)return reply({error:'Não foi possível atualizar a senha.'},400);return reply({ok:true});}
 let result;
 if(action==='save')result=await db.rpc('crm_save',{p_kind:b.kind,p_data:b.data});
 else if(action==='settings'){
  // O agente não muda por aqui (só o superadmin, no Painel Viestro). Antes da migration 20261201130000,
  // devolve o agente salvo para a função antiga não apagá-lo; depois dela o banco já preserva sozinho.
  const ajustes={...(b.settings||{})};delete ajustes.agent;if(!settingsValid(ajustes))return reply({error:'Revise etapas, critérios e pontuação.'},400);
  const {data:m}=await db.from('crm_members').select('company_id').eq('user_id',user.id).maybeSingle();if(!m)return reply({error:'Usuário sem empresa.'},403);
  const atual=await settingsDaEmpresa(db,m.company_id);if(!atual.protegido&&atual.completo?.agent)ajustes.agent=atual.completo.agent;
  result=await db.rpc('crm_settings',{p_name:b.name||null,p_niche:b.niche||null,p_settings:ajustes});}
 else if(action==='hook'||action==='member'){result=await db.rpc('crm_token',{p_email:action==='member'?b.email:null,p_name:action==='member'?b.name:null});if(result.error)return reply({error:result.error.message},400);return reply(action==='member'?{invite:`${process.env.NEXT_PUBLIC_SITE_URL||new URL(req.url).origin}/?invite=${result.data}`}:{token:result.data});}
 else return reply({error:'Ação inválida'},400);
 if(result.error)return reply({error:result.error.message},400);return reply({ok:true,id:result.data});
 }catch{return reply({error:'Não foi possível concluir. Confira os dados e tente novamente.'},400)}}
