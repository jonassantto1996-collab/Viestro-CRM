'use client';
import {useEffect, useState} from 'react';
import {History, RotateCcw, SearchX} from 'lucide-react';
import {toast} from 'sonner';
import AgentSettings from '@/components/agent-settings';

// Agente de IA de cada empresa (só no Painel Viestro). A equipe da empresa não lê nem altera.
// Cada salvamento vira uma versão; "Restaurar" volta o texto de uma versão anterior (e isso também vira versão).
type Versao = {id: number; saved_at: string; note: string | null; by: string; knowledge_len: number};
type Dados = {company: {id: string; name: string; niche: string; stages: string[]; criteria: string[]}; agent: any; versions: Versao[]};

async function chamar(b: any) {
  const r = await fetch('/api/superadmin', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(b)});
  const d: any = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Não foi possível concluir.');
  return d;
}
const quando = (s: string) => new Date(s).toLocaleString('pt-BR', {day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo'});

export default function SuperadminAgent({empresas}: {empresas: {id: string; name: string}[]}) {
  const [empresa, setEmpresa] = useState(empresas[0]?.id || '');
  const [dados, setDados] = useState<Dados | null>(null);
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [lacunas, setLacunas] = useState<{dias: number; total: number; grupos: {tema: string; total: number; exemplos: string[]}[]} | null>(null);
  const [dias, setDias] = useState(7);

  async function carregar(id = empresa) {
    if (!id) return;
    setDados(null);
    try { setDados(await chamar({action: 'agent_get', company: id})); } catch (e: any) { toast.error(e.message); }
  }
  useEffect(() => { carregar(empresa); }, [empresa]);
  useEffect(() => { if (!empresa) return; setLacunas(null); chamar({action: 'agent_gaps', company: empresa, days: dias}).then(setLacunas).catch(() => setLacunas({dias, total: 0, grupos: []})); }, [empresa, dias]);

  if (!empresas.length) return <p className="muted">Nenhuma empresa cadastrada.</p>;
  return <div className="sa-agent">
    <div className="sa-agent-bar">
      <label className="field"><span>Empresa</span>
        <select className="agent-select" value={empresa} onChange={e => setEmpresa(e.target.value)}>
          {empresas.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select></label>
      <label className="field"><span>O que mudou (opcional, aparece no histórico)</span>
        <input maxLength={200} placeholder="Ex.: preço do cartão em 12x" value={nota} onChange={e => setNota(e.target.value)}/></label>
    </div>
    <p className="muted sa-agent-hint">Só a Viestro vê esta tela. O atendimento no WhatsApp usa o texto salvo aqui a partir da próxima mensagem do cliente. Teste antes no Simulador do agente (Configurações).</p>
    {!dados ? <p className="muted">Carregando…</p> : <>
      <AgentSettings key={dados.company.id + ':' + (dados.versions[0]?.id || 0)} admin demo={false}
        company={{id: dados.company.id, name: dados.company.name, niche: dados.company.niche, settings: {stages: dados.company.stages, criteria: dados.company.criteria, agent: dados.agent}}}
        onSave={async (c: any) => {
          try { await chamar({action: 'agent_save', company: dados.company.id, agent: c.settings.agent, note: nota}); toast.success(`Agente de ${dados.company.name} salvo`); setNota(''); await carregar(); }
          catch (e: any) { toast.error(e.message); }
        }}/>
      <section className="panel settings-panel">
        <h2><History size={18}/> Histórico de versões</h2>
        <p>As últimas 30 versões salvas. Restaurar volta toda a configuração do agente para aquela versão.</p>
        {dados.versions.length ? <ul className="sa-versions">{dados.versions.map((v, i) => <li key={v.id}>
          <div><strong>{quando(v.saved_at)}{i === 0 && <span className="sa-tag">em uso</span>}</strong>
            <small>{v.by} · base com {v.knowledge_len.toLocaleString('pt-BR')} caracteres{v.note ? ` · ${v.note}` : ''}</small></div>
          {i > 0 && <button className="button secondary" disabled={ocupado} onClick={async () => {
            if (!window.confirm(`Restaurar a versão de ${quando(v.saved_at)}? A atual continua no histórico.`)) return;
            setOcupado(true);
            try { await chamar({action: 'agent_restore', company: dados.company.id, version: v.id}); toast.success('Versão restaurada'); await carregar(); }
            catch (e: any) { toast.error(e.message); } finally { setOcupado(false); }
          }}><RotateCcw size={15}/>Restaurar</button>}
        </li>)}</ul> : <p className="muted">Sem versões ainda. A primeira aparece ao salvar.</p>}
      </section>
      <section className="panel settings-panel">
        <h2><SearchX size={18}/> O que o agente não soube resolver</h2>
        <p>Cada vez que o agente passou a conversa para a equipe, com o motivo. Use para completar a base de conhecimento e o "Como vender".</p>
        <div className="seg sa-tabs">{[7, 14, 30].map(d => <button key={d} className={dias === d ? 'active' : ''} onClick={() => setDias(d)}>{d} dias</button>)}</div>
        {!lacunas ? <p className="muted">Carregando…</p> : !lacunas.total ? <p className="muted">Nenhuma passagem no período.</p> :
          <ul className="sa-gaps">{lacunas.grupos.map(g => <li key={g.tema}>
            <strong>{g.tema} <span className="counter">{g.total}</span></strong>
            <ul>{g.exemplos.map((e, i) => <li key={i}>{e}</li>)}</ul>
          </li>)}</ul>}
      </section>
    </>}
  </div>;
}
