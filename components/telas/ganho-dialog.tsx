'use client';
// Venda fechada: pede valor e modelo comprado ao mover para Ganho.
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

export default function GanhoDialog(props:any){const {fecharGanho,ganho,setGanho,settings}=props;return <><Dialog open={!!ganho} onOpenChange={v=>{if(!v&&ganho){ganho.resolve(null);setGanho(null)}}}><DialogContent className="crm-modal"><DialogHeader><DialogTitle>Venda fechada 🎉</DialogTitle><DialogDescription>{ganho?.lead.name}: informe o valor e o modelo comprado. Eles entram no Perfil dos compradores e no público da Meta.</DialogDescription></DialogHeader>{ganho&&<form className="form-grid" onSubmit={e=>{e.preventDefault();fecharGanho(false)}}><Field label="Valor da venda (R$)"><input type="number" min="0" step="0.01" inputMode="decimal" autoFocus value={ganho.valor} onChange={e=>setGanho({...ganho,valor:e.target.value})}/></Field><Field label="Modelo comprado"><input maxLength={80} list="modelos-ganho" placeholder={ganho.lead.profile?.interest||'Ex.: nome do modelo'} value={ganho.modelo} onChange={e=>setGanho({...ganho,modelo:e.target.value})}/><datalist id="modelos-ganho">{Array.from(new Set<string>([ganho.lead.profile?.interest,...(settings.agent?.models||[])].filter(Boolean))).map(m=><option key={m} value={m}/>)}</datalist></Field>{avisoDoGanho(aplicarGanho(ganho.lead,{valor:ganho.valor,modelo:ganho.modelo}))&&<div className="notice warn ganho-aviso">{avisoDoGanho(aplicarGanho(ganho.lead,{valor:ganho.valor,modelo:ganho.modelo}))}</div>}<button className="button primary full" type="submit">Salvar venda<Check size={16}/></button><button type="button" className="button secondary full" onClick={()=>fecharGanho(true)}>Pular por agora</button></form>}</DialogContent></Dialog></>}
