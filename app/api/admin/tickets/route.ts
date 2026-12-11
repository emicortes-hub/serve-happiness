
import 'server-only';

import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { processOutboxBatch } from '@/lib/queues/outbox';
import {
  AuthError,
  requireStaff,
  requireCompanyAccess,
} from '@/lib/auth';

const PST_COMPANY_ID = 'biz_jbDM2ID0GqGW3z';

const VALID_STATUSES = [
  'NEW',
  'IN_REVIEW',
  'ASSIGNED',
  'IN_PROGRESS',
  'WAITING_STUDENT',
  'ESCALATED',
  'RESOLVED',
  'CLOSED',
];

function normalizeMessage(msg: any, studentName = 'Alumno') {
  const rawType = (msg.author_type || 'student').toLowerCase();

  const role =
    rawType === 'agent' || rawType === 'mentor'
      ? 'mentor'
      : rawType;

  return {
    ...msg,
    sender_role: role,
    sender_name:
      msg.author_id ||
      (role === 'mentor'
        ? 'Equipo de Soporte'
        : role === 'system'
        ? 'Sistema'
        : studentName),
  };
}

function handleError(error: unknown) {
  if (error instanceof AuthError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: error.status }
    );
  }

  console.error('Error en API administrativa:', error);

  return NextResponse.json(
    { ok: false, error: 'Error interno del servidor' },
    { status: 500 }
  );
}

async function getAuthorizedTicket(ticketId: string) {
  const { data: ticket, error } = await supabaseAdmin
    .from('support_tickets')
    .select('*')
    .eq('id', ticketId)
    .maybeSingle();

  if (error) throw error;

  if (!ticket) {
    throw new AuthError('Ticket no encontrado', 404);
  }

  const access = await requireCompanyAccess(
    ticket.tenant_id,
    ['admin', 'mentor']
  );

  return { ticket, access };
}

async function queueStatusChange(
  ticket: any,
  status: string,
  idempotencyKey: string
) {
  const { error } = await supabaseAdmin
    .from('integration_outbox')
    .insert({
      tenant_id: ticket.tenant_id,
      aggregate_type: 'support_ticket',
      aggregate_id: ticket.id,
      event_type: 'ticket.status_changed',
      idempotency_key: idempotencyKey,
      payload: {
        ticket_number: ticket.ticket_number,
        status,
      },
      status: 'PENDING',
    });

  if (error) throw error;
}

async function syncCompanyOutbox(companyId: string) {
  // Solo PST tiene credenciales GHL configuradas.
  if (companyId !== PST_COMPANY_ID) return;

  try {
    await processOutboxBatch(5, companyId);
  } catch (error) {
    console.error('Error sincronizando Outbox:', error);
  }
}

export async function GET(req: Request) {
  let stage = 'initialization';

  try {
    const { searchParams } = new URL(req.url);

    const companyId =
      searchParams.get('companyId')?.trim() || '';

    stage = 'authorization';

    const access = await requireCompanyAccess(
      companyId,
      ['admin', 'mentor']
    );

    stage = 'support_tickets';

    const { data: tickets, error: ticketsError } =
      await supabaseAdmin
        .from('support_tickets')
        .select('*')
        .eq('tenant_id', companyId)
        .order('updated_at', { ascending: false })
        .limit(100);

    if (ticketsError) throw ticketsError;

    const ticketList = tickets || [];
    const ticketIds = ticketList.map((t) => t.id);

    console.log('[SERVE] Tickets encontrados:', ticketList.length);

    const messagesByTicket: Record<string, any[]> = {};

    stage = 'support_messages';

    if (ticketIds.length > 0) {
      const { data: messages, error: messagesError } =
        await supabaseAdmin
          .from('support_messages')
          .select('*')
          .in('ticket_id', ticketIds)
          .order('created_at', { ascending: true });

      if (messagesError) throw messagesError;

      for (const msg of messages || []) {
        if (!messagesByTicket[msg.ticket_id]) {
          messagesByTicket[msg.ticket_id] = [];
        }

        messagesByTicket[msg.ticket_id].push(msg);
      }
    }

    stage = 'integration_outbox';

    // Evitar que un fallo en las métricas de GHL
    // impida visualizar los tickets.
    let outboxPendingCount: number | null = null;

    const {
      count,
      error: outboxError,
      status: outboxHttpStatus,
    } = await supabaseAdmin
      .from('integration_outbox')
      .select('id', { count: 'exact' })
      .eq('tenant_id', companyId)
      .in('status', ['PENDING', 'FAILED'])
      .limit(1);

    if (outboxError) {
      console.error('[SERVE] Error Outbox:', {
        status: outboxHttpStatus,
        error: outboxError,
      });
    } else {
      outboxPendingCount = count;
    }

    stage = 'statistics';

    const stats = {
      total: ticketList.length,

      open: ticketList.filter((t) =>
        [
          'NEW',
          'IN_REVIEW',
          'ASSIGNED',
          'IN_PROGRESS',
        ].includes(t.status)
      ).length,

      waitingStudent: ticketList.filter(
        (t) => t.status === 'WAITING_STUDENT'
      ).length,

      escalated: ticketList.filter(
        (t) => t.status === 'ESCALATED'
      ).length,

      resolved: ticketList.filter((t) =>
        ['RESOLVED', 'CLOSED'].includes(t.status)
      ).length,

      syncErrors: ticketList.filter(
        (t) => t.sync_status === 'ERROR'
      ).length,

      outboxPending: outboxPendingCount,
    };

    stage = 'normalize_messages';

    const enrichedTickets = ticketList.map((t) => ({
      ...t,
      messages: (messagesByTicket[t.id] || []).map(
        (m) => normalizeMessage(m, t.student_name)
      ),
    }));

    stage = 'response';

    return NextResponse.json({
      ok: true,

      tenant: {
        company_id: companyId,
        client_name: access.tenant.client_name,
      },

      permissions: {
        role: access.role,
        isSuperAdmin: access.isSuperAdmin,
        canReply: true,
        canUpdateStatus: true,
        canProcessOutbox:
          companyId === PST_COMPANY_ID &&
          (access.isSuperAdmin || access.role === 'admin'),
      },

      staff: {
        full_name: access.staff.full_name,
      },

      warnings: outboxError
        ? ['No se pudo consultar la cola GHL']
        : [],

      stats,
      tickets: enrichedTickets,
    });

  } catch (error) {
    console.error(`[SERVE] Fallo en etapa: ${stage}`, error);

    return handleError(error);
  }
}

export async function POST(req: Request) {
  try {
    // Todas las operaciones requieren personal activo.
    await requireStaff();

    let body: any;

    try {
      body = await req.json();
    } catch {
      throw new AuthError('JSON no válido', 400);
    }

    const action = body?.action;

    // Procesamiento manual de la cola.
    if (action === 'process_outbox') {
      const companyId =
        typeof body.companyId === 'string'
          ? body.companyId.trim()
          : PST_COMPANY_ID;

      await requireCompanyAccess(companyId, ['admin']);

      if (companyId !== PST_COMPANY_ID) {
        throw new AuthError(
          'Integración GHL no configurada',
          400
        );
      }

      const result = await processOutboxBatch(
        20,
        companyId
      );

      return NextResponse.json({
        ok: true,
        result,
      });
    }

    // Respuesta de mentor o administrador.
    if (action === 'reply') {
      const { ticketId, message } = body;
      const visibility = body.visibility ?? 'public';

      if (
        typeof ticketId !== 'string' ||
        !ticketId.trim() ||
        typeof message !== 'string' ||
        !message.trim()
      ) {
        throw new AuthError('Faltan datos', 400);
      }

      if (!['public', 'internal'].includes(visibility)) {
        throw new AuthError('Visibilidad no válida', 400);
      }

      if (message.length > 10000) {
        throw new AuthError('Mensaje demasiado largo', 400);
      }

      const { ticket, access } =
        await getAuthorizedTicket(ticketId);

      // Identidad obtenida de la sesión, no del navegador.
      const senderName =
        access.staff.full_name || 'Equipo de Soporte';

      const { data: savedMsg, error: messageError } =
        await supabaseAdmin
          .from('support_messages')
          .insert({
            ticket_id: ticket.id,
            author_type: 'agent',
            author_id: senderName,
            channel: 'SERVE',
            visibility,
            body: message.trim(),
          })
          .select()
          .single();

      if (messageError) throw messageError;

      // Las notas internas no modifican el estado.
      if (visibility === 'public') {
        const { error: updateError } =
          await supabaseAdmin
            .from('support_tickets')
            .update({
              status: 'WAITING_STUDENT',
              sync_status: 'PENDING',
              resolved_at: null,
            })
            .eq('id', ticket.id)
            .eq('tenant_id', ticket.tenant_id);

        if (updateError) throw updateError;

        await queueStatusChange(
          ticket,
          'WAITING_STUDENT',
          `admin.reply:${savedMsg.id}`
        );

        await syncCompanyOutbox(ticket.tenant_id);
      }

      return NextResponse.json({
        ok: true,
        message: normalizeMessage(
          savedMsg,
          ticket.student_name
        ),
      });
    }

    // Actualización de estado.
    if (action === 'update_status') {
      const { ticketId, status } = body;

      if (
        typeof ticketId !== 'string' ||
        !ticketId.trim() ||
        typeof status !== 'string' ||
        !VALID_STATUSES.includes(status)
      ) {
        throw new AuthError('Datos o estado no válidos', 400);
      }

      const { ticket } =
        await getAuthorizedTicket(ticketId);

      const isResolved = ['RESOLVED', 'CLOSED'].includes(
        status
      );

      const { error: updateError } =
        await supabaseAdmin
          .from('support_tickets')
          .update({
            status,
            sync_status: 'PENDING',
            resolved_at: isResolved
              ? ticket.resolved_at || new Date().toISOString()
              : null,
          })
          .eq('id', ticket.id)
          .eq('tenant_id', ticket.tenant_id);

      if (updateError) throw updateError;

      await queueStatusChange(
        ticket,
        status,
        `admin.status:${ticket.id}:${status}:${Date.now()}`
      );

      await syncCompanyOutbox(ticket.tenant_id);

      return NextResponse.json({
        ok: true,
        status,
      });
    }

    throw new AuthError('Acción no soportada', 400);
  } catch (error) {
    return handleError(error);
  }
}
