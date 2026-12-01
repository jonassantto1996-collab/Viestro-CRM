'use client';
import {useEffect, useState} from 'react';
import {ArrowRight, LockKeyhole, LogOut} from 'lucide-react';
import {toast} from 'sonner';
import {Toaster} from '@/components/ui/sonner';
import PasswordInput from '@/components/password-input';

// Tela de entrada: sem login não aparece empresa nenhuma. Quem cria os acessos é a Viestro
// (painel do superadmin); convite enviado por um administrador continua funcionando (?invite=).
async function api(b: any) {
  const r = await fetch('/api/crm', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)});
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Não foi possível entrar.');
  return d;
}

function Marca() {
  return <div className="brand"><img src="/logo.svg" alt="Logo Viestro"/><div>VIESTRO<span>ASSESSORIA <b>CRM</b></span></div></div>;
}

export function SemAcesso({email}: {email?: string}) {
  return <div className="login-page"><div className="login-card"><Marca/>
    <h1>Seu acesso ainda não foi liberado</h1>
    <p className="muted">{email ? <>A conta <b>{email}</b> não está ligada a nenhuma empresa no CRM.</> : 'Sua conta não está ligada a nenhuma empresa no CRM.'} Fale com a Viestro para liberar o acesso.</p>
    <button className="button secondary full" onClick={() => api({action: 'logout'}).finally(() => window.location.replace('/'))}><LogOut size={16}/>Sair</button>
  </div></div>;
}

export default function LoginScreen({onEntrou, erro}: {onEntrou: () => void; erro?: string}) {
  const [email, setEmail] = useState(''), [senha, setSenha] = useState(''), [nome, setNome] = useState('');
  const [convite, setConvite] = useState(''), [ocupado, setOcupado] = useState(false), [falha, setFalha] = useState(erro || '');
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    if (p.get('invite')) setConvite(p.get('invite') || '');
    if (p.get('auth_error')) setFalha('Link inválido ou expirado. Solicite um novo e-mail.');
  }, []);

  async function entrar(e: React.FormEvent) {
    e.preventDefault(); setOcupado(true); setFalha('');
    try {
      const r = await api(convite ? {action: 'register', email, password: senha, name: nome, invite: convite} : {action: 'login', email, password: senha});
      if (r.confirmation) { toast.success('Confira seu e-mail para confirmar o cadastro. Depois, entre com sua senha.'); setConvite(''); window.history.replaceState({}, '', '/'); return; }
      if (convite) window.history.replaceState({}, '', '/');
      onEntrou();
    } catch (err: any) { setFalha(err.message); } finally { setOcupado(false); }
  }
  async function recuperar() {
    if (!email) { setFalha('Informe seu e-mail primeiro.'); return; }
    try { const r = await api({action: 'recover', email}); toast.info(r.message); } catch (err: any) { setFalha(err.message); }
  }

  return <div className="login-page"><Toaster position="top-right"/><form className="login-card" onSubmit={entrar}>
    <Marca/>
    <h1>{convite ? 'Ative seu acesso' : 'Entre no CRM'}</h1>
    <p className="muted">{convite ? 'Você recebeu um convite. Crie sua senha para entrar.' : 'Acesso restrito à equipe de cada empresa.'}</p>
    {convite && <label className="field"><span>Seu nome</span><input required value={nome} onChange={e => setNome(e.target.value)}/></label>}
    <label className="field"><span>E-mail</span><input type="email" autoComplete="email" required value={email} onChange={e => setEmail(e.target.value)}/></label>
    <label className="field"><span>Senha</span><PasswordInput minLength={10} maxLength={200} autoComplete={convite ? 'new-password' : 'current-password'} required placeholder="Pelo menos 10 caracteres" value={senha} onChange={e => setSenha(e.target.value)}/></label>
    {falha && <p className="form-error" role="alert">{falha}</p>}
    <button className="button primary full" type="submit" disabled={ocupado}>{ocupado ? 'Entrando…' : convite ? 'Ativar acesso' : 'Entrar'}<ArrowRight size={16}/></button>
    {!convite && <button type="button" className="text-link" onClick={recuperar}>Esqueci minha senha</button>}
    <p className="login-foot"><LockKeyhole size={13}/> Não tem acesso? Fale com a Viestro Assessoria.</p>
  </form></div>;
}
