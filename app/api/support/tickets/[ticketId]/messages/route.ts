import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';
import { processOutboxBatch } from '@/lib/queues/outbox';

export async function POST(
  req: Request,
  context: { params: Promise<{ ticketId: string }> }
) {
  try {
    const { ticketId } = await context.params;
    const body = await req.json();
    const messageText = (body?.message || '').trim();

    if (!ticketId || !messageText) {
      return NextResponse.json({ ok: false, error: 'Mensaje vacío' }, { status: 400 });
    }

    const { data: ticket, error: tErr } = await supabaseAdmin
      .from('support_tickets')
      .select('*')
      .eq('id', ticketId)
      .single();

    if (tErr || !ticket) {
      return NextResponse.json({ ok: false, error: 'Ticket no encontrado' }, { status: 404 });
    }

    const { data: savedMsg, error: mErr } = await supabaseAdmin
      .from('support_messages')
      .insert({
        ticket_id: ticket.id,
        author_type: 'student',
        author_id: ticket.student_name || ticket.student_email || 'Alumno',
        channel: 'SERVE',
        visibility: 'public',
        body: messageText,
      })
      .select()
      .single();

    if (mErr) {
      console.error('Error insertando respuesta del alumno:', mErr);
      return NextResponse.json({ ok: false, error: mErr.message }, { status: 500 });
    }

    await supabaseAdmin
      .from('support_tickets')
      .update({
        status: 'IN_PROGRESS',
        sync_status: 'PENDING',
      })
      .eq('id', ticket.id);

    try {
      await supabaseAdmin.from('integration_outbox').insert({
        tenant_id: ticket.tenant_id,
        aggregate_type: 'support_ticket',
        aggregate_id: ticket.id,
        event_type: 'student.replied',
        idempotency_key: `student.reply:${savedMsg.id}`,
        payload: {
          ticket_number: ticket.ticket_number,
          message: messageText,
        },
        status: 'PENDING',
      });

      await processOutboxBatch(5);
    } catch (outboxErr) {
      console.error('Aviso outbox en student reply:', outboxErr);
    }

    return NextResponse.json({
      ok: true,
      message: {
        ...savedMsg,
        sender_role: 'student',
        sender_name: ticket.student_name || 'Alumno',
      },
    });
  } catch (error: any) {
    console.error('Error en POST /api/support/tickets/[ticketId]/messages:', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}