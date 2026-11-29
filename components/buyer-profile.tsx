'use client';
import {useMemo, useState} from 'react';
import {Download, Trophy, Wallet, Receipt, Timer, Users2, Info} from 'lucide-react';
import {toast} from 'sonner';
import {Select, SelectTrigger, SelectValue, SelectContent, SelectItem} from '@/components/ui/select';
import {downloadCsv} from '@/lib/export';
import {compradores, intervaloDoPeriodo, resumoCompradores, linhasCompradores, COLUNAS_COMPRADORES, csvPublicoMeta, PERIODOS} from '@/lib/compradores.mjs';

// Perfil dos compradores (Tráfego pago → Perfil dos compradores): só leads Ganho.
// Mostra quem compra (origem, cidade, uso, pagamento, idade, modelo), exporta a planilha e o CSV
// de público personalizado da Meta (para criar o público semelhante).
const money = (n: number) => new Intl.NumberFormat('pt-BR', {style: 'currency', currency: 'BRL', maximumFractionDigits: 0}).format(n || 0);
type Grupo = {label: string; vendas: number; total: number};

function Ranking({titulo, itens, vendas}: {titulo: string; itens: Grupo[]; vendas: number}) {
  const max = Math.max(1, ...itens.map(i => i.vendas));
  return <section className="panel buyer-rank">
    <div className="panel-heading"><h2>{titulo}</h2></div>
    {itens.length ? <ul>{itens.slice(0, 8).map(i => <li key={i.label} className={i.label === 'Não informado' ? 'is-empty' : ''}>
      <div><span>{i.label}</span><strong>{i.vendas} <small>{vendas ? Math.round(i.vendas / vendas * 100) : 0}%</small></strong></div>
      <div className="funnel-track"><span style={{width: `${i.vendas / max * 100}%`, background: '#4da3ff'}}/></div>
      <small>{money(i.total)}</small>
    </li>)}</ul> : <p className="muted buyer-none">Sem vendas no período.</p>}
  </section>;
}

function baixar(nome: string, texto: string) {
  const url = URL.createObjectURL(new Blob([texto], {type: 'text/csv;charset=utf-8;'}));
  const a = document.createElement('a');
  a.href = url; a.download = nome;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function BuyerProfile({leads, demo}: {leads: any[]; demo: boolean}) {
  const [periodo, setPeriodo] = useState('Todo o período');
  const [de, setDe] = useState(''), [ate, setAte] = useState('');
  const vendas = useMemo(() => compradores(leads, intervaloDoPeriodo(periodo, {de, ate})), [leads, periodo, de, ate]);
  const r = useMemo(() => resumoCompradores(vendas), [vendas]);
  const hoje = new Date().toISOString().slice(0, 10);

  function exportar() {
    if (!vendas.length) { toast.info('Nenhuma venda no período.'); return; }
    downloadCsv(`viestro-compradores-${hoje}.csv`, COLUNAS_COMPRADORES, linhasCompradores(vendas));
    toast.success('Compradores exportados');
  }
  function exportarMeta() {
    const m = csvPublicoMeta(vendas);
    if (!m.clientes) { toast.info('Nenhum comprador com telefone no período.'); return; }
    baixar(`publico-meta-compradores-${hoje}.csv`, m.texto);
    const fora = [m.semTelefone && `${m.semTelefone} sem telefone`, m.saiu && `${m.saiu} pediram para sair`].filter(Boolean).join(' e ');
    toast.success(`${m.clientes} compradores no arquivo da Meta`, {description: fora ? `Ficaram de fora: ${fora}.` : 'Suba em Públicos → Público personalizado → Lista de clientes.'});
  }

  const tempo = r.tempoMedioDias === null ? '—' : r.tempoMedioDias < 1 ? 'menos de 1 dia' : `${Math.round(r.tempoMedioDias)} ${Math.round(r.tempoMedioDias) === 1 ? 'dia' : 'dias'}`;
  return <>
    <div className="filterbar buyer-filter">
      <div className="filter-left">
        <span>Vendas (Ganho) em</span>
        <Select value={periodo} onValueChange={setPeriodo}><SelectTrigger><SelectValue/></SelectTrigger>
          <SelectContent>{PERIODOS.map(p => <SelectItem key={p} value={p}>{p}</SelectItem>)}</SelectContent></Select>
        {periodo === 'Personalizado' && <><input type="date" aria-label="De" value={de} max={ate || hoje} onChange={e => setDe(e.target.value)}/><input type="date" aria-label="Até" value={ate} min={de} max={hoje} onChange={e => setAte(e.target.value)}/></>}
      </div>
      <div className="heading-actions">
        <button className="button secondary" onClick={exportar}><Download size={16}/>Exportar</button>
        <button className="button primary" onClick={exportarMeta}><Users2 size={16}/>Exportar compradores para a Meta</button>
      </div>
    </div>
    {demo && <div className="notice"><Info size={18}/><span>Na demonstração os números são fictícios.</span></div>}
    <div className="stat-grid">
      {([[Trophy, 'Vendas', String(r.vendas), r.semValor ? `${r.semValor} sem valor` : 'Leads em Ganho'],
         [Wallet, 'Total vendido', money(r.total), 'Soma dos valores'],
         [Receipt, 'Ticket médio', r.vendas - r.semValor ? money(r.ticket) : '—', 'Vendas com valor'],
         [Timer, 'Primeiro contato até o Ganho', tempo, r.tempoAproximado ? 'Aproximado (vendas antigas)' : r.tempoAmostra ? `Média de ${r.tempoAmostra} vendas` : 'Sem dados']] as const)
        .map(([Icone, label, valor, rodape]) => <div className="stat-card" key={label}><div className="stat-label">{label}<Icone size={17}/></div><div className="stat-value">{valor}</div><small>{rodape}</small></div>)}
    </div>
    {(r.semValor > 0 || r.semModelo > 0) && <div className="notice warn"><Info size={18}/><span>
      {[r.semValor && `${r.semValor} ${r.semValor === 1 ? 'venda sem valor' : 'vendas sem valor'}`, r.semModelo && `${r.semModelo} sem modelo comprado`].filter(Boolean).join(' e ')}: sem isso o relatório de vendas fica incompleto. Abra o lead e complete.
    </span></div>}
    <div className="buyer-grid">
      <Ranking titulo="Por origem" itens={r.porOrigem} vendas={r.vendas}/>
      <Ranking titulo="Por modelo comprado" itens={r.porModelo} vendas={r.vendas}/>
      <Ranking titulo="Por cidade" itens={r.porCidade} vendas={r.vendas}/>
      <Ranking titulo="Por uso" itens={r.porUso} vendas={r.vendas}/>
      <Ranking titulo="Por forma de pagamento" itens={r.porPagamento} vendas={r.vendas}/>
      <Ranking titulo="Por faixa de idade" itens={r.porIdade} vendas={r.vendas}/>
    </div>
    <p className="muted buyer-foot">O arquivo da Meta traz telefone com DDI, nome, cidade e o valor comprado (um por cliente, compras somadas; quem pediu para sair fica de fora). Suba em Gerenciador de Anúncios → Públicos → Criar público → Público personalizado → Lista de clientes, e depois crie o Público semelhante a partir dele.</p>
  </>;
}
