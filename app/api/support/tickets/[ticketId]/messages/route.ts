import { NextResponse } from 'next/server';
import { requireStudent, StudentAuthError } from '@/lib/auth-student';
import { supabaseAdmin } from '@/lib/supabase';

const privateHeaders = { 'Cache-Control': 'private, no-store' };
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(
  req: Request,
  context: { params: Promise<{ ticketId: string }> }
) {
  let student;
  try {
    student = await requireStudent(req.headers);
  } catch (error) {
    const status = error instanceof StudentAuthError ? error.status : 503;
    const message =
      error instanceof StudentAuthError
        ? error.message
        : 'No se pudo verificar el acceso';
    return NextResponse.json(
      { ok: false, error: message },
      { status, headers: privateHeaders }
    );
  }

  const { ticketId } = await context.params;
  if (!UUID_PATTERN.test(ticketId)) {
    return NextResponse.json(
      { ok: false, error: 'Ticket no encontrado' },
      { status: 404, headers: privateHeaders }
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Solicitud inválida' },
      { status: 400, headers: privateHeaders }
    );
  }

  const messageText =
    typeof body === 'object' &&
    body !== null &&
    'message' in body &&
    typeof body.message === 'string'
      ? body.message.trim()
      : '';
  if (!messageText || messageText.length > 10_000) {
    return NextResponse.json(
      { ok: false, error: 'Mensaje inválido' },
      { status: 400, headers: privateHeaders }
    );
  }

  const { data: ticket, error: ticketError } = await supabaseAdmin
    .from('support_tickets')
    .select(
      'id, tenant_id, student_whop_id, ticket_number, student_name, status'
    )
    .eq('id', ticketId)
    .eq('tenant_id', student.companyId)
    .eq('student_whop_id', student.userId)
    .maybeSingle();

  if (ticketError) {
    console.error('[SERVE Support] Error consultando ticket');
    return NextResponse.json(
      { ok: false, error: 'No se pudo cargar la solicitud' },
      { status: 500, headers: privateHeaders }
    );
  }
  if (!ticket) {
    return NextResponse.json(
      { ok: false, error: 'Ticket no encontrado' },
      { status: 404, headers: privateHeaders }
    );
  }
  if (['CLOSED', 'RESOLVED'].includes(ticket.status)) {
    return NextResponse.json(
      { ok: false, error: 'La solicitud está cerrada' },
      { status: 409, headers: privateHeaders }
    );
  }

  const { data: savedMessage, error: messageError } = await supabaseAdmin
    .from('support_messages')
    .insert({
      ticket_id: ticket.id,
      tenant_id: student.companyId,
      author_type: 'student',
      author_id: student.userId,
      channel: 'SERVE',
      visibility: 'public',
      body: messageText,
    })
    .select('id, ticket_id, author_type, author_id, body, created_at')
    .single();

  if (messageError || !savedMessage) {
    console.error('[SERVE Support] No se pudo guardar mensaje');
    return NextResponse.json(
      { ok: false, error: 'No se pudo guardar el mensaje' },
      { status: 500, headers: privateHeaders }
    );
  }

  const { error: updateError } = await supabaseAdmin
    .from('support_tickets')
    .update({ status: 'IN_PROGRESS', sync_status: 'PENDING' })
    .eq('id', ticket.id)
    .eq('tenant_id', student.companyId)
    .eq('student_whop_id', student.userId);

  const { error: outboxError } = await supabaseAdmin
    .from('integration_outbox')
    .insert({
      tenant_id: student.companyId,
      aggregate_type: 'support_ticket',
      aggregate_id: ticket.id,
      event_type: 'ticket.message.added',
      idempotency_key: `student.reply:${savedMessage.id}`,
      payload: {
        ticket_number: ticket.ticket_number,
        message_body: messageText,
      },
      status: 'PENDING',
    });

  if (outboxError || updateError) {
    console.error('[SERVE Support] No se pudo actualizar estado o Outbox');
  }

  return NextResponse.json(
    {
      ok: true,
      message: {
        id: savedMessage.id,
        ticket_id: savedMessage.ticket_id,
        sender_role: 'student',
        sender_name: ticket.student_name || 'Alumno',
        body: savedMessage.body,
        created_at: savedMessage.created_at,
      },
      ...(updateError || outboxError
        ? { warning: 'El mensaje se guardó, pero la sincronización está pendiente.' }
        : {}),
    },
    { headers: privateHeaders }
  );
}
