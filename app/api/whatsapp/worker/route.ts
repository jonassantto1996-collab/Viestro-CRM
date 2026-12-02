import {timingSafeEqual} from 'node:crypto';
import {reply} from '@/lib/http';
import {drainEvents, drainOutboxComPausas} from '@/lib/whatsapp-worker';
import {rodarRetomadas, rodarLembretesDeVisita, rodarPosVenda} from '@/lib/agente-rotinas';
import {runAgent} from '@/lib/agente-runner';
import {transcreverPendentes} from '@/lib/transcricao';
import {enviarAlertasPendentes, enviarRelatoriosDiarios, rodarRemarketing} from '@/lib/alertas-equipe';

export const dynamic = 'force-dynamic';

// Executor manual/agendado da fila do WhatsApp. Mesmo padrão de /api/worker:
// exige "Authorization: Bearer CRON_SECRET" (nunca na URL). O banco chama a cada minuto (crm_private.wa_tick)
// quando crm_worker_url e crm_cron_secret estão no Vault: alertas que esperavam a abertura e o relatório diário.
export async function GET(req: Request) {
  const expected = `Bearer ${process.env.CRON_SECRET || ''}`;
  const actual = req.headers.get('authorization') || '';
  if (!process.env.CRON_SECRET || actual.length !== expected.length || !timingSafeEqual(Buffer.from(actual), Buffer.from(expected))) {
    return reply({error: 'Não autorizado'}, 401);
  }
  try {
    const events = await drainEvents();
    const audios = await transcreverPendentes().catch(() => null);
    const agente = await runAgent().catch(() => null);
    // Remarketing entra na fila antes do envio, para sair nesta mesma rodada.
    const remarketing = await rodarRemarketing().catch(() => null);
    // Rotinas do agente (cada uma ligada por empresa): retomada em 24 h, lembrete de visita e pós-venda.
    const retomadas = await rodarRetomadas().catch(() => null);
    const lembretes = await rodarLembretesDeVisita().catch(() => null);
    const posVenda = await rodarPosVenda().catch(() => null);
    const outbox = await drainOutboxComPausas();
    const alertas = await enviarAlertasPendentes().catch(() => null);
    const relatorios = await enviarRelatoriosDiarios().catch(() => null);
    return reply({events, audios, agente, remarketing, retomadas, lembretes, posVenda, outbox, alertas, relatorios});
  } catch {
    return reply({error: 'Worker indisponível'}, 503);
  }
}
