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

const STATUS_META: Record<string, { label: string; bg: string; color: string; border: string }> = {
  NEW: { label: 'Recibido', bg: 'rgba(0, 162, 255, 0.14)', color: '#38bdf8', border: 'rgba(0, 162, 255, 0.35)' },
  IN_REVIEW: { label: 'En Revisión', bg: 'rgba(99, 102, 241, 0.16)', color: '#818cf8', border: 'rgba(99, 102, 241, 0.35)' },
  ASSIGNED: { label: 'Asignado', bg: 'rgba(59, 130, 246, 0.16)', color: '#60a5fa', border: 'rgba(59, 130, 246, 0.35)' },
  IN_PROGRESS: { label: 'En Progreso', bg: 'rgba(245, 158, 11, 0.16)', color: '#fbbf24', border: 'rgba(245, 158, 11, 0.35)' },
  WAITING_STUDENT: { label: 'Respondido por Mentor', bg: 'rgba(16, 185, 129, 0.16)', color: '#34d399', border: 'rgba(16, 185, 129, 0.35)' },
  ESCALATED: { label: 'Atención Prioritaria', bg: 'rgba(244, 63, 94, 0.16)', color: '#fb7185', border: 'rgba(244, 63, 94, 0.35)' },
  RESOLVED: { label: 'Resuelto', bg: 'rgba(148, 163, 184, 0.16)', color: '#cbd5e1', border: 'rgba(148, 163, 184, 0.35)' },
  CLOSED: { label: 'Cerrado', bg: 'rgba(51, 65, 85, 0.3)', color: '#94a3b8', border: '#334155' },
};

export function MyTicketsPanel({ studentEmail }: { studentEmail?: string }) {
  const [tickets, setTickets] = useState<StudentTicket[]>([]);
  const [emailInput, setEmailInput] = useState<string>('');
  const [searchedEmail, setSearchedEmail] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [replyByTicket, setReplyByTicket] = useState<Record<string, string>>({});
  const [sendingId, setSendingId] = useState<string | null>(null);

  const fetchMyTickets = async (targetEmail?: string) => {
    const emailToUse = (
      targetEmail ??
      emailInput ??
      studentEmail ??
      (typeof window !== 'undefined' ? localStorage.getItem('pst_student_email') || '' : '')
    )
      .trim()
      .toLowerCase();

    if (!emailToUse) {
      setTickets([]);
      return;
    }

    setLoading(true);
    setSearchedEmail(emailToUse);
    try {
      if (typeof window !== 'undefined') {
        localStorage.setItem('pst_student_email', emailToUse);
      }
      const res = await fetch(`/api/support/my-tickets?email=${encodeURIComponent(emailToUse)}`);
      const data = await res.json();
      if (data.ok) {
        setTickets(data.tickets || []);
        if (data.tickets?.length > 0 && !expandedId) {
          setExpandedId(data.tickets[0].id);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    const initial =
      studentEmail ||
      (typeof window !== 'undefined' ? localStorage.getItem('pst_student_email') || '' : '');
    if (initial) {
      setEmailInput(initial);
      fetchMyTickets(initial);
    }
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
        await fetchMyTickets(emailInput);
      }
    } finally {
      setSendingId(null);
    }
  };

  return (
    <section
      style={{
        marginTop: '24px',
        backgroundColor: '#0f192d',
        border: '1px solid #1a2a47',
        borderRadius: '14px',
        padding: '28px',
        boxShadow: '0 16px 36px -12px rgba(0, 0, 0, 0.7)',
        position: 'relative',
      }}
    >
      <div
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '3px',
          background: 'linear-gradient(135deg, #0076f5 0%, #00a8ff 100%)',
          borderTopLeftRadius: '14px',
          borderTopRightRadius: '14px',
        }}
      />

      {/* Header */}
      <div
        style={{
          display: 'flex',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '14px',
          marginBottom: '20px',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
          <div
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              backgroundColor: 'rgba(0, 118, 245, 0.12)',
              border: '1px solid rgba(0, 162, 255, 0.28)',
              color: '#00a2ff',
              fontWeight: 900,
              fontSize: '14px',
              display: 'grid',
              placeItems: 'center',
              flexShrink: 0,
            }}
          >
            02
          </div>
          <div>
            <h2 style={{ fontSize: '19px', fontWeight: 800, margin: '0 0 4px', color: '#ffffff' }}>
              Mis solicitudes
            </h2>
            <p style={{ margin: 0, fontSize: '13px', color: '#8b9bb4' }}>
              Consulta el estado de tus casos y responde al equipo de Pro Sales Training.
            </p>
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            fetchMyTickets(emailInput);
          }}
          style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', width: '100%' }}
        >
          <input
            type="email"
            value={emailInput}
            onChange={(e) => setEmailInput(e.target.value)}
            placeholder="Correo con el que abriste tu ticket..."
            style={{
              flex: 1,
              minWidth: '210px',
              border: '1px solid #1a2a47',
              borderRadius: '10px',
              backgroundColor: '#081120',
              padding: '10px 14px',
              color: '#ffffff',
              outline: 'none',
              fontSize: '13px',
            }}
          />
          <button
            type="submit"
            disabled={loading}
            style={{
              border: 'none',
              background: 'linear-gradient(135deg, #0076f5 0%, #00a8ff 100%)',
              color: '#ffffff',
              padding: '10px 18px',
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '12px',
              cursor: loading ? 'not-allowed' : 'pointer',
              opacity: loading ? 0.7 : 1,
            }}
          >
            {loading ? 'Buscando…' : 'Consultar'}
          </button>
        </form>
      </div>

      {/* Lista de tickets */}
      {tickets.length === 0 ? (
        <div
          style={{
            backgroundColor: '#081120',
            border: '1px solid #16243d',
            borderRadius: '11px',
            padding: '20px',
            textAlign: 'center',
            fontSize: '12px',
            color: '#8b9bb4',
            lineHeight: 1.5,
          }}
        >
          {searchedEmail
            ? `No encontramos solicitudes registradas con "${searchedEmail}". Verifica que sea exactamente el mismo correo que usaste en el formulario.`
            : 'Ingresa el correo con el que abriste tu solicitud para ver tus tickets y respuestas.'}
        </div>
      ) : (
        <div style={{ display: 'grid', gap: '12px' }}>
          {tickets.map((ticket) => {
            const meta = STATUS_META[ticket.status] || {
              label: ticket.status,
              bg: 'rgba(148, 163, 184, 0.16)',
              color: '#cbd5e1',
              border: 'rgba(148, 163, 184, 0.35)',
            };
            const isOpen = expandedId === ticket.id;

            return (
              <div
                key={ticket.id}
                style={{
                  backgroundColor: '#081120',
                  border: isOpen ? '1px solid #0076f5' : '1px solid #16243d',
                  borderRadius: '12px',
                  overflow: 'hidden',
                }}
              >
                <button
                  type="button"
                  onClick={() => setExpandedId(isOpen ? null : ticket.id)}
                  style={{
                    width: '100%',
                    padding: '15px 18px',
                    backgroundColor: 'transparent',
                    border: 'none',
                    textAlign: 'left',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                    cursor: 'pointer',
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span
                        style={{
                          fontFamily: 'monospace',
                          fontSize: '12px',
                          fontWeight: 800,
                          color: '#00a2ff',
                        }}
                      >
                        {ticket.ticket_number}
                      </span>
                      <span style={{ color: '#475569', fontSize: '12px' }}>•</span>
                      <span style={{ fontSize: '12px', color: '#8b9bb4' }}>{ticket.program}</span>
                    </div>
                    <div
                      style={{
                        fontSize: '14px',
                        fontWeight: 700,
                        color: '#ffffff',
                        marginTop: '5px',
                      }}
                    >
                      {ticket.subject}
                    </div>
                  </div>

                  <span
                    style={{
                      flexShrink: 0,
                      backgroundColor: meta.bg,
                      color: meta.color,
                      border: `1px solid ${meta.border}`,
                      borderRadius: '999px',
                      padding: '4px 10px',
                      fontSize: '11px',
                      fontWeight: 700,
                    }}
                  >
                    {meta.label}
                  </span>
                </button>

                {isOpen && (
                  <div
                    style={{
                      borderTop: '1px solid #16243d',
                      padding: '16px 18px',
                      backgroundColor: '#060d19',
                      display: 'grid',
                      gap: '10px',
                    }}
                  >
                    <div
                      style={{
                        backgroundColor: '#0c182c',
                        border: '1px solid #1a2a47',
                        borderRadius: '9px',
                        padding: '12px',
                      }}
                    >
                      <div style={{ fontSize: '11px', color: '#8b9bb4', marginBottom: '4px' }}>
                        Tu consulta inicial · {new Date(ticket.created_at).toLocaleString('es-MX')}
                      </div>
                      <div
                        style={{
                          fontSize: '13px',
                          color: '#dbe7f7',
                          whiteSpace: 'pre-wrap',
                          lineHeight: 1.5,
                        }}
                      >
                        {ticket.description}
                      </div>
                    </div>

                    {ticket.messages.map((msg) => {
                      const isMentor = msg.sender_role === 'mentor';
                      return (
                        <div
                          key={msg.id}
                          style={{
                            backgroundColor: isMentor ? 'rgba(0, 118, 245, 0.12)' : '#0c182c',
                            border: isMentor
                              ? '1px solid rgba(0, 162, 255, 0.35)'
                              : '1px solid #1a2a47',
                            borderRadius: '9px',
                            padding: '12px',
                            marginLeft: isMentor ? '16px' : '0',
                            marginRight: isMentor ? '0' : '16px',
                          }}
                        >
                          <div
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              fontSize: '11px',
                              marginBottom: '4px',
                            }}
                          >
                            <span
                              style={{
                                fontWeight: 700,
                                color: isMentor ? '#38bdf8' : '#cbd5e1',
                              }}
                            >
                              {msg.sender_name} {isMentor ? '(Equipo Pro Sales)' : '(Tú)'}
                            </span>
                            <span style={{ color: '#64748b' }}>
                              {new Date(msg.created_at).toLocaleString('es-MX')}
                            </span>
                          </div>
                          <div
                            style={{
                              fontSize: '13px',
                              color: '#f0f6fc',
                              whiteSpace: 'pre-wrap',
                              lineHeight: 1.5,
                            }}
                          >
                            {msg.body}
                          </div>
                        </div>
                      );
                    })}

                    {ticket.status !== 'CLOSED' && (
                      <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
                        <input
                          type="text"
                          value={replyByTicket[ticket.id] || ''}
                          onChange={(e) =>
                            setReplyByTicket((prev) => ({ ...prev, [ticket.id]: e.target.value }))
                          }
                          placeholder="Escribe un mensaje de seguimiento..."
                          style={{
                            flex: 1,
                            border: '1px solid #1a2a47',
                            borderRadius: '9px',
                            backgroundColor: '#081120',
                            padding: '10px 12px',
                            color: '#ffffff',
                            fontSize: '12px',
                            outline: 'none',
                          }}
                        />
                        <button
                          type="button"
                          disabled={
                            sendingId === ticket.id || !(replyByTicket[ticket.id] || '').trim()
                          }
                          onClick={() => handleReply(ticket.id)}
                          style={{
                            border: 'none',
                            background: 'linear-gradient(135deg, #0076f5 0%, #00a8ff 100%)',
                            color: '#ffffff',
                            padding: '10px 16px',
                            borderRadius: '9px',
                            fontWeight: 700,
                            fontSize: '12px',
                            cursor: 'pointer',
                            opacity:
                              sendingId === ticket.id || !(replyByTicket[ticket.id] || '').trim()
                                ? 0.5
                                : 1,
                          }}
                        >
                          {sendingId === ticket.id ? 'Enviando…' : 'Responder'}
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