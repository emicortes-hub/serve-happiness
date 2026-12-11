
import 'server-only';

import { supabaseAdmin } from '@/lib/supabase';
import { findOrUpsertGhlContact } from '@/lib/integrations/highlevel/contacts';
import { syncGhlSupportTicketObject } from '@/lib/integrations/highlevel/objects';
import { syncGhlSupportOpportunity } from '@/lib/integrations/highlevel/opportunities';
import { postInboundStudentMessageToGhl } from '@/lib/integrations/highlevel/conversations';

const PST_COMPANY_ID = 'biz_jbDM2ID0GqGW3z';

export async function processOutboxBatch(
  limit = 10,
  companyId = PST_COMPANY_ID
) {
  // Protección provisional multiempresa.
  // Las credenciales actuales de GHL pertenecen a PST.
  if (companyId !== PST_COMPANY_ID) {
    throw new Error(
      'La empresa no tiene una integración GHL configurada'
    );
  }

  const { data: events, error } = await supabaseAdmin
    .from('integration_outbox')
    .select('*')
    .eq('tenant_id', companyId)
    .in('status', ['PENDING', 'FAILED'])
    .lt('attempts', 5)
    .order('created_at', { ascending: true })
    .limit(limit);

  if (error) throw error;

  if (!events || events.length === 0) {
    return {
      processed: 0,
      succeeded: 0,
      failed: 0,
    };
  }

  let succeeded = 0;
  let failed = 0;

  for (const event of events) {
    const attemptCount = (event.attempts || 0) + 1;

    // Reclamar el evento evitando que dos procesos
    // procesen simultáneamente el mismo registro.
    const { data: claimedEvent, error: claimError } =
      await supabaseAdmin
        .from('integration_outbox')
        .update({
          status: 'PROCESSING',
          attempts: attemptCount,
        })
        .eq('id', event.id)
        .eq('tenant_id', companyId)
        .eq('attempts', event.attempts)
        .in('status', ['PENDING', 'FAILED'])
        .select('id')
        .maybeSingle();

    if (claimError) {
      console.error('Error reclamando evento:', claimError);
      continue;
    }

    if (!claimedEvent) continue;

    try {
      // Validar que el ticket pertenece a la empresa.
      const { data: ticket, error: ticketErr } =
        await supabaseAdmin
          .from('support_tickets')
          .select('*')
          .eq('id', event.aggregate_id)
          .eq('tenant_id', companyId)
          .single();

      if (ticketErr || !ticket) {
        throw new Error(
          `Ticket ${event.aggregate_id} no encontrado en la empresa`
        );
      }

      // A. Contacto en GHL
      const contactId =
        ticket.ghl_contact_id ||
        (await findOrUpsertGhlContact({
          name: ticket.student_name,
          email: ticket.student_email,
          phone: ticket.student_phone,
          whopUserId: ticket.student_whop_id,
          program: ticket.program,
        }));

      // B. Custom Object Support Tickets
      const recordId = await syncGhlSupportTicketObject({
        existingRecordId: ticket.ghl_record_id,
        contactId,
        ticketId: ticket.id,
        ticketNumber: ticket.ticket_number,
        program: ticket.program,
        status: ticket.status,
        priority: ticket.priority,
        whopUserId: ticket.student_whop_id,
        description: ticket.description,
      });

      // C. Oportunidad en pipeline GHL
      const opportunityId = await syncGhlSupportOpportunity({
        existingOpportunityId: ticket.ghl_opportunity_id,
        contactId,
        ticketNumber: ticket.ticket_number,
        subject: ticket.subject,
        program: ticket.program,
        status: ticket.status,
      });

      // D. Sincronización de conversaciones
      let conversationId = ticket.ghl_conversation_id || null;

      const isTicketCreated =
        event.event_type === 'ticket.created';

      const isStudentMessage =
        event.event_type === 'ticket.message.added' ||
        event.event_type === 'student.replied';

      if (isTicketCreated || isStudentMessage) {
        const messageText =
          event.payload?.message_body ||
          event.payload?.message ||
          (isTicketCreated ? ticket.description : null);

        if (!messageText) {
          throw new Error('El evento no contiene un mensaje válido');
        }

        conversationId = await postInboundStudentMessageToGhl({
          existingConversationId: ticket.ghl_conversation_id,
          contactId,
          ticketNumber: ticket.ticket_number,
          program: ticket.program,
          subject: ticket.subject,
          messageBody: messageText,
          isInitialTicket: isTicketCreated,
        });
      }

      // E. Persistir identificadores de GHL
      const { error: updateTicketErr } =
        await supabaseAdmin
          .from('support_tickets')
          .update({
            ghl_contact_id: contactId,
            ghl_record_id: recordId,
            ghl_opportunity_id: opportunityId,
            ...(conversationId
              ? { ghl_conversation_id: conversationId }
              : {}),
            sync_status: 'SYNCED',
          })
          .eq('id', ticket.id)
          .eq('tenant_id', companyId);

      if (updateTicketErr) {
        throw new Error(
          `Error actualizando ticket: ${updateTicketErr.message}`
        );
      }

      // F. Confirmar procesamiento
      const { error: processedError } =
        await supabaseAdmin
          .from('integration_outbox')
          .update({
            status: 'PROCESSED',
            processed_at: new Date().toISOString(),
            last_error: null,
          })
          .eq('id', event.id)
          .eq('tenant_id', companyId);

      if (processedError) {
        throw processedError;
      }

      succeeded++;
    } catch (err: any) {
      failed++;

      console.error(
        'Fallo procesando outbox event:',
        event.id,
        err
      );

      const { error: failureError } =
        await supabaseAdmin
          .from('integration_outbox')
          .update({
            status:
              attemptCount >= 5
                ? 'DEAD_LETTER'
                : 'FAILED',
            last_error:
              err?.message ||
              'Error desconocido sincronizando con GHL',
          })
          .eq('id', event.id)
          .eq('tenant_id', companyId);

      if (failureError) {
        console.error(
          'Error registrando fallo del evento:',
          failureError
        );
      }

      const { error: ticketSyncError } =
        await supabaseAdmin
          .from('support_tickets')
          .update({
            sync_status: 'ERROR',
          })
          .eq('id', event.aggregate_id)
          .eq('tenant_id', companyId);

      if (ticketSyncError) {
        console.error(
          'Error actualizando estado de sincronización:',
          ticketSyncError
        );
      }
    }
  }

  return {
    processed: succeeded + failed,
    succeeded,
    failed,
  };
}
