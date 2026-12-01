'use client';
// Funil de vendas: quadro (kanban) com arrastar e soltar.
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

export default function FunilView(props:any){const {allLeads,board,focusStage,pipeline,save,setSelected,settings}=props;return <><><div className="pipeline-total"><Columns3 size={18}/> {board.length} oportunidades <span>•</span> {money(pipeline)} em aberto <small>Arraste um card ou abra para alterar a etapa.</small></div><div className="kanban">{settings.stages.map((stage:string,i:number)=>{const items=board.filter((l:any)=>l.stage===stage);return <section key={stage} className={'kanban-column'+(focusStage===stage?' is-focus':'')} onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();const l=allLeads.find((l:any)=>l.id===e.dataTransfer.getData('text/plain'));if(l)save('leads',{...l,stage})}}><div className="kanban-heading"><h2><i style={{background:['#4da3ff','#7987e5','#ac8de9','#e6ba69','#61d5b1','#a0717e'][i%6]}}/>{stage}<span>{items.length}</span></h2><p>{money(items.reduce((s:any,l:any)=>s+Number(l.value||0),0))}</p></div>{items.map((l:any)=><button className="lead-card" key={l.id} draggable onDragStart={e=>e.dataTransfer.setData('text/plain',l.id)} onClick={()=>setSelected({...l})}><div><span className="badge source-badge">{l.source}</span><span className="card-score">{l.score>=75&&<Flame size={12}/>} {l.score}</span></div><h3>{l.name}</h3>{l.temperature&&<span className={'temp-tag '+l.temperature}>{l.temperature==='quente'?'🔥 quente':l.temperature}</span>}<p>{l.business||'Pessoa física'}</p><strong>{money(l.value)}</strong><footer><span className="owner">{l.owner?.slice(0,1)}</span>{l.owner}<ChevronRight size={14}/></footer></button>)}{!items.length&&<div className="drop-zone">Arraste uma oportunidade para cá</div>}</section>})}</div></></>}
