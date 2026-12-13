import { NextResponse } from 'next/server';
import { requireStudent, StudentAuthError } from '@/lib/auth-student';
import { supabaseAdmin } from '@/lib/supabase';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

export async function GET(req: Request) {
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

  const { data: tickets, error } = await supabaseAdmin
    .from('support_tickets')
    .select(
      'id, ticket_number, student_name, program, category, status, subject, description, created_at, updated_at'
    )
    .eq('tenant_id', student.companyId)
    .eq('student_whop_id', student.userId)
    .order('updated_at', { ascending: false })
    .limit(20);

  if (error) {
    console.error('[SERVE Support] No se pudieron listar tickets del alumno');
    return NextResponse.json(
      { ok: false, error: 'No se pudieron cargar las solicitudes' },
      { status: 500, headers: privateHeaders }
    );
  }

  const ticketList = tickets || [];
  const ticketIds = ticketList.map((ticket) => ticket.id);
  const messagesByTicket: Record<string, Record<string, unknown>[]> = {};

  if (ticketIds.length > 0) {
    const { data: messages, error: messagesError } = await supabaseAdmin
      .from('support_messages')
      .select('id, ticket_id, author_type, author_id, body, created_at')
      .in('ticket_id', ticketIds)
      .eq('tenant_id', student.companyId)
      .eq('visibility', 'public')
      .order('created_at', { ascending: true });

    if (messagesError) {
      console.error('[SERVE Support] No se pudieron cargar mensajes');
      return NextResponse.json(
        { ok: false, error: 'No se pudieron cargar las respuestas' },
        { status: 500, headers: privateHeaders }
      );
    }

    for (const message of messages || []) {
      const rawType =
        typeof message.author_type === 'string'
          ? message.author_type.toLowerCase()
          : 'student';
      const role = rawType === 'agent' || rawType === 'mentor' ? 'mentor' : rawType;
      const ticketMessages = messagesByTicket[message.ticket_id] || [];
      ticketMessages.push({
        id: message.id,
        ticket_id: message.ticket_id,
        sender_role: role,
        sender_name:
          role === 'mentor'
            ? message.author_id || 'Equipo Pro Sales Training'
            : role === 'system'
              ? 'Sistema'
              : 'Tú',
        body: message.body,
        created_at: message.created_at,
      });
      messagesByTicket[message.ticket_id] = ticketMessages;
    }
  }

  return NextResponse.json(
    {
      ok: true,
      tickets: ticketList.map((ticket) => ({
        ...ticket,
        messages: messagesByTicket[ticket.id] || [],
      })),
    },
    { headers: privateHeaders }
  );
}
