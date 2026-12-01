'use client';
// Tráfego pago → Campanhas.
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

export default function CampanhasView(props:any){const {allLeads,campaigns,open,paidLeads,spend}=props;return <><><div className="notice"><Link2 size={18}/><span>Controle manual de campanhas. Os indicadores usam o investimento acumulado e os leads vinculados. Meta e Google ainda não estão conectados.</span></div><div className="stat-grid">{[['Investimento acumulado',money(spend)],['Leads atribuídos',paidLeads.length],['Custo por lead',paidLeads.length?money(spend/paidLeads.length):'—'],['ROAS registrado',spend?(paidLeads.filter((l:any)=>l.stage==='Ganho').reduce((s:any,l:any)=>s+Number(l.value||0),0)/spend).toFixed(2)+'x':'—']].map(([label,value])=><div className="stat-card" key={label}><div className="stat-label">{label}<Megaphone size={17}/></div><div className="stat-value">{value}</div><small>Todo o período</small></div>)}</div><section className="panel"><div className="panel-heading"><h2>Suas campanhas</h2><span className="muted">Atribuição por vínculo do lead</span></div>{campaigns.length?<Table><TableHeader><TableRow>{['Campanha','Canal','Status','Investimento','Leads','CPL','Vendas',''].map((x,i)=><TableHead key={i}>{x}</TableHead>)}</TableRow></TableHeader><TableBody>{campaigns.map((c:any)=>{const ls=allLeads.filter((l:any)=>l.campaignId===c.id);return <TableRow key={c.id}><TableCell><strong>{c.name}</strong><small className="block muted">Desde {date(c.start)}</small></TableCell><TableCell>{c.channel}</TableCell><TableCell><span className="badge">{c.status}</span></TableCell><TableCell>{money(c.spend)}</TableCell><TableCell>{ls.length}</TableCell><TableCell>{ls.length?money(c.spend/ls.length):'—'}</TableCell><TableCell>{ls.filter((l:any)=>l.stage==='Ganho').length}</TableCell><TableCell><button className="text-link" onClick={()=>open('campaign',c)}>Editar</button></TableCell></TableRow>})}</TableBody></Table>:<Empty text="Cadastre sua primeira campanha e vincule os leads."/>}</section></></>}
