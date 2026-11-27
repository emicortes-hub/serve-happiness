'use client';

import React, { useEffect, useState } from 'react';

interface StudentMessage {
  id: string;
  sender_role: 'student' | 'mentor' | 'system';
  sender_name: string;
  body: string;
  created_at: string;
}

interface StudentTicket {
  id: string;
  ticket_number: string;
  program: string;
  status: string;
  subject: string;
  description: string;
  created_at: string;
  updated_at: string;
  messages: StudentMessage[];
}

const STATUS_BADGE: Record<string, { label: string; className: string }> = {
  NEW: { label: 'Recibido', className: 'bg-sky-500/15 text-sky-300 border-sky-500/30' },
  IN_REVIEW: { label: 'En Revisión', className: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30' },
  ASSIGNED: { label: 'Asignado', className: 'bg-blue-500/15 text-blue-300 border-blue-500/30' },
  IN_PROGRESS: { label: 'En Progreso', className: 'bg-amber-500/15 text-amber-300 border-amber-500/30' },
  WAITING_STUDENT: {
    label: 'Respondido por Mentor',
    className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
  },
  ESCALATED: { label: 'En Atención Prioritaria', className: 'bg-rose-500/15 text-rose-300 border-rose-500/30' },
  RESOLVED: { label: 'Resuelto', className: 'bg-slate-500/20 text-slate-300 border-slate-500/30' },
  CLOSED: { label: 'Cerrado', className: 'bg-slate-800 text-slate-400 border-slate-700' },
};

export function MyTicketsPanel({ studentEmail }: { studentEmail?: string }) {
  const [tickets, setTickets] = useState<StudentTicket[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [replyByTicket, setReplyByTicket] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);

  const fetchMyTickets = async () => {
    try {
      const savedEmail =
        studentEmail || (typeof window !== 'undefined' ? localStorage.getItem('pst_student_email') || '' : '');
      const url = savedEmail
        ? `/api/support/my-tickets?email=${encodeURIComponent(savedEmail)}`
        : '/api/support/my-tickets';

      const res = await fetch(url);
      const data = await res.json();
      if (data.ok) {
        setTickets(data.tickets || []);
        if (!expandedId && data.tickets?.length > 0) {
          setExpandedId(data.tickets[0].id);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMyTickets();
  }, [studentEmail]);

  const handleReply = async (ticketId: string) => {
    const text = (replyByTicket[ticketId] || '').trim();
    if (!text || sendingId) return;

    setSendingId(ticketId);
    try {
      const res = await fetch(`/api/support/tickets/${ticketId}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, senderRole: 'student' }),
      });
      const data = await res.json();
      if (data.ok) {
        setReplyByTicket((prev) => ({ ...prev, [ticketId]: '' }));
        await fetchMyTickets();
      }
    } finally {
      setSendingId(null);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0b1324] p-6 text-xs text-slate-400">
        Cargando tus solicitudes...
      </div>
    );
  }

  return (
    <section className="rounded-2xl border border-slate-800 bg-[#0b1324] p-6 space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-blue-600 text-xs font-bold text-white">
            02
          </span>
          <div>
            <h2 className="text-base font-bold text-white">Mis solicitudes</h2>
            <p className="text-xs text-slate-400">
              Consulta el estado de tus casos y responde directamente al equipo de Pro Sales Training.
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={fetchMyTickets}
          className="rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          Actualizar
        </button>
      </div>

      {tickets.length === 0 ? (
        <div className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-6 text-center text-xs text-slate-400">
          Aún no tienes solicitudes registradas con tu cuenta.
        </div>
      ) : (
        <div className="space-y-3">
          {tickets.map((ticket) => {
            const badge = STATUS_BADGE[ticket.status] || {
              label: ticket.status,
              className: 'bg-slate-800 text-slate-300 border-slate-700',
            };
            const isOpen = expandedId === ticket.id;

            return (
              <div
                key={ticket.id}
                className="rounded-xl border border-slate-800 bg-[#0f172a] overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : ticket.id)}
                  className="w-full p-4 text-left flex items-center justify-between gap-3 hover:bg-slate-900/60 transition"
                >
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs font-bold text-blue-400">
                        {ticket.ticket_number}
                      </span>
                      <span className="text-xs text-slate-500">•</span>
                      <span className="text-xs text-slate-400">{ticket.program}</span>
                    </div>
                    <p className="text-sm font-semibold text-white mt-1">{ticket.subject}</p>
                  </div>

                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${badge.className}`}
                  >
                    {badge.label}
                  </span>
                </button>

                {isOpen && (
                  <div className="border-t border-slate-800 p-4 space-y-3 bg-[#090f1d]">
                    <div className="rounded-lg border border-slate-800 bg-slate-900/70 p-3">
                      <p className="text-[11px] text-slate-400 mb-1">Tu consulta inicial</p>
                      <p className="text-xs text-slate-200 whitespace-pre-wrap">{ticket.description}</p>
                    </div>

                    {ticket.messages.map((msg) => {
                      const isMentor = msg.sender_role === 'mentor';
                      return (
                        <div
                          key={msg.id}
                          className={`rounded-lg border p-3 ${
                            isMentor
                              ? 'border-blue-500/30 bg-blue-950/30 ml-4'
                              : 'border-slate-800 bg-slate-900/70 mr-4'
                          }`}
                        >
                          <div className="flex justify-between text-[11px] mb-1">
                            <span className={isMentor ? 'font-semibold text-blue-300' : 'text-slate-300'}>
                              {msg.sender_name} {isMentor ? '(Equipo Pro Sales)' : '(Tú)'}
                            </span>
                            <span className="text-slate-500">
                              {new Date(msg.created_at).toLocaleString('es-MX')}
                            </span>
                          </div>
                          <p className="text-xs text-slate-100 whitespace-pre-wrap">{msg.body}</p>
                        </div>
                      );
                    })}

                    {ticket.status !== 'CLOSED' && (
                      <div className="pt-2 flex gap-2">
                        <input
                          type="text"
                          value={replyByTicket[ticket.id] || ''}
                          onChange={(e) =>
                            setReplyByTicket((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                          }
                          placeholder="Escribe un mensaje de seguimiento..."
                          className="flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-white placeholder-slate-500 focus:border-blue-500 focus:outline-none"
                        />
                        <button
                          type="button"
                          disabled={sendingId === ticket.id || !(replyByTicket[ticket.id] || '').trim()}
                          onClick={() => handleReply(ticket.id)}
                          className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
                        >
                          {sendingId === ticket.id ? 'Enviando...' : 'Responder'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}