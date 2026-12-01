'use client';
// Método Viestro: apresentação da metodologia.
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

export default function MetodoView(props:any){const {setPage}=props;return <><><div className="method-banner"><div className="eyebrow">ESTRATÉGIA · TECNOLOGIA · CRESCIMENTO</div><h2>O marketing encontra<br/>a operação. <span>A venda acontece.</span></h2><p>Um método que começa no diagnóstico e evolui com o que os indicadores mostram.</p></div><div className="method-grid">{[['01','Diagnóstico','Entenda o cenário antes de agir. Identifique necessidade, orçamento, decisão e prazo de cada oportunidade.','Qualificar leads','Leads'],['02','Arquitetura','Desenhe a jornada comercial. Configure etapas, critérios de qualificação e responsáveis para seu negócio.','Configurar a operação','Configurações'],['03','Implementação','Conecte aquisição e atendimento. Registre campanhas, organize os contatos e ative as automações.','Organizar campanhas','Tráfego pago'],['04','Evolução','Acompanhe os resultados. Use conversão, investimento e motivos de perda para orientar os próximos ajustes.','Analisar resultados','Visão geral']].map(([n,title,desc,cta,target])=><section className="panel method-card" key={n}><span className="method-number">{n}</span><h2>{title}</h2><p>{desc}</p><button className="text-link" onClick={()=>setPage(target)}>{cta}<ArrowUpRight size={16}/></button></section>)}</div><p className="method-source">Metodologia da Viestro Assessoria · <a href="https://www.verticeassessoriatucumã.com/#metodo" target="_blank" rel="noreferrer">Conheça a empresa ↗</a></p></></>}
