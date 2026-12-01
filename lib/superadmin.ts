import 'server-only';
import {ehDono} from '@/lib/dono.mjs';

// Superadmin (Viestro): quem está em crm_private.platform_admins. O banco decide (crm_is_superadmin);
// as funções crm_admin_* conferem de novo lá dentro. CRM_DONO_EMAILS só vale enquanto a migration
// 20261201120000_login_superadmin.sql não estiver aplicada (a função ainda não existe).
export async function ehSuperadmin(db: any, user: {email?: string | null} | null): Promise<boolean> {
  if (!user) return false;
  const {data, error} = await db.rpc('crm_is_superadmin');
  if (!error) return data === true;
  return ehDono(user.email, process.env.CRM_DONO_EMAILS);
}
