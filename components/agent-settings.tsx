'use client';
import {useEffect, useState} from 'react';
import {Bot, PenLine, ShieldCheck, Sparkles} from 'lucide-react';
import {toast} from 'sonner';
import {Switch} from '@/components/ui/switch';
import {AGENTE_PADRAO, agenteValido, atendentesDoTexto, ESPERAS_DA_EQUIPE, MAX_ATENDENTES} from '@/lib/agente.mjs';
import {precosDoTexto, precosParaTexto, linkValido} from '@/lib/agente-extra.mjs';
import {MAX_INTERNOS, normalizarTelefone, numerosInternosDoTexto, telefoneValido} from '@/lib/alerta-atendente.mjs';

const EXEMPLO = `Serviços e preços:
- Consulta de avaliação: gratuita
- Limpeza: R$ 150,00

Horário: segunda a sexta, 8h às 18h; sábado, 8h às 12h.
Endereço: Rua ..., nº ..., bairro ..., Tucumã-PA.
Formas de pagamento: Pix, cartão em até 3x.
Convênios: ...
Perguntas frequentes: ...`;

const EXEMPLO_VENDA = `Antes de oferecer, entenda: o que o cliente procura e para quando.
Faça uma pergunta por vez e mostre que entendeu o que ele disse.
Se perguntar o preço logo de cara: explique do que depende e convide para a avaliação gratuita.
Se disser "vou pensar": pergunte se ficou alguma dúvida, sem insistir.
Próximo passo: sempre convidar para agendar a avaliação.`;

// Configuração do agente de atendimento do WhatsApp (Configurações). Salva em settings.agent.
export default function AgentSettings({company, admin, demo, onSave}: {company: any; admin: boolean; demo: boolean; onSave: (c: any) => Promise<void> | void}) {
  const [a, setA] = useState<any>({...AGENTE_PADRAO, ...(company.settings?.agent || {})});
  const [salvando, setSalvando] = useState(false);
  const [atendentes, setAtendentes] = useState<string>((company.settings?.agent?.attendants || []).join('\n'));
  const [telefones, setTelefones] = useState<Record<string, string>>(company.settings?.agent?.attendant_phones || {});
  const [precos, setPrecos] = useState<string>(precosParaTexto(company.settings?.agent?.prices));
  const [internos, setInternos] = useState<string>((company.settings?.agent?.internal_phones || []).join('\n'));
  useEffect(() => { setA({...AGENTE_PADRAO, ...(company.settings?.agent || {})}); setAtendentes((company.settings?.agent?.attendants || []).join('\n')); setTelefones(company.settings?.agent?.attendant_phones || {}); setPrecos(precosParaTexto(company.settings?.agent?.prices)); setInternos((company.settings?.agent?.internal_phones || []).join('\n')); }, [company]);
  const [numeros, setNumeros] = useState<{id: string; phone_e164: string; display_name?: string | null}[]>([]);
  useEffect(() => {
    if (demo) return;
    fetch('/api/whatsapp?view=accounts').then(r => r.ok ? r.json() : null).then(d => { if (Array.isArray(d?.accounts)) setNumeros(d.accounts); }).catch(() => {});
  }, [demo]);
  const nomes = atendentesDoTexto(atendentes);
  // Dono de cada número: {"5594992086088": "Agna"}; na tela, escolhe-se o número de cada atendente.
  const donos: Record<string, string> = a.number_owners || {};
  const numeroDe = (nome: string) => Object.entries(donos).find(([, n]) => n === nome)?.[0] || '';
  const escolherNumero = (nome: string, numero: string) => {
    const novo = Object.fromEntries(Object.entries(donos).filter(([num, n]) => n !== nome && num !== numero));
    set({number_owners: numero ? {...novo, [numero]: nome} : novo});
  };
  const set = (patch: any) => setA((x: any) => ({...x, ...patch}));

  async function salvar() {
    const agente = {...a, name: a.name.trim(), knowledge: a.knowledge.trim(), sales: (a.sales || '').trim(), handoff: a.handoff.trim(), funnel: (a.funnel || '').trim(), attendants: nomes,
      // Só guarda telefone de quem está na lista; campo vazio = sem alerta no WhatsApp.
      attendant_phones: Object.fromEntries(nomes.map(n => [n, normalizarTelefone(telefones[n])]).filter(([, t]) => t)),
      // Dono de número e relatório só para quem continua na lista de atendentes.
      number_owners: Object.fromEntries(Object.entries(a.number_owners || {}).filter(([, n]) => nomes.includes(n as string))),
      daily_report: nomes.includes(a.daily_report) ? a.daily_report : ''};
    // Tabela de preços (vazia = o agente segue passando preço para a equipe) e link de avaliação
    const tabela = precosDoTexto(precos);
    if (tabela.erros.length) { toast.error(`Confira a tabela de preços na linha ${tabela.erros[0]}: "Modelo; à vista; cartão; observação".`); return; }
    if (tabela.lista.length) agente.prices = tabela.lista; else delete agente.prices;
    if (!agente.card_terms?.free) delete agente.card_terms;
    agente.review_url = String(agente.review_url || '').trim();
    if (agente.review_url && !linkValido(agente.review_url)) { toast.error('O link de avaliação precisa começar com https://'); return; }
    // Números internos (loja e equipe): não viram lead nem tarefa e o agente não responde.
    const lista = numerosInternosDoTexto(internos);
    if (lista.erros.length) { toast.error(`Confira o número interno "${lista.erros[0]}" (com DDD).`); return; }
    if (lista.lista.length > MAX_INTERNOS) { toast.error(`No máximo ${MAX_INTERNOS} números internos.`); return; }
    if (lista.lista.length) agente.internal_phones = lista.lista; else delete agente.internal_phones;
    const invalido = Object.entries(agente.attendant_phones).find(([, t]) => !telefoneValido(t as string));
    if (invalido) { toast.error(`Confira o WhatsApp de ${invalido[0]} (com DDD).`); return; }
    if (!agenteValido(agente)) {
      toast.error(agente.enabled && agente.knowledge.length < 30 ? 'Escreva a base de conhecimento antes de ativar o agente.'
        : agente.office_start >= agente.office_end ? 'O horário de fechar precisa ser depois do de abrir.'
        : agente.attendants.length > MAX_ATENDENTES ? `No máximo ${MAX_ATENDENTES} atendentes.` : 'Revise o nome (até 40 letras) e os textos do agente.');
      return;
    }
    setSalvando(true);
    try { await onSave({...company, settings: {...company.settings, agent: agente}}); } finally { setSalvando(false); }
  }

  return <section className="panel settings-panel agent-settings">
    <div className="panel-heading"><h2>Agente de atendimento</h2><Sparkles size={19}/></div>
    <p>O agente lê a conversa do WhatsApp e responde usando só o que estiver na base de conhecimento.</p>
    <label className="agent-toggle"><Switch checked={a.enabled} disabled={!admin} onCheckedChange={(v: boolean) => set({enabled: v})}/><span>{a.enabled ? 'Agente ativado' : 'Agente desativado'}</span></label>
    <div className="form-row">
      <label className="field"><span>Nome do assistente</span><input disabled={!admin} maxLength={40} value={a.name} onChange={e => set({name: e.target.value})}/></label>
      <label className="field"><span>Tom de voz</span>
        <select className="agent-select" disabled={!admin} value={a.tone} onChange={e => set({tone: e.target.value})}>
          <option value="acolhedor">Acolhedor</option><option value="profissional">Profissional</option><option value="descontraido">Descontraído</option>
        </select>
      </label>
    </div>
    <label className="field"><span>Base de conhecimento</span>
      <textarea disabled={!admin} rows={11} maxLength={8000} placeholder={EXEMPLO} value={a.knowledge} onChange={e => set({knowledge: e.target.value})}/>
      <small>Serviços, preços, horários, endereço, pagamento e perguntas frequentes. O agente nunca inventa o que não estiver aqui. {a.knowledge.length.toLocaleString('pt-BR')}/8.000</small>
    </label>
    <label className="field"><span>Como vender</span>
      <textarea disabled={!admin} rows={7} maxLength={4000} placeholder={EXEMPLO_VENDA} value={a.sales || ''} onChange={e => set({sales: e.target.value})}/>
      <small>O jeito da empresa conduzir a conversa: o que perguntar, como responder objeções e qual o próximo passo. Preços e fatos ficam na base de conhecimento. Opcional. {(a.sales || '').length.toLocaleString('pt-BR')}/4.000</small>
    </label>
    <label className="field"><span>Quando chamar a equipe</span>
      <textarea disabled={!admin} rows={3} maxLength={1500} placeholder="Ex.: dor ou urgência, orçamento de implante, pedido de desconto." value={a.handoff} onChange={e => set({handoff: e.target.value})}/>
      <small>Reclamações, pedidos para falar com uma pessoa e assuntos de saúde já vão sempre para a equipe.</small>
    </label>
    <label className="field"><span>Quando mover no funil</span>
      <textarea disabled={!admin} rows={4} maxLength={2000} placeholder={`Ex.:\nEm contato: o cliente respondeu.\nEm Negociação: falou de entrada, parcelas ou financiamento.\nVisita Agendada: confirmou o dia de vir à loja.`} value={a.funnel || ''} onChange={e => set({funnel: e.target.value})}/>
      <small>Só no modo automático. O agente só avança o lead entre as etapas do funil ({(company?.settings?.stages || []).filter((e: string) => e !== 'Ganho' && e !== 'Perdido').join(', ') || 'sem etapas'}); Ganho e Perdido ficam com a equipe. Vazio = o agente não mexe no funil. {(a.funnel || '').length.toLocaleString('pt-BR')}/2.000</small>
    </label>
    <div className="field"><span>Como o agente trabalha</span>
      <div className="agent-modes" role="radiogroup" aria-label="Modo do agente">
        <button type="button" role="radio" aria-checked={a.mode === 'sugestao'} disabled={!admin} className={'agent-mode-card' + (a.mode === 'sugestao' ? ' on' : '')} onClick={() => set({mode: 'sugestao'})}>
          <PenLine size={17}/><strong>Sugestão</strong><span>O agente escreve a resposta e a equipe revisa e envia.</span>
        </button>
        <button type="button" role="radio" aria-checked={a.mode === 'automatico'} disabled={!admin} className={'agent-mode-card' + (a.mode === 'automatico' ? ' on' : '')} onClick={() => set({mode: 'automatico'})}>
          <Bot size={17}/><strong>Automático</strong><span>O agente responde sozinho as dúvidas e passa para a equipe o que precisar.</span>
        </button>
      </div>
    </div>
    {a.mode === 'automatico' && <div className="agent-auto">
      <label className="field"><span>Quando responder sozinho</span>
        <select className="agent-select" disabled={!admin} value={a.auto_when} onChange={e => set({auto_when: e.target.value})}>
          <option value="sempre">Sempre, a qualquer hora</option>
          <option value="fora_expediente">Só fora do expediente</option>
        </select>
      </label>
      <label className="agent-toggle"><Switch checked={!!a.store_hours} disabled={!admin} onCheckedChange={(v: boolean) => set({store_hours: v})}/>
        <span>{a.store_hours ? 'Horário da loja ligado' : 'Horário da loja desligado'}</span></label>
      {a.store_hours && <small className="agent-hint">Com a loja aberta, o lead quente vai para o atendente na hora (alerta em até 2 minutos), e o agente continua atendendo até ele responder. Com a loja fechada, o agente atende, avisa o cliente que o atendente responde na abertura e o alerta só sai quando a loja abrir.</small>}
      {(a.auto_when === 'fora_expediente' || a.store_hours) && <div className="form-row agent-office">
        <label className="field"><span>Dias de expediente</span>
          <select className="agent-select" disabled={!admin} value={a.office_days} onChange={e => set({office_days: e.target.value})}>
            <option value="seg-sex">Segunda a sexta</option><option value="seg-sab">Segunda a sábado</option>
          </select>
        </label>
        <label className="field"><span>Abre às</span><input type="time" disabled={!admin} value={a.office_start} onChange={e => set({office_start: e.target.value})}/></label>
        <label className="field"><span>Fecha às</span><input type="time" disabled={!admin} value={a.office_end} onChange={e => set({office_end: e.target.value})}/></label>
      </div>}
      <label className="field"><span>Quem atende os leads passados pelo agente</span>
        <textarea disabled={!admin} rows={2} placeholder={'Um nome por linha. Ex.:\nAgna'} value={atendentes} onChange={e => setAtendentes(e.target.value)}/>
        <small>Quando o agente passa a conversa para a equipe, o lead fica com um destes atendentes (alternando um de cada vez, na ordem da lista) e ele recebe uma tarefa com o resumo da conversa. Cliente que volta fica com quem já atendia. Vazio = a tarefa vai para "Equipe". Até {MAX_ATENDENTES} nomes.</small>
      </label>
      {nomes.length > 0 && <div className="field"><span>WhatsApp de cada atendente (alerta)</span>
        <div className="agent-phones">
          {nomes.map(n => <label key={n} className="agent-phone"><em>{n}</em>
            <input disabled={!admin} inputMode="tel" placeholder="(94) 99999-9999" maxLength={20} value={telefones[n] || ''} onChange={e => setTelefones(t => ({...t, [n]: e.target.value}))}/>
            {numeros.length > 1 && <select className="agent-select" disabled={!admin} aria-label={`Número da loja de ${n}`} value={numeroDe(n)} onChange={e => escolherNumero(n, e.target.value)}>
              <option value="">Sem número próprio</option>
              {numeros.map(x => { const d = x.phone_e164.replace(/\D/g, ''); return <option key={x.id} value={d}>Dono do {x.display_name || x.phone_e164} (final {d.slice(-4)})</option>; })}
            </select>}
          </label>)}
        </div>
        <small>Número pessoal do atendente (não o da loja). A cada passagem ele recebe no WhatsApp: "Novo atendimento esperando você no CRM", com 🔥 nos leads quentes. Só funciona depois que a Meta aprovar o modelo "alerta_atendimento" no número da loja. Vazio = só o aviso dentro do CRM.{numeros.length > 1 ? ' Atendente dono de um número da loja recebe todas as passagens das conversas daquele número; quem não tem número entra no revezamento.' : ''}</small>
      </div>}
      <label className="field"><span>Números internos da empresa</span>
        <textarea disabled={!admin} rows={3} placeholder={'Um por linha, com DDD. Ex.:\n(94) 99309-1715\n(94) 99208-6088'} value={internos} onChange={e => setInternos(e.target.value)}/>
        <small>Números da loja e celulares da equipe. Mensagem vinda deles não vira lead nem tarefa, o agente não responde e o remarketing não envia. Os números conectados e o WhatsApp dos atendentes já contam sozinhos. Até {MAX_INTERNOS}.</small>
      </label>
      {nomes.length > 0 && a.store_hours && <label className="field"><span>Relatório diário no fechamento</span>
        <select className="agent-select" disabled={!admin} value={nomes.includes(a.daily_report) ? a.daily_report : ''} onChange={e => set({daily_report: e.target.value})}>
          <option value="">Ninguém</option>
          {nomes.map(n => <option key={n} value={n}>{n}</option>)}
        </select>
        <small>No horário de fechar, a pessoa escolhida recebe no WhatsApp pessoal: conversas novas, leads quentes, passagens por atendente e atendimentos em aberto. Precisa do modelo "relatorio_diario" aprovado no número da loja.</small>
      </label>}
      <div className="agent-extras">
        <h3>Vendas e acompanhamento</h3>
        <label className="agent-toggle"><Switch checked={!!a.followup} disabled={!admin} onCheckedChange={(v: boolean) => set({followup: v})}/>
          <span>Retomar quem parou de responder (até 2 vezes em 24 h)</span></label>
        <small>3 h depois da última mensagem do agente e 20 h depois da última do cliente, sempre dentro da janela de 24 h do WhatsApp (texto livre, sem custo de modelo). Nunca quando a equipe está na conversa, e o agente pode decidir não retomar se a conversa terminou.</small>
        <label className="field"><span>Se a equipe não responder o cliente, o agente responde depois de</span>
          <select disabled={!admin} value={a.team_timeout || 0} onChange={e => set({team_timeout: Number(e.target.value) || 0})}>
            <option value={0}>Nunca (fica 12 h calado depois da equipe)</option>
            {ESPERAS_DA_EQUIPE.map(n => <option key={n} value={n}>{n < 60 ? `${n} segundos` : `${n / 60} min`}</option>)}
          </select>
          <small>Vale quando alguém da equipe falou na conversa ou o agente passou o cliente para a equipe, e a mensagem nova do cliente ficou sem resposta. O agente responde o que está na base; preço, negociação e comprovante ele diz que o atendente já foi avisado e avisa de novo o dono do número (no máximo a cada 30 min). "Pausar agente" na conversa sempre vale.</small></label>
        {a.store_hours && <><label className="agent-toggle"><Switch checked={!!a.after_hours} disabled={!admin} onCheckedChange={(v: boolean) => set({after_hours: v})}/>
          <span>Com a loja fechada, o agente volta a atender</span></label>
        <small>Fora do horário, responde mesmo nas conversas que a equipe pegou (se a equipe não falou nos últimos 30 min). Pausa manual na conversa sempre vale.</small></>}
        <label className="agent-toggle"><Switch checked={!!a.post_sale} disabled={!admin} onCheckedChange={(v: boolean) => set({post_sale: v})}/>
          <span>Pós-venda (2, 7 e 30 dias depois do Ganho)</span></label>
        <small>Pergunta se chegou tudo bem, pede avaliação e lembra da revisão/indicação. Com a janela fechada usa os modelos pos_venda_chegada, pos_venda_avaliacao e pos_venda_indicacao (só se aprovados); sem modelo, pula.</small>
        {a.post_sale && <label className="field"><span>Link de avaliação (Google)</span>
          <input disabled={!admin} maxLength={300} placeholder="https://g.page/r/..." value={a.review_url || ''} onChange={e => set({review_url: e.target.value})}/></label>}
        <label className="field"><span>Tabela de preços (opcional)</span>
          <textarea disabled={!admin} rows={5} placeholder={'Um item por linha: Modelo; à vista; cartão; observação\nZUB L70; 8.990,00; 9.490,00; cor preta e branca'} value={precos} onChange={e => setPrecos(e.target.value)}/>
          <small>Vazia = o agente continua passando preço para a equipe. Preenchida, ele informa esses valores e as parcelas sem juros calculadas pelo sistema. Desconto, troca e financiamento continuam com a equipe.</small></label>
        <div className="form-row">
          <label className="field"><span>Parcelas sem juros no cartão</span>
            <input type="number" min={1} max={24} disabled={!admin} value={a.card_terms?.free || ''} placeholder="Ex.: 4"
              onChange={e => { const n = Number(e.target.value); set({card_terms: n ? {free: n, max: Math.max(n, a.card_terms?.max || n)} : undefined}); }}/></label>
          <label className="field"><span>Máximo de parcelas no cartão</span>
            <input type="number" min={1} max={24} disabled={!admin || !a.card_terms?.free} value={a.card_terms?.max || ''} placeholder="Ex.: 12"
              onChange={e => { const n = Number(e.target.value); if (a.card_terms?.free) set({card_terms: {free: a.card_terms.free, max: Math.max(a.card_terms.free, n || a.card_terms.free)}}); }}/></label>
        </div>
      </div>
      <ul className="agent-safety">
        <li><ShieldCheck size={14}/>Responde só com o que está na base de conhecimento.</li>
        <li><ShieldCheck size={14}/>Espera o cliente terminar de escrever antes de responder.</li>
        <li><ShieldCheck size={14}/>Fica em silêncio por 12 horas na conversa em que alguém da equipe responder, pelo celular ou pelo CRM.</li>
        <li><ShieldCheck size={14}/>Passa para a equipe (marca como Pendente) reclamações, assuntos de saúde, pedidos de desconto e o que estiver nas regras acima. No máximo 10 respostas por conversa por dia; depois disso, passa para a equipe.</li>
        <li><ShieldCheck size={14}/>Dá para pausar o agente em qualquer conversa, na própria conversa.</li>
      </ul>
    </div>}
    {admin && <button className="button primary" disabled={salvando} onClick={salvar}>{salvando ? 'Salvando…' : demo ? 'Salvar na demonstração' : 'Salvar agente'}</button>}
  </section>;
}
