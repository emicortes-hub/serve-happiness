import { unwrapWebhook, WebhookVerificationError } from '@whop/sdk/helpers';
import { supabaseAdmin } from '../../../lib/supabase';
import { whopWebhookSchema } from '../../../lib/whop-webhook';

const MAX_BODY_BYTES = 256 * 1024;
const INSTALLATION_EVENTS = new Set([
  'app_installation.created',
  'app_installed',
  'app.installed',
  'membership.activated',
]);

export async function POST(req: Request) {
  const signingSecret = process.env.WHOP_WEBHOOK_SECRET;
  if (!signingSecret) {
    return Response.json(
      { error: 'Webhook authentication is not configured.' },
      { status: 503, headers: { 'Cache-Control': 'no-store' } }
    );
  }

  const contentType = req.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase();
  if (contentType !== 'application/json') {
    return Response.json({ error: 'Expected a JSON payload.' }, { status: 415 });
  }

  const declaredLength = Number(req.headers.get('content-length'));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_BODY_BYTES) {
    return Response.json({ error: 'Webhook payload is too large.' }, { status: 413 });
  }

  const rawBody = await req.text();
  if (Buffer.byteLength(rawBody, 'utf8') > MAX_BODY_BYTES) {
    return Response.json({ error: 'Webhook payload is too large.' }, { status: 413 });
  }

  let verifiedPayload: unknown;
  try {
    verifiedPayload = unwrapWebhook(rawBody, {
      headers: Object.fromEntries(req.headers.entries()),
      key: signingSecret,
    });
  } catch (error) {
    if (error instanceof WebhookVerificationError) {
      return Response.json({ error: 'Invalid webhook signature.' }, { status: 401 });
    }

    return Response.json({ error: 'Invalid webhook payload.' }, { status: 400 });
  }

  const parsed = whopWebhookSchema.safeParse(verifiedPayload);
  if (!parsed.success) {
    return Response.json({ error: 'Invalid webhook payload.' }, { status: 400 });
  }

  const event = parsed.data;
  const webhookId = req.headers.get('webhook-id');
  if (!webhookId) {
    return Response.json({ error: 'Missing webhook ID.' }, { status: 400 });
  }

  const data = event.data;
  const companyId =
    event.account_id ??
    event.company_id ??
    (typeof data.account_id === 'string' ? data.account_id : null) ??
    (typeof data.company_id === 'string' ? data.company_id : null) ??
    (typeof data.account === 'object' &&
    data.account !== null &&
    'id' in data.account &&
    typeof data.account.id === 'string'
      ? data.account.id
      : null) ??
    (typeof data.company === 'object' &&
    data.company !== null &&
    'id' in data.company &&
    typeof data.company.id === 'string'
      ? data.company.id
      : null);

  const { error: logError } = await supabaseAdmin.from('whop_webhook_events').upsert(
    {
      whop_event_id: webhookId,
      event_type: event.type,
      company_id: companyId,
      payload: event,
    },
    { onConflict: 'whop_event_id', ignoreDuplicates: true }
  );

  if (logError) {
    console.error('Error guardando evento verificado de Whop.');
    return Response.json({ error: 'Unable to persist webhook.' }, { status: 500 });
  }

  if (companyId && INSTALLATION_EVENTS.has(event.type)) {
    const { error: settingsError } = await supabaseAdmin
      .from('company_settings')
      .upsert({ company_id: companyId }, { onConflict: 'company_id' });

    if (settingsError) {
      console.error('Error guardando configuración de empresa desde Whop.');
      return Response.json({ error: 'Unable to persist webhook.' }, { status: 500 });
    }
  }

  return Response.json({ received: true }, { status: 200 });
}
