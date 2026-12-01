'use client';
// Atividades: agenda comercial com tarefas e passagens do agente.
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

export default function AtividadesView(props:any){const {allLeads,open,openTasks,save,tasks}=props;return <><section className="panel"><div className="panel-heading"><h2>Agenda comercial</h2><span className="muted">{openTasks.length} pendentes</span></div>{tasks.length?<div className="task-list">{[...tasks].sort((a,b)=>Number(a.done)-Number(b.done)||Number(!!b.hot&&!b.done)-Number(!!a.hot&&!a.done)||a.due.localeCompare(b.due)).map(t=><div key={t.id} className={'task-item '+(t.done?'complete':t.hot?'is-hot':'')}><Checkbox aria-label={'Concluir '+t.title} checked={t.done} onCheckedChange={v=>save('tasks',{...t,done:Boolean(v)})}/><div><strong>{t.title}</strong><small>{t.owner} {t.leadId&&'· '+(allLeads.find((l:any)=>l.id===t.leadId)?.name||'Lead')}</small>{t.notes&&!t.done&&<p className="task-notes">{t.notes}</p>}</div><span className={!t.done&&t.due<day()?'overdue':''}>{date(t.due)}</span><button className="text-link" onClick={()=>open('task',t)}>Editar</button></div>)}</div>:<Empty text="Nenhuma atividade. Organize seu próximo contato."/>}</section></>}
