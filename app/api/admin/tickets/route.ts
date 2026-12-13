import { NextResponse } from 'next/server';
import { requireCompanyAccess, AuthError } from '@/lib/auth';
import { supabaseAdmin } from '@/lib/supabase';
import { isOutboxPaused, processOutboxBatch } from '@/lib/queues/outbox';
import {
  canTransitionStatus,
  TICKET_STATUSES,
  type TicketStatus,
} from '@/lib/support/ticket-validation';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

function authResponse(error: unknown) {
  if (error instanceof AuthError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: error.status, headers: privateHeaders }
    );
  }
  console.error('[SERVE Admin] Error validando personal');
  return NextResponse.json(
    { ok: false, error: 'No se pudo verificar el acceso' },
    { status: 503, headers: privateHeaders }
  );
}

function normalizeMessage(
  message: Record<string, unknown>,
  studentName = 'Alumno'
) {
  const rawType =
    typeof message.author_type === 'string'
      ? message.author_type.toLowerCase()
      : 'student';
  const role = rawType === 'agent' || rawType === 'mentor' ? 'mentor' : rawType;
  return {
    ...message,
    sender_role: role,
    sender_name:
      message.author_id ||
      (role === 'mentor'
        ? 'Equipo Pro Sales Training'
        : role === 'system'
          ? 'Sistema'
          : studentName),
  };
}

export async function GET(req: Request) {
  const companyId = new URL(req.url).searchParams.get('companyId') || '';
  let access;
  try {
    access = await requireCompanyAccess(companyId);
  } catch (error) {
    return authResponse(error);
  }

  const { data: tickets, error: ticketsError } = await supabaseAdmin
    .from('support_tickets')
    .select(
      'id, tenant_id, ticket_number, student_whop_id, student_name, student_email, student_phone, program, category, subject, description, status, priority, resolution, sync_status, created_at, updated_at, resolved_at, assigned_to'
    )
    .eq('tenant_id', companyId)
    .order('updated_at', { ascending: false })
    .limit(100);

  if (ticketsError) {
    console.error('[SERVE Admin] No se pudieron cargar tickets');
    return NextResponse.json(
      { ok: false, error: 'No se pudieron cargar los tickets' },
      { status: 500, headers: privateHeaders }
    );
  }

  const ticketList = tickets || [];
  const ticketIds = ticketList.map((ticket) => ticket.id);
  const messagesByTicket: Record<string, Record<string, unknown>[]> = {};

  if (ticketIds.length > 0) {
    const { data: messages, error: messagesError } = await supabaseAdmin
      .from('support_messages')
      .select(
        'id, ticket_id, author_type, author_id, channel, visibility, body, created_at'
      )
      .in('ticket_id', ticketIds)
      .order('created_at', { ascending: true });

    if (messagesError) {
      console.error('[SERVE Admin] No se pudieron cargar mensajes');
      return NextResponse.json(
        { ok: false, error: 'No se pudieron cargar los mensajes' },
        { status: 500, headers: privateHeaders }
      );
    }

    for (const message of messages || []) {
      const ticketMessages = messagesByTicket[message.ticket_id] || [];
      ticketMessages.push(message);
      messagesByTicket[message.ticket_id] = ticketMessages;
    }
  }

  const { count: outboxPendingCount, error: outboxError } = await supabaseAdmin
    .from('integration_outbox')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', companyId)
    .in('status', ['PENDING', 'FAILED']);

  if (outboxError) {
    console.error('[SERVE Admin] No se pudo consultar Outbox');
    return NextResponse.json(
      { ok: false, error: 'No se pudo cargar el estado de sincronización' },
      { status: 500, headers: privateHeaders }
    );
  }

  const stats = {
    total: ticketList.length,
    open: ticketList.filter((ticket) =>
      ['NEW', 'IN_REVIEW', 'ASSIGNED', 'IN_PROGRESS'].includes(ticket.status)
    ).length,
    waitingStudent: ticketList.filter((ticket) => ticket.status === 'WAITING_STUDENT')
      .length,
    escalated: ticketList.filter((ticket) => ticket.status === 'ESCALATED').length,
    resolved: ticketList.filter((ticket) =>
      ['RESOLVED', 'CLOSED'].includes(ticket.status)
    ).length,
    syncErrors: ticketList.filter((ticket) => ticket.sync_status === 'FAILED').length,
    outboxPending: outboxPendingCount || 0,
  };

  return NextResponse.json(
    {
      ok: true,
      outboxPaused: isOutboxPaused(),
      tenant: access.tenant,
      staff: {
        id: access.user.id,
        fullName: access.staff.full_name,
        role: access.role,
      },
      stats,
      tickets: ticketList.map((ticket) => ({
        ...ticket,
        messages: (messagesByTicket[ticket.id] || []).map((message) =>
          normalizeMessage(message, ticket.student_name)
        ),
      })),
    },
    { headers: privateHeaders }
  );
}

export async function POST(req: Request) {
  let body: Record<string, unknown>;
  try {
    const value: unknown = await req.json();
    if (typeof value !== 'object' || value === null || Array.isArray(value)) {
      return NextResponse.json(
        { ok: false, error: 'Solicitud inválida' },
        { status: 400, headers: privateHeaders }
      );
    }
    body = value as Record<string, unknown>;
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Solicitud inválida' },
      { status: 400, headers: privateHeaders }
    );
  }

  const action = body.action;
  const companyId =
    typeof body.companyId === 'string' ? body.companyId.trim() : '';
  if (!companyId) {
    return NextResponse.json(
      { ok: false, error: 'Empresa requerida' },
      { status: 400, headers: privateHeaders }
    );
  }

  let access;
  try {
    access = await requireCompanyAccess(
      companyId,
      action === 'update_status' || action === 'process_outbox'
        ? ['admin']
        : ['admin', 'mentor']
    );
  } catch (error) {
    return authResponse(error);
  }

  if (action === 'process_outbox') {
    if (!access.isSuperAdmin) {
      return NextResponse.json(
        { ok: false, error: 'Acceso denegado' },
        { status: 403, headers: privateHeaders }
      );
    }
    if (isOutboxPaused()) {
      return NextResponse.json(
        {
          ok: false,
          error: 'La sincronización con GHL está en mantenimiento',
          outboxPaused: true,
        },
        { status: 503, headers: privateHeaders }
      );
    }
    try {
      const result = await processOutboxBatch(20);
      return NextResponse.json(
        { ok: true, result },
        { headers: privateHeaders }
      );
    } catch {
      console.error('[SERVE Admin] Error procesando el Outbox');
      return NextResponse.json(
        { ok: false, error: 'No se pudo procesar la sincronización' },
        { status: 500, headers: privateHeaders }
      );
    }
  }

  const ticketId = typeof body.ticketId === 'string' ? body.ticketId : '';
  if (!ticketId) {
    return NextResponse.json(
      { ok: false, error: 'Ticket requerido' },
      { status: 400, headers: privateHeaders }
    );
  }

  const { data: ticket, error: ticketError } = await supabaseAdmin
    .from('support_tickets')
    .select(
      'id, tenant_id, ticket_number, student_name, status'
    )
    .eq('id', ticketId)
    .eq('tenant_id', companyId)
    .maybeSingle();

  if (ticketError) {
    console.error('[SERVE Admin] Error consultando ticket');
    return NextResponse.json(
      { ok: false, error: 'No se pudo cargar el ticket' },
      { status: 500, headers: privateHeaders }
    );
  }
  if (!ticket) {
    return NextResponse.json(
      { ok: false, error: 'Ticket no encontrado' },
      { status: 404, headers: privateHeaders }
    );
  }

  if (action === 'reply') {
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    const visibility = body.visibility === 'internal' ? 'internal' : 'public';
    if (!message || message.length > 10_000) {
      return NextResponse.json(
        { ok: false, error: 'Mensaje inválido' },
        { status: 400, headers: privateHeaders }
      );
    }

    const { data: savedMessage, error: messageError } = await supabaseAdmin
      .from('support_messages')
      .insert({
        ticket_id: ticket.id,
        author_type: 'agent',
        author_id: access.staff.full_name || access.user.email || 'Equipo de soporte',
        channel: 'SERVE',
        visibility,
        body: message,
      })
      .select(
        'id, ticket_id, author_type, author_id, channel, visibility, body, created_at'
      )
      .single();

    if (messageError || !savedMessage) {
      console.error('[SERVE Admin] No se pudo guardar respuesta');
      return NextResponse.json(
        { ok: false, error: 'No se pudo guardar la respuesta' },
        { status: 500, headers: privateHeaders }
      );
    }

    if (visibility === 'public') {
      const { error: updateError } = await supabaseAdmin
        .from('support_tickets')
        .update({ status: 'WAITING_STUDENT', sync_status: 'PENDING' })
        .eq('id', ticket.id)
        .eq('tenant_id', companyId);

      const { error: outboxError } = await supabaseAdmin
        .from('integration_outbox')
        .insert({
          tenant_id: companyId,
          aggregate_type: 'support_ticket',
          aggregate_id: ticket.id,
          event_type: 'ticket.status_changed',
          idempotency_key: `admin.reply:${savedMessage.id}`,
          payload: {
            ticket_number: ticket.ticket_number,
            status: 'WAITING_STUDENT',
          },
          status: 'PENDING',
        });

      if (updateError || outboxError) {
        console.error('[SERVE Admin] Error actualizando ticket o Outbox');
        return NextResponse.json(
          {
            ok: true,
            message: normalizeMessage(savedMessage, ticket.student_name),
            warning: 'La respuesta se guardó, pero la sincronización está pendiente.',
          },
          { headers: privateHeaders }
        );
      }

    }

    return NextResponse.json(
      { ok: true, message: normalizeMessage(savedMessage, ticket.student_name) },
      { headers: privateHeaders }
    );
  }

  if (action === 'update_status') {
    const status =
      typeof body.status === 'string' &&
      TICKET_STATUSES.includes(body.status as TicketStatus)
        ? (body.status as TicketStatus)
        : null;
    if (!status) {
      return NextResponse.json(
        { ok: false, error: 'Estado inválido' },
        { status: 400, headers: privateHeaders }
      );
    }

    if (
      !canTransitionStatus(ticket.status as TicketStatus, status)
    ) {
      return NextResponse.json(
        { ok: false, error: 'Transición de estado no permitida' },
        { status: 409, headers: privateHeaders }
      );
    }

    const { error: updateError } = await supabaseAdmin
      .from('support_tickets')
      .update({
        status,
        sync_status: 'PENDING',
        ...(status === 'RESOLVED' ? { resolved_at: new Date().toISOString() } : {}),
      })
      .eq('id', ticket.id)
      .eq('tenant_id', companyId);

    if (updateError) {
      console.error('[SERVE Admin] No se pudo actualizar estado');
      return NextResponse.json(
        { ok: false, error: 'No se pudo actualizar el estado' },
        { status: 500, headers: privateHeaders }
      );
    }

    const { error: outboxError } = await supabaseAdmin
      .from('integration_outbox')
      .insert({
        tenant_id: companyId,
        aggregate_type: 'support_ticket',
        aggregate_id: ticket.id,
        event_type: 'ticket.status_changed',
        idempotency_key: `admin.status:${ticket.id}:${status}:${Date.now()}`,
        payload: { ticket_number: ticket.ticket_number, status },
        status: 'PENDING',
      });

    if (outboxError) {
      console.error('[SERVE Admin] No se pudo encolar cambio de estado');
      return NextResponse.json(
        {
          ok: true,
          status,
          warning: 'El estado cambió, pero la sincronización está pendiente.',
        },
        { headers: privateHeaders }
      );
    }

    return NextResponse.json({ ok: true, status }, { headers: privateHeaders });
  }

  return NextResponse.json(
    { ok: false, error: 'Acción no soportada' },
    { status: 400, headers: privateHeaders }
  );
}
