'use client';
import {useEffect, useState} from 'react';
import {Building2, KeyRound, Plus, RefreshCw, Trash2, UserPlus, ShieldCheck} from 'lucide-react';
import {toast} from 'sonner';
import PasswordInput from '@/components/password-input';
import SuperadminAgent from '@/components/superadmin-agent';

// Painel Viestro (só superadmin): empresas e usuários de todas as empresas.
// Papéis: admin = administrador da empresa (dono da loja); member = atendente.
type Membro = {user_id: string; name: string; email: string; role: 'admin' | 'member'; last_sign_in_at: string | null; superadmin: boolean};
type Empresa = {id: string; name: string; niche: string; leads: number; conversas: number; members: Membro[]};
const PAPEL: Record<string, string> = {admin: 'Admin da empresa', member: 'Atendente'};

async function chamar(b: any) {
  const r = await fetch('/api/superadmin', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)});
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Não foi possível concluir.');
  return d;
}
const quando = (s: string | null) => s ? new Date(s).toLocaleDateString('pt-BR', {day: '2-digit', month: 'short', year: 'numeric'}) : 'nunca entrou';

export default function SuperadminPanel({meuId}: {meuId: string}) {
  const [aba, setAba] = useState<'acessos' | 'agente'>('acessos');
  const [empresas, setEmpresas] = useState<Empresa[] | null>(null);
  const [novoUser, setNovoUser] = useState({company: '', name: '', email: '', role: 'member', password: ''});
  const [novaEmpresa, setNovaEmpresa] = useState({name: '', niche: ''});
  const [senhaDe, setSenhaDe] = useState(''), [novaSenha, setNovaSenha] = useState('');
  const [ocupado, setOcupado] = useState(false);

  async function carregar() {
    const r = await fetch('/api/superadmin');
    const d: any = await r.json().catch(() => ({}));
    if (!r.ok) { toast.error(d.error || 'Não foi possível carregar.'); return; }
    setEmpresas(d.empresas);
    setNovoUser(u => u.company ? u : {...u, company: d.empresas[0]?.id || ''});
  }
  useEffect(() => { carregar(); }, []);

  async function acao(b: any, ok: string) {
    setOcupado(true);
    try { const r = await chamar(b); toast.success(ok, r.existente ? {description: 'Essa pessoa já tinha conta: entra com a senha que já usa.'} : undefined); await carregar(); return true; }
    catch (e: any) { toast.error(e.message); return false; }
    finally { setOcupado(false); }
  }

  const abas = <div className="seg sa-tabs" role="tablist" aria-label="Painel Viestro">
    {([['acessos', 'Empresas e usuários'], ['agente', 'Agente de IA']] as const).map(([k, l]) =>
      <button key={k} role="tab" aria-selected={aba === k} className={aba === k ? 'active' : ''} onClick={() => setAba(k)}>{l}</button>)}
  </div>;
  if (aba === 'agente') return <div className="sa-panel">{abas}{empresas ? <SuperadminAgent empresas={empresas}/> : <p className="muted">Carregando…</p>}</div>;
  return <div className="sa-panel">
    {abas}
    <div className="sa-grid">
      <section className="panel settings-panel">
        <h2><UserPlus size={18}/> Novo usuário</h2>
        <p>Cria o login (e-mail e senha) já ligado à empresa. Passe a senha para a pessoa; ela pode trocar depois em Configurações.</p>
        <form className="form-grid" onSubmit={async e => { e.preventDefault(); if (await acao({action: 'create_user', ...novoUser}, 'Usuário cadastrado')) setNovoUser({...novoUser, name: '', email: '', password: ''}); }}>
          <label className="field"><span>Empresa</span>
            <select className="agent-select" required value={novoUser.company} onChange={e => setNovoUser({...novoUser, company: e.target.value})}>
              {(empresas || []).map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
          <div className="form-row">
            <label className="field"><span>Nome</span><input required maxLength={120} value={novoUser.name} onChange={e => setNovoUser({...novoUser, name: e.target.value})}/></label>
            <label className="field"><span>Papel</span>
              <select className="agent-select" value={novoUser.role} onChange={e => setNovoUser({...novoUser, role: e.target.value})}>
                <option value="member">Atendente</option><option value="admin">Admin da empresa</option>
              </select></label>
          </div>
          <label className="field"><span>E-mail</span><input type="email" required value={novoUser.email} onChange={e => setNovoUser({...novoUser, email: e.target.value})}/></label>
          <label className="field"><span>Senha inicial</span><PasswordInput minLength={10} maxLength={200} autoComplete="new-password" placeholder="Pelo menos 10 caracteres" value={novoUser.password} onChange={e => setNovoUser({...novoUser, password: e.target.value})}/>
            <small>Se o e-mail já tiver conta, a senha atual dele continua valendo.</small></label>
          <button className="button primary" disabled={ocupado || !empresas?.length}><UserPlus size={16}/>Cadastrar usuário</button>
        </form>
      </section>
      <section className="panel settings-panel">
        <h2><Building2 size={18}/> Nova empresa</h2>
        <p>Cria a empresa vazia (funil padrão). Depois cadastre o admin dela ao lado.</p>
        <form className="form-grid" onSubmit={async e => { e.preventDefault(); if (await acao({action: 'create_company', ...novaEmpresa}, 'Empresa criada')) setNovaEmpresa({name: '', niche: ''}); }}>
          <label className="field"><span>Nome da empresa</span><input required maxLength={120} value={novaEmpresa.name} onChange={e => setNovaEmpresa({...novaEmpresa, name: e.target.value})}/></label>
          <label className="field"><span>Nicho</span><input maxLength={120} placeholder="Ex.: clínica, pet shop, loja" value={novaEmpresa.niche} onChange={e => setNovaEmpresa({...novaEmpresa, niche: e.target.value})}/></label>
          <button className="button secondary" disabled={ocupado}><Plus size={16}/>Criar empresa</button>
        </form>
      </section>
    </div>

    <div className="sa-head"><h2>Empresas e acessos</h2><button className="button secondary" onClick={carregar}><RefreshCw size={15}/>Atualizar</button></div>
    {!empresas ? <p className="muted">Carregando…</p> : empresas.map(c => <section key={c.id} className="panel sa-company">
      <div className="panel-heading"><div><h2>{c.name}</h2><p>{c.niche} · {c.leads} leads · {c.conversas} conversas</p></div><span className="counter">{c.members.length} {c.members.length === 1 ? 'usuário' : 'usuários'}</span></div>
      {c.members.length ? <ul className="sa-members">{c.members.map(m => <li key={m.user_id}>
        <div><strong>{m.name}{m.superadmin && <span className="sa-tag"><ShieldCheck size={11}/> Superadmin</span>}</strong><small>{m.email} · último acesso: {quando(m.last_sign_in_at)}</small></div>
        <select className="agent-select" aria-label={`Papel de ${m.name}`} value={m.role} disabled={ocupado || m.user_id === meuId}
          onChange={e => acao({action: 'set_role', user: m.user_id, company: c.id, name: m.name, role: e.target.value}, 'Papel atualizado')}>
          <option value="admin">{PAPEL.admin}</option><option value="member">{PAPEL.member}</option>
        </select>
        <button className="button secondary" onClick={() => { setSenhaDe(senhaDe === m.user_id ? '' : m.user_id); setNovaSenha(''); }}><KeyRound size={15}/>Redefinir senha</button>
        {m.user_id !== meuId && <button className="button secondary danger" disabled={ocupado}
          onClick={() => { if (window.confirm(`Remover o acesso de ${m.name} à ${c.name}? A conta de login continua existindo, mas não entra mais no CRM.`)) acao({action: 'remove_member', user: m.user_id}, 'Acesso removido'); }}><Trash2 size={15}/>Remover</button>}
        {senhaDe === m.user_id && <form className="sa-password" onSubmit={async e => { e.preventDefault(); if (await acao({action: 'reset_password', user: m.user_id, password: novaSenha}, `Senha de ${m.name} trocada`)) { setSenhaDe(''); setNovaSenha(''); } }}>
          <PasswordInput minLength={10} maxLength={200} autoComplete="new-password" placeholder="Nova senha (10+ caracteres)" value={novaSenha} onChange={e => setNovaSenha(e.target.value)}/>
          <button className="button primary" disabled={ocupado}>Salvar nova senha</button>
        </form>}
      </li>)}</ul> : <p className="muted sa-empty">Nenhum usuário ainda.</p>}
    </section>)}
  </div>;
}
