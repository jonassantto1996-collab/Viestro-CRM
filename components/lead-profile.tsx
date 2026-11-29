'use client';
import {Bot} from 'lucide-react';
import {Select, SelectTrigger, SelectValue, SelectContent, SelectItem} from '@/components/ui/select';
import {CAMPOS_PERFIL, editarPerfil} from '@/lib/perfil.mjs';

// Perfil do comprador no card do lead. A equipe edita; cada campo mexido entra em `profile_touched`
// (o banco só aplica esses e marca como da equipe, e o agente deixa de mexer neles).
const NENHUM = '__nenhum';

export default function LeadProfile({lead, onChange}: {lead: any; onChange: (l: any) => void}) {
  const p = lead.profile || {}, por = lead.profile_by || {};
  const doAgente = (k: string) => por[k] === 'agent' && p[k] && !(lead.profile_touched || []).includes(k);
  return <section className="qualification buyer-profile">
    <div><h2>Perfil do comprador</h2></div>
    <p>Opcional. O agente preenche sozinho o que o cliente disser na conversa (<Bot size={11}/>); o que a equipe preencher aqui o agente não muda.</p>
    <div className="profile-grid">
      {CAMPOS_PERFIL.map(c => <label key={c.key} className={'field' + (c.key === 'interest' || c.key === 'bought' ? ' wide' : '')}>
        <span>{c.label}{doAgente(c.key) && <small className="by-agent" title="Preenchido pelo agente"><Bot size={11}/> agente</small>}</span>
        {c.opcoes
          ? <Select value={p[c.key] || NENHUM} onValueChange={v => onChange(editarPerfil(lead, c.key, v === NENHUM ? '' : v))}>
              <SelectTrigger><SelectValue/></SelectTrigger>
              <SelectContent>
                <SelectItem value={NENHUM}>Não informado</SelectItem>
                {Object.entries(c.opcoes as Record<string, string>).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
              </SelectContent>
            </Select>
          : <input maxLength={80} value={p[c.key] || ''} placeholder={c.key === 'city' ? 'Ex.: Redenção' : c.key === 'bought' ? 'Preencha quando virar Ganho' : ''}
              onChange={e => onChange(editarPerfil(lead, c.key, e.target.value))}/>}
      </label>)}
    </div>
  </section>;
}
