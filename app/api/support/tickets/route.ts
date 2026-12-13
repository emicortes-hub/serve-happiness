import { NextResponse } from 'next/server';
import { requireStudent, StudentAuthError } from '@/lib/auth-student';
import { createTicketInputSchema } from '@/lib/support/ticket-validation';
import {
  createSupportTicket,
  sendTelegramFallbackAlert,
  transitionSupportTicketStatus,
} from '@/lib/support/ticket-service';
import { supabaseAdmin } from '@/lib/supabase';

const privateHeaders = { 'Cache-Control': 'private, no-store' };

function authFailure(error: unknown) {
  if (error instanceof StudentAuthError) {
    return NextResponse.json(
      { ok: false, error: error.message },
      { status: error.status, headers: privateHeaders }
    );
  }
  console.error('[SERVE Support] Error de autorización del alumno');
  return NextResponse.json(
    { ok: false, error: 'No se pudo verificar el acceso' },
    { status: 503, headers: privateHeaders }
  );
}

export async function GET(req: Request) {
  let student;
  try {
    student = await requireStudent(req.headers);
  } catch (error) {
    return authFailure(error);
  }

  const { data, error } = await supabaseAdmin
    .from('support_tickets')
    .select(
      'id, ticket_number, program, subject, description, status, priority, resolution, created_at, updated_at, resolved_at'
    )
    .eq('tenant_id', student.companyId)
    .eq('student_whop_id', student.userId)
    .order('created_at', { ascending: false })
    .limit(100);

  if (error) {
    console.error('[SERVE Support] No se pudieron listar tickets');
    return NextResponse.json(
      { ok: false, error: 'No se pudieron cargar las solicitudes' },
      { status: 500, headers: privateHeaders }
    );
  }

  return NextResponse.json(
    { ok: true, tickets: data || [] },
    { headers: privateHeaders }
  );
}

export async function POST(req: Request) {
  let student;
  try {
    student = await requireStudent(req.headers);
  } catch (error) {
    return authFailure(error);
  }

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: 'Solicitud inválida' },
      { status: 400, headers: privateHeaders }
    );
  }

  const parsed = createTicketInputSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { ok: false, error: 'Datos de ticket inválidos' },
      { status: 400, headers: privateHeaders }
    );
  }

  const input = parsed.data;
  const actionType = (input.type || 'create').toLowerCase();
  const caseId = (input.caseId || input.case_id || '').trim();

  if (actionType === 'escalation' || actionType === 'resolved') {
    if (!caseId || caseId.length > 100) {
      return NextResponse.json(
        { ok: false, error: 'Folio inválido' },
        { status: 400, headers: privateHeaders }
      );
    }
    try {
      const nextStatus = actionType === 'resolved' ? 'RESOLVED' : 'ESCALATED';
      const updated = await transitionSupportTicketStatus({
        ticketIdentifier: caseId,
        tenantId: student.companyId,
        studentWhopId: student.userId,
        nextStatus,
        actorType: 'student',
        actorId: student.userId,
        reason:
          actionType === 'escalation'
            ? 'Escalado por el alumno desde portal SERVE'
            : undefined,
      });

      await sendTelegramFallbackAlert({
        tenantId: student.companyId,
        ticketNumber: updated.ticket_number,
        studentName: updated.student_name,
        studentEmail: updated.student_email,
        studentPhone: updated.student_phone,
        program: updated.program,
        description: updated.description,
        type: actionType === 'resolved' ? 'resolved' : 'escalation',
      });

      return NextResponse.json(
        { ok: true, ticket: updated, caseId: updated.ticket_number },
        { headers: privateHeaders }
      );
    } catch (error) {
      if (error instanceof Error && error.message.includes('no encontrado')) {
        return NextResponse.json(
          { ok: false, error: 'Ticket no encontrado' },
          { status: 404, headers: privateHeaders }
        );
      }
      console.error('[SERVE Support] No se pudo actualizar ticket');
      return NextResponse.json(
        { ok: false, error: 'No se pudo actualizar la solicitud' },
        { status: 500, headers: privateHeaders }
      );
    }
  }

  if (actionType !== 'create') {
    return NextResponse.json(
      { ok: false, error: 'Acción no soportada' },
      { status: 400, headers: privateHeaders }
    );
  }

  const studentName = (input.studentName || input.name || input.user_name || '').trim();
  const studentEmail = (
    input.studentEmail ||
    input.email ||
    input.user_email ||
    ''
  ).trim().toLowerCase();
  const studentPhone = (input.studentPhone || input.whatsapp || '').trim() || null;
  const program = (input.program || 'Consulta General').trim();
  const description = (input.description || input.message || '').trim();
  const subject = (input.subject || `${program} - ${studentName}`).trim();

  if (
    !studentName ||
    studentName.length > 120 ||
    !studentEmail ||
    studentEmail.length > 254 ||
    !description ||
    description.length > 10_000 ||
    subject.length > 200 ||
    program.length > 120 ||
    (studentPhone && studentPhone.length > 40)
  ) {
    return NextResponse.json(
      { ok: false, error: 'Datos de ticket inválidos' },
      { status: 400, headers: privateHeaders }
    );
  }

  try {
    const ticket = await createSupportTicket({
      tenantId: student.companyId,
      experienceId: student.experienceId,
      studentWhopId: student.userId,
      studentName,
      studentEmail,
      studentPhone,
      program,
      subject,
      description,
    });

    await sendTelegramFallbackAlert({
      tenantId: student.companyId,
      ticketNumber: ticket.ticket_number,
      studentName: ticket.student_name,
      studentEmail: ticket.student_email,
      studentPhone: ticket.student_phone,
      program: ticket.program,
      description: ticket.description,
      type: 'create',
    });

    return NextResponse.json(
      {
        ok: true,
        ticket: {
          id: ticket.id,
          ticket_number: ticket.ticket_number,
          program: ticket.program,
          subject: ticket.subject,
          description: ticket.description,
          status: ticket.status,
          created_at: ticket.created_at,
          updated_at: ticket.updated_at,
        },
        caseId: ticket.ticket_number,
      },
      { headers: privateHeaders }
    );
  } catch {
    console.error('[SERVE Support] No se pudo crear ticket');
    return NextResponse.json(
      { ok: false, error: 'No se pudo registrar la solicitud' },
      { status: 500, headers: privateHeaders }
    );
  }
}
