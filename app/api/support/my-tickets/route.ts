import { NextResponse } from 'next/server';
import { supabaseAdmin } from '@/lib/supabase';

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const email = (searchParams.get('email') || '').trim().toLowerCase();
    const whopUserId = (searchParams.get('whopUserId') || '').trim();

    if (!whopUserId && !email) {
      return NextResponse.json({ ok: true, tickets: [] });
    }

    let query = supabaseAdmin
      .from('support_tickets')
      .select(
        'id, ticket_number, student_name, program, category, status, subject, description, created_at, updated_at'
      )
      .order('updated_at', { ascending: false })
      .limit(20);

    if (whopUserId && email) {
      query = query.or(`whop_user_id.eq.${whopUserId},student_email.ilike.%${email}%`);
    } else if (whopUserId) {
      query = query.eq('whop_user_id', whopUserId);
    } else {
      query = query.ilike('student_email', `%${email}%`);
    }

    const { data: tickets, error } = await query;
    if (error) {
      console.error('Supabase error en my-tickets:', error);
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const ticketList = tickets || [];
    const ticketIds = ticketList.map((t) => t.id);

    let messagesByTicket: Record<string, any[]> = {};
    if (ticketIds.length > 0) {
      const { data: messages } = await supabaseAdmin
        .from('support_messages')
        .select('id, ticket_id, author_type, author_id, body, created_at')
        .in('ticket_id', ticketIds)
        .eq('visibility', 'public')
        .order('created_at', { ascending: true });

      for (const msg of messages || []) {
        if (!messagesByTicket[msg.ticket_id]) messagesByTicket[msg.ticket_id] = [];
        const rawType = (msg.author_type || 'student').toLowerCase();
        const role = rawType === 'agent' || rawType === 'mentor' ? 'mentor' : rawType;
        messagesByTicket[msg.ticket_id].push({
          id: msg.id,
          ticket_id: msg.ticket_id,
          sender_role: role,
          sender_name:
            msg.author_id ||
            (role === 'mentor' ? 'Equipo Pro Sales Training' : 'Alumno'),
          body: msg.body,
          created_at: msg.created_at,
        });
      }
    }

    return NextResponse.json({
      ok: true,
      tickets: ticketList.map((t) => ({
        ...t,
        messages: messagesByTicket[t.id] || [],
      })),
    });
  } catch (error: any) {
    console.error('Error en GET /api/support/my-tickets:', error);
    return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
  }
}