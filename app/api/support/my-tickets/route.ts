import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { supabaseAdmin } from '@/lib/supabase';

function extractWhopUserIdFromToken(token: string | null): string | null {
  if (!token) return null;
  try {
    const parts = token.split('.');
    if (parts.length < 2) return null;
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
    return payload?.sub || payload?.user_id || payload?.userId || null;
  } catch {
    return null;
  }
}

export async function GET(req: Request) {
  try {
    const { searchParams } = new URL(req.url);
    const fallbackEmail = (searchParams.get('email') || '').trim().toLowerCase();

    const headersList = await headers();
    const whopToken = headersList.get('x-whop-user-token');
    const whopUserId = extractWhopUserIdFromToken(whopToken);

    if (!whopUserId && !fallbackEmail) {
      return NextResponse.json({ ok: true, tickets: [] });
    }

    let query = supabaseAdmin
      .from('support_tickets')
      .select(
        'id, ticket_number, program, category, status, subject, description, created_at, updated_at'
      )
      .order('updated_at', { ascending: false })
      .limit(20);

    if (whopUserId && fallbackEmail) {
      query = query.or(`whop_user_id.eq.${whopUserId},student_email.ilike.${fallbackEmail}`);
    } else if (whopUserId) {
      query = query.eq('whop_user_id', whopUserId);
    } else if (fallbackEmail) {
      query = query.ilike('student_email', fallbackEmail);
    }

    const { data: tickets, error } = await query;
    if (error) throw error;

    const ticketList = tickets || [];
    const ticketIds = ticketList.map((t) => t.id);

    let messagesByTicket: Record<string, any[]> = {};
    if (ticketIds.length > 0) {
      const { data: messages } = await supabaseAdmin
        .from('support_messages')
        .select('id, ticket_id, sender_role, sender_name, body, created_at')
        .in('ticket_id', ticketIds)
        .eq('visibility', 'public')
        .order('created_at', { ascending: true });

      for (const msg of messages || []) {
        if (!messagesByTicket[msg.ticket_id]) messagesByTicket[msg.ticket_id] = [];
        messagesByTicket[msg.ticket_id].push(msg);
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