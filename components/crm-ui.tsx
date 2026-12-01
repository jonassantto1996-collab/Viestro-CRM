'use client';
// Peças pequenas usadas em várias telas do CRM (saíram de app/page.tsx para o arquivo principal ficar menor).
import {Target} from 'lucide-react';
import {SidebarMenuButton,useSidebar} from '@/components/ui/sidebar';
import {Select,SelectTrigger,SelectValue,SelectContent,SelectItem} from '@/components/ui/select';
// Item do menu: no celular, fecha o menu depois de escolher a página.
export function MenuLink({active,onClick,children}:{active:boolean;onClick:()=>void;children:React.ReactNode}){const {setOpenMobile}=useSidebar();return <SidebarMenuButton isActive={active} onClick={()=>{onClick();setOpenMobile(false)}}>{children}</SidebarMenuButton>}
export const money=(n:number)=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL',maximumFractionDigits:0}).format(n||0);
export const day=()=>new Date().toISOString().slice(0,10);
export const date=(s:string)=>s?new Date(s+'T12:00:00').toLocaleDateString('pt-BR',{day:'2-digit',month:'short'}):'Sem data';
export function Pick({value,onChange,items,label}:{value:string,onChange:(s:string)=>void,items:string[],label?:string}){return <Select value={value} onValueChange={onChange}><SelectTrigger aria-label={label||'Selecionar'}><SelectValue/></SelectTrigger><SelectContent>{items.map(i=><SelectItem value={i} key={i}>{i}</SelectItem>)}</SelectContent></Select>}
export function Field({label,children}:{label:string,children:React.ReactNode}){return <label className="field"><span>{label}</span>{children}</label>}
export function Brand(){return <div className="brand"><img src="/logo.svg" alt="Logo Viestro"/><div>VIESTRO<span>ASSESSORIA <b>CRM</b></span></div></div>}
export function Empty({text='Nenhum registro por aqui.'}:{text?:string}){return <div className="empty"><Target size={28}/><p>{text}</p></div>}
