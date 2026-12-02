'use client';
import {useEffect, useRef, useState} from 'react';
import {FlaskConical, RotateCcw, Send, ListChecks} from 'lucide-react';
import {toast} from 'sonner';
import {CAMPOS_PERFIL, rotuloDoCampo} from '@/lib/perfil.mjs';
import {dividirResposta, quandoDaVisita, BATERIA} from '@/lib/agente-extra.mjs';

// Simulador do agente (só o dono da plataforma, em Configurações). Você escreve como cliente e vê
// o que o agente responderia com a configuração salva da empresa. Nada é enviado nem gravado.
type Empresa = {id: string; nome: string; temBase: boolean; ligado: boolean; modo: string; modelo: 'rapido' | 'avancado'; etapas: string[]};
type Sugestao = {resposta: string; precisa_humano: boolean; motivo_humano: string; lead_quente: boolean; intencao: string; etapa?: string; criterios?: string[]; temperatura?: string; perfil?: Record<string, string>; visita?: {data: string; periodo: string; horario: string}};
type Resultado = {id: string; nome: string; cliente: string[]; resposta?: string; erro?: string; checagens: {nome: string; ok: boolean}[]; ok: boolean};
type Msg = {de: 'cliente' | 'empresa'; texto: string; info?: Sugestao; modelo?: string; segundos?: number; fotos?: {nome: string; url: string}[]};
const NOME_MODELO: Record<string, string> = {rapido: 'Rápido (Haiku)', avancado: 'Avançado (Sonnet)'};

const ATALHOS = ['Quanto custa?', 'Tá caro, faz mais barato?', 'Anda quantos km com a bateria?', 'Aguenta quantos quilos?', 'Vou pensar', 'Hoje não posso', 'Moro no sítio, vocês entregam?'];

export default function AgentSimulator() {
  const [empresas, setEmpresas] = useState<Empresa[]>([]);
  const [empresa, setEmpresa] = useState('');
  const [etapa, setEtapa] = useState('');
  const [modelo, setModelo] = useState('');
  const [conversa, setConversa] = useState<Msg[]>([]);
  const [texto, setTexto] = useState('');
  const [pensando, setPensando] = useState(false);
  const [bateria, setBateria] = useState<{resultados: Resultado[]; aprovados: number; total: number} | null>(null);
  const [rodando, setRodando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  useEffect(() => {
    fetch('/api/agente-simulador', {cache: 'no-store'}).then(r => r.ok ? r.json() : null).then(d => {
      const lista: Empresa[] = d?.empresas || [];
      setEmpresas(lista);
      setEmpresa((lista.find(e => e.temBase) || lista[0])?.id || '');
    }).catch(() => {});
  }, []);
  useEffect(() => { fim.current?.scrollIntoView({block: 'nearest'}); }, [conversa, pensando]);

  const atual = empresas.find(e => e.id === empresa);

  async function enviar(msg: string) {
    const t = msg.trim();
    if (!t || pensando || !empresa) return;
    const nova: Msg[] = [...conversa, {de: 'cliente', texto: t}];
    setConversa(nova); setTexto(''); setPensando(true);
    try {
      const r = await fetch('/api/agente-simulador', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({empresa, etapa: etapa || null, modelo: modelo || null, mensagens: nova.slice(-30).map(({de, texto}) => ({de, texto}))})});
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Não foi possível simular.');
      const s: Sugestao = j.sugestao;
      setConversa(c => [...c, {de: 'empresa', texto: s.resposta, info: s, modelo: j.modelo, segundos: j.segundos, fotos: j.fotos || []}]);
      if (s.etapa) setEtapa(s.etapa); // o lead "anda" no funil do teste, como no automático
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Não foi possível simular.');
      setConversa(conversa); setTexto(t);
    } finally { setPensando(false); }
  }

  // Bateria: todos os cenários de uma vez (objeções, atendente, reclamação, visita...), com conferência automática.
  async function rodarBateria() {
    if (!empresa || rodando) return;
    setRodando(true); setBateria(null);
    try {
      const r = await fetch('/api/agente-simulador', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({acao: 'bateria', empresa, modelo: modelo || null})});
      const j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Não foi possível rodar a bateria.');
      setBateria(j);
    } catch (e) { toast.error(e instanceof Error ? e.message : 'Não foi possível rodar a bateria.'); }
    finally { setRodando(false); }
  }

  return <section className="panel settings-panel agent-sim">
    <div className="panel-heading"><h2>Testar o agente</h2><FlaskConical size={19}/></div>
    <p>Só você vê. Escreva como se fosse o cliente e veja o que o agente responderia com a configuração salva da empresa. Nada é enviado ao WhatsApp nem gravado.</p>
    <div className="form-row">
      <label className="field"><span>Empresa</span>
        <select className="agent-select" value={empresa} onChange={e => { setEmpresa(e.target.value); setConversa([]); setEtapa(''); }}>
          {empresas.map(e => <option key={e.id} value={e.id}>{e.nome}{e.temBase ? '' : ' (sem base de conhecimento)'}</option>)}
        </select>
      </label>
      <label className="field"><span>Modelo de IA (só neste teste)</span>
        <select className="agent-select" value={modelo} onChange={e => setModelo(e.target.value)}>
          <option value="">O da empresa{atual ? ` (${NOME_MODELO[atual.modelo]})` : ''}</option>
          <option value="rapido">Rápido (Haiku): barato</option>
          <option value="avancado">Avançado (Sonnet): vende melhor, ~20x o custo</option>
        </select>
      </label>
      <label className="field"><span>Etapa do lead no funil</span>
        <select className="agent-select" value={etapa} onChange={e => setEtapa(e.target.value)}>
          <option value="">Lead novo (sem etapa)</option>
          {(atual?.etapas || []).map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      </label>
    </div>
    {atual && <small className="muted">Agente {atual.ligado ? 'ligado' : 'desligado'} no WhatsApp ({atual.modo === 'automatico' ? 'automático' : 'sugestão'}). O teste funciona nos dois casos.</small>}
    <div className="sim-chat" aria-live="polite">
      {!conversa.length && <p className="muted">Comece com uma mensagem de cliente ou use um atalho abaixo.</p>}
      {conversa.map((m, i) => <div key={i} className={'sim-msg ' + m.de}>
        {m.de === 'empresa' ? dividirResposta(m.texto).map((p, j) => <span key={j} className={j ? 'sim-parte' : ''}>{p}</span>) : <span>{m.texto}</span>}
        {!!m.fotos?.length && <div className="sim-fotos">{m.fotos.map(f => <figure key={f.url}><img src={f.url} alt={f.nome} loading="lazy"/><figcaption>📷 {f.nome}</figcaption></figure>)}</div>}
        {m.info && <div className="sim-tags">
          {m.info.lead_quente && <em className="hot">🔥 Lead quente</em>}
          {m.info.precisa_humano && <em className="handoff">Passaria para o atendente{m.info.motivo_humano ? `: ${m.info.motivo_humano}` : ''}</em>}
          {m.info.etapa && <em>Moveria no funil para: {m.info.etapa}</em>}
          {m.info.visita && <em>Agendaria visita: {quandoDaVisita(m.info.visita)}</em>}
          {m.info.temperatura && <em className={m.info.temperatura === 'quente' ? 'hot' : ''}>Temperatura: {m.info.temperatura}</em>}
          {!!m.info.criterios?.length && <em>Critérios: {m.info.criterios.join(', ')}</em>}
          {!!m.info.perfil && Object.keys(m.info.perfil).length > 0 && <em>Perfil: {CAMPOS_PERFIL.filter(c => m.info?.perfil?.[c.key]).map(c => `${c.label}: ${rotuloDoCampo(c.key, m.info?.perfil?.[c.key])}`).join(' · ')}</em>}
          {m.modelo && <em className="muted-tag">{NOME_MODELO[m.modelo] || m.modelo}{m.segundos ? ` · ${String(m.segundos).replace('.', ',')} s` : ''}</em>}
        </div>}
      </div>)}
      {pensando && <div className="sim-msg empresa"><span className="muted">Agente escrevendo…</span></div>}
      <div ref={fim}/>
    </div>
    <div className="sim-chips">{ATALHOS.map(a => <button key={a} type="button" disabled={pensando || !empresa} onClick={() => enviar(a)}>{a}</button>)}</div>
    <form className="sim-input" onSubmit={e => { e.preventDefault(); enviar(texto); }}>
      <textarea rows={2} maxLength={1500} placeholder="Mensagem do cliente…" value={texto} onChange={e => setTexto(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); enviar(texto); } }}/>
      <div className="sim-actions">
        <button className="button primary" type="submit" disabled={pensando || !texto.trim() || !empresa}><Send size={16}/>Enviar como cliente</button>
        <button className="button secondary" type="button" disabled={pensando || !conversa.length} onClick={() => { setConversa([]); setEtapa(''); }}><RotateCcw size={16}/>Recomeçar</button>
      </div>
    </form>
    <div className="sim-bateria">
      <div><h3><ListChecks size={17}/> Bateria de testes</h3>
        <p>Roda {BATERIA.length} situações de uma vez (preço, "tá caro", "vou pensar", CPF negativado, pede atendente, reclamação, visita, tentativa de mexer nas instruções…) e confere regras objetivas. Rode depois de cada mudança no agente.</p></div>
      <button className="button secondary" type="button" disabled={rodando || !empresa} onClick={rodarBateria}><ListChecks size={16}/>{rodando ? 'Rodando… (cerca de 1 minuto)' : 'Rodar bateria'}</button>
    </div>
    {bateria && <div className="sim-resultados">
      <strong className={bateria.aprovados === bateria.total ? 'ok' : 'falha'}>{bateria.aprovados} de {bateria.total} situações aprovadas</strong>
      {bateria.resultados.map(r => <details key={r.id} open={!r.ok}>
        <summary><span className={r.ok ? 'ok' : 'falha'}>{r.ok ? '✓' : '✗'}</span> {r.nome}</summary>
        <p className="muted">Cliente: {r.cliente.join(' / ')}</p>
        {r.erro ? <p className="falha">{r.erro}</p> : <p className="sim-resp">{r.resposta}</p>}
        <ul>{r.checagens.map(c => <li key={c.nome} className={c.ok ? 'ok' : 'falha'}>{c.ok ? '✓' : '✗'} {c.nome}</li>)}</ul>
      </details>)}
    </div>}
  </section>;
}
