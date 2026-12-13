import { supabaseAdmin } from '@/lib/supabase';
import { canTransitionStatus, TicketStatus } from './ticket-validation';

export interface CreateTicketParams {
  tenantId: string;
  experienceId?: string | null;
  studentWhopId: string;
  studentName: string;
  studentEmail: string;
  studentPhone?: string | null;
  program?: string | null;
  subject: string;
  description: string;
}

export function escapeTelegramHtml(value: string): string {
  const entities: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
  };
  return value.replace(/[&<>"]/g, (character) => entities[character]);
}

export async function createSupportTicket(params: CreateTicketParams) {
  const { data, error } = await supabaseAdmin.rpc('create_support_ticket_tx', {
    p_tenant_id: params.tenantId,
    p_experience_id: params.experienceId || null,
    p_student_whop_id: params.studentWhopId,
    p_student_name: params.studentName,
    p_student_email: params.studentEmail,
    p_student_phone: params.studentPhone || null,
    p_program: params.program || 'Consulta General',
    p_subject: params.subject,
    p_description: params.description,
  });

  if (error || !data) {
    throw new Error(`Error creando ticket en Supabase: ${error?.message || 'Sin respuesta RPC'}`);
  }

  return data;
}

export async function transitionSupportTicketStatus(params: {
  ticketIdentifier: string;
  tenantId: string;
  studentWhopId: string;
  nextStatus: TicketStatus;
  actorType: 'student' | 'agent' | 'AI' | 'system';
  actorId?: string | null;
  reason?: string;
  resolution?: string;
}) {
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
    params.ticketIdentifier
  );

  const query = supabaseAdmin
    .from('support_tickets')
    .select(
      'id, tenant_id, student_whop_id, ticket_number, student_name, student_email, student_phone, program, subject, description, status'
    )
    .eq('tenant_id', params.tenantId)
    .eq('student_whop_id', params.studentWhopId);
  const { data: ticket, error: fetchError } = await (
    isUuid
      ? query.eq('id', params.ticketIdentifier)
      : query.eq('ticket_number', params.ticketIdentifier)
  ).single();

  if (fetchError || !ticket) {
    throw new Error('Ticket no encontrado para actualizar estado');
  }

  const currentStatus = ticket.status as TicketStatus;
  if (!canTransitionStatus(currentStatus, params.nextStatus)) {
    throw new Error(`Transición de estado no permitida: ${currentStatus} -> ${params.nextStatus}`);
  }

  const nowIso = new Date().toISOString();
  const updatePayload: Record<string, string> = {
    status: params.nextStatus,
    updated_at: nowIso,
  };

  if (params.nextStatus === 'ESCALATED' && params.reason) {
    updatePayload.escalation_reason = params.reason;
  }
  if (params.nextStatus === 'RESOLVED') {
    updatePayload.resolved_at = nowIso;
    if (params.resolution) updatePayload.resolution = params.resolution;
  }
  if (params.nextStatus === 'CLOSED') {
    updatePayload.closed_at = nowIso;
  }

  const { data: updated, error: updateError } = await supabaseAdmin
    .from('support_tickets')
    .update(updatePayload)
    .eq('id', ticket.id)
    .eq('tenant_id', params.tenantId)
    .eq('student_whop_id', params.studentWhopId)
    .select(
      'id, ticket_number, program, subject, description, status, student_name, student_email, student_phone, created_at, updated_at, resolved_at'
    )
    .single();

  if (updateError || !updated) {
    throw new Error(`Error actualizando estado: ${updateError?.message}`);
  }

  // Registrar auditoría en support_ticket_events
  const { error: eventError } = await supabaseAdmin.from('support_ticket_events').insert({
    tenant_id: params.tenantId,
    ticket_id: ticket.id,
    actor_type: params.actorType,
    actor_id: params.actorId || null,
    event_type: `STATUS_CHANGED_TO_${params.nextStatus}`,
    payload: {
      from: currentStatus,
      to: params.nextStatus,
      reason: params.reason || null,
    },
  });
  if (eventError) {
    throw new Error('Error registrando cambio de estado');
  }

  // Encolar evento en Outbox si se escaló
  if (params.nextStatus === 'ESCALATED') {
    const { error: outboxError } = await supabaseAdmin.from('integration_outbox').insert({
      tenant_id: params.tenantId,
      event_type: 'ticket.escalated',
      aggregate_id: ticket.id,
      payload: updated,
      idempotency_key: `ticket.escalated:${ticket.id}:${nowIso}`,
    });
    if (outboxError) {
      throw new Error('Error registrando escalación');
    }
  }

  return updated;
}

export async function sendTelegramFallbackAlert(params: {
  tenantId: string;
  ticketNumber: string;
  studentName: string;
  studentEmail: string;
  studentPhone?: string | null;
  program?: string | null;
  description: string;
  type: 'create' | 'escalation' | 'resolved';
}) {
  try {
    const { data: tenant } = await supabaseAdmin
      .from('tenants')
      .select('telegram_chat_id, zoom_url')
      .eq('company_id', params.tenantId)
      .maybeSingle();

    const token = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = tenant?.telegram_chat_id || process.env.TELEGRAM_CHAT_ID;
    const zoomUrl =
      tenant?.zoom_url ||
      'https://us02web.zoom.us/j/9272409073?pwd=feP7nGIvZidKJBcqb6v3roewaQrQX1.1';

    if (!token || !chatId) return;

    const cleanPhone = (params.studentPhone || '').replace(/\D/g, '');
    let header = '🚨 <b>NUEVO TICKET REGISTRADO</b>';
    if (params.type === 'escalation') header = '⚡ <b>TICKET ESCALADO A MENTOR HUMANO</b>';
    if (params.type === 'resolved') header = '✅ <b>TICKET MARCADO COMO RESUELTO</b>';

    const text = `
${header}

<b>Folio:</b> <code>${escapeTelegramHtml(params.ticketNumber)}</code>
<b>Alumno:</b> ${escapeTelegramHtml(params.studentName)}
<b>Programa:</b> ${escapeTelegramHtml(params.program || 'Consulta General')}
<b>Correo:</b> <code>${escapeTelegramHtml(params.studentEmail)}</code>
<b>WhatsApp:</b> <code>${escapeTelegramHtml(params.studentPhone || 'No proporcionado')}</code>

<b>Consulta comercial:</b>
<i>"${escapeTelegramHtml(params.description)}"</i>
    `.trim();

    const actionRow: { text: string; url: string }[] = [];
    if (cleanPhone) {
      actionRow.push({
        text: '💬 Abrir WhatsApp',
        url: `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
          `Hola ${params.studentName}, te contacto del equipo de Pro Sales Training respecto a tu consulta (${params.ticketNumber}).`
        )}`,
      });
    }
    actionRow.push({ text: '🎥 Sala Zoom', url: zoomUrl });

    await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text,
        parse_mode: 'HTML',
        reply_markup: { inline_keyboard: [actionRow] },
      }),
    });
  } catch (err) {
    // Nunca fallar la creación del ticket si Telegram tiene un inconveniente temporal
    console.error('Aviso: fallo no bloqueante enviando alerta a Telegram:', err);
  }
}