'use client';
// Ficha do lead (painel lateral): etapa, valor, contato, diagnóstico, perfil do comprador.
// Saiu de app/page.tsx sem mudar o JSX: recebe da página o estado e as funções que usa.
import {useEffect,useState} from 'react';
import {LayoutDashboard,Users,Columns3,Megaphone,ListTodo,Workflow,Settings,ArrowUpRight,ArrowRight,Plus,Search,Download,ChevronRight,Target,MousePointer2,TrendingUp,Wallet,CalendarDays,SlidersHorizontal,Check,LogOut,Link2,ShieldCheck,Building2,Mail,Phone,Flame,Clock,CheckCircle2,BookOpen,MoveRight,Copy,LockKeyhole,MessageCircle} from 'lucide-react';
import {SidebarProvider,Sidebar,SidebarHeader,SidebarContent,SidebarGroup,SidebarGroupLabel,SidebarMenu,SidebarMenuItem,SidebarFooter,SidebarInset,SidebarTrigger} from '@/components/ui/sidebar';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '@/components/ui/select';
import {Dialog,DialogContent,DialogHeader,DialogTitle,DialogDescription} from '@/components/ui/dialog';
import {Sheet,SheetContent,SheetHeader,SheetTitle,SheetDescription} from '@/components/ui/sheet';
import {Switch} from '@/components/ui/switch';
import {Checkbox} from '@/components/ui/checkbox';
import {Table,TableHeader,TableBody,TableRow,TableHead,TableCell} from '@/components/ui/table';
import {Toaster} from '@/components/ui/sonner';
import {toast} from 'sonner';
import {useAlertasDeLead,AtivarAvisos,type Alerta} from '@/components/lead-alerts';
import {AvisosDosNumeros,type AvisoNumero} from '@/components/numero-avisos';
import {AreaChart,Area,XAxis,YAxis,CartesianGrid,Tooltip,ResponsiveContainer} from 'recharts';
import WhatsAppInbox from '@/components/whatsapp-inbox';
import PasswordInput from '@/components/password-input';
import CountUp from '@/components/count-up';
import Finance from '@/components/finance';
import WhatsAppMetrics from '@/components/whatsapp-metrics';
import InstallApp from '@/components/install-app';
import LoginScreen,{SemAcesso} from '@/components/login-screen';
import SuperadminPanel from '@/components/superadmin-panel';
import {downloadCsv,sheetDate} from '@/lib/export';
import {MenuLink,money,day,date,Pick,Field,Brand,Empty} from '@/components/crm-ui';
import SettingsView from '@/components/settings-view';
import LeadProfile from '@/components/lead-profile';
import BuyerProfile from '@/components/buyer-profile';
import {COLUNAS_PERFIL,celulasPerfil} from '@/lib/compradores.mjs';
import {precisaPerguntarGanho,aplicarGanho,avisoDoGanho,AVISO_GANHO} from '@/lib/ganho.mjs';

export default function LeadSheet(props:any){const {busy,campaigns,data,save,selected,setSelected,settings}=props;return <><Sheet open={!!selected} onOpenChange={v=>{if(!v)setSelected(null)}}><SheetContent className="lead-sheet"><SheetHeader><span className="eyebrow">OPORTUNIDADE</span><SheetTitle>{selected?.name}</SheetTitle><SheetDescription>{selected?.business||'Pessoa física'} · {selected?.source}</SheetDescription></SheetHeader>{selected&&<div className="sheet-body"><div className="contact-actions">{selected.phone&&<a className="button secondary" href={`https://wa.me/${selected.phone.replace(/\D/g,'')}`} target="_blank" rel="noreferrer"><Phone size={15}/>WhatsApp</a>}{selected.email&&<a className="button secondary" href={`mailto:${selected.email}`}><Mail size={15}/>E-mail</a>}</div><Field label="Etapa do funil"><Pick value={selected.stage} onChange={v=>setSelected({...selected,stage:v})} items={settings.stages}/></Field><div className="form-row"><Field label="Valor (R$)"><input type="number" min="0" value={selected.value??0} onChange={e=>setSelected({...selected,value:Number(e.target.value)})}/></Field><Field label="Responsável"><Pick value={selected.owner||'Equipe'} onChange={v=>setSelected({...selected,owner:v})} items={[...Array.from(new Set<string>(['Equipe',selected.owner,...(data.company?.settings?.agent?.attendants||[]),...data.members.map((m:any)=>m.name)]))]}/></Field></div><Field label="WhatsApp com DDI"><input value={selected.phone||''} onChange={e=>setSelected({...selected,phone:e.target.value})}/></Field><Field label="E-mail"><input type="email" value={selected.email||''} onChange={e=>setSelected({...selected,email:e.target.value})}/></Field><Field label="Campanha"><Select value={selected.campaignId||'none'} onValueChange={v=>setSelected({...selected,campaignId:v==='none'?'':v})}><SelectTrigger><SelectValue/></SelectTrigger><SelectContent><SelectItem value="none">Sem campanha</SelectItem>{campaigns.map((c:any)=><SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}</SelectContent></Select></Field><section className="qualification"><div><h2>Diagnóstico do lead</h2><strong>{(selected.checks||[]).filter(Boolean).length*25}<small>/100</small></strong></div><p>Cada critério confirmado soma 25 pontos.</p>{settings.criteria.map((c:string,i:number)=><label key={i} className="check-row"><Checkbox checked={selected.checks?.[i]||false} onCheckedChange={v=>{const checks=[...(selected.checks||[false,false,false,false])];checks[i]=Boolean(v);setSelected({...selected,checks})}}/>{c}</label>)}</section><LeadProfile lead={selected} onChange={setSelected}/>{selected.stage==='Perdido'&&<Field label="Motivo da perda"><input placeholder="Ex.: orçamento, prazo, concorrência" value={selected.lossReason||''} onChange={e=>setSelected({...selected,lossReason:e.target.value})}/></Field>}{selected.lastMessage&&<div className="notice">Última mensagem: {selected.lastMessage}</div>}<Field label="Observações e histórico de contato"><textarea rows={4} value={selected.notes||''} onChange={e=>setSelected({...selected,notes:e.target.value})}/></Field>{selected.utm_campaign&&<p className="muted">UTM da campanha: {selected.utm_campaign}</p>}<button className="button primary full" disabled={busy} onClick={async()=>{if(await save('leads',selected))setSelected(null)}}>{busy?'Salvando…':'Salvar alterações'}<Check size={16}/></button></div>}</SheetContent></Sheet></>}
