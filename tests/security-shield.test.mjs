import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import test from 'node:test';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';

process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://127.0.0.1:54321';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'synthetic-service-role-key';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'synthetic-anon-key';
process.env.NEXT_PUBLIC_WHOP_APP_ID = 'app_synthetic';
process.env.WHOP_API_KEY = 'synthetic-whop-key';
process.env.WHOP_SUPPORT_EXPERIENCE_ID = 'exp_synthetic';
process.env.WHOP_WEBHOOK_SECRET = 'ws_synthetic_signing_secret';
process.env.GEMINI_API_KEY = 'synthetic-gemini-key';

const { privateKey, publicKey } = await generateKeyPair('ES256');
const publicJwk = {
  ...(await exportJWK(publicKey)),
  kid: 'synthetic-whop-key',
  alg: 'ES256',
  use: 'sig',
};

async function signedUserToken({
  subject = 'user_synthetic',
  issuer = 'urn:whopcom:exp-proxy',
  audience = process.env.NEXT_PUBLIC_WHOP_APP_ID,
  expiresAt = Math.floor(Date.now() / 1000) + 300,
  isDev = false,
} = {}) {
  return new SignJWT({ isDev })
    .setProtectedHeader({ alg: 'ES256', kid: publicJwk.kid })
    .setIssuer(issuer)
    .setAudience(audience)
    .setSubject(subject)
    .setIssuedAt()
    .setExpirationTime(expiresAt)
    .sign(privateKey);
}

async function withWhopMocks(access, callback) {
  const originalFetch = globalThis.fetch;
  const requestedUrls = [];
  globalThis.fetch = async (input) => {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;
    requestedUrls.push(url);
    if (url.includes('/.well-known/jwks.json')) {
      return new Response(JSON.stringify({ keys: [publicJwk] }), {
        headers: {
          'Content-Type': 'application/json',
          'Cache-Control': 'public, max-age=300',
        },
      });
    }
    if (url.includes('/users/user_synthetic/access/exp_synthetic')) {
      return new Response(JSON.stringify(access), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    throw new Error(`Unexpected outbound request: ${url}`);
  };
  try {
    await callback(requestedUrls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

function createQueryMock(table, result, filters) {
  const query = {
    select() {
      return query;
    },
    eq(column, value) {
      filters.push({ table, column, value });
      return query;
    },
    order() {
      return query;
    },
    limit() {
      return query;
    },
    in() {
      return query;
    },
    maybeSingle: async () => result,
    single: async () => result,
  };
  return query;
}

function createSchemaCheckedSupportDb(seed) {
  const columns = {
    support_tickets: new Set([
      'id',
      'tenant_id',
      'student_whop_id',
      'ticket_number',
      'student_name',
      'student_email',
      'student_phone',
      'program',
      'category',
      'status',
      'subject',
      'description',
      'priority',
      'resolution',
      'sync_status',
      'created_at',
      'updated_at',
      'resolved_at',
      'assigned_to',
      'ghl_contact_id',
      'ghl_record_id',
      'ghl_opportunity_id',
      'ghl_conversation_id',
    ]),
    support_messages: new Set([
      'id',
      'ticket_id',
      'author_type',
      'author_id',
      'channel',
      'body',
      'visibility',
      'external_message_id',
      'conversation_id',
      'attachments',
      'created_at',
    ]),
    integration_outbox: new Set([
      'id',
      'event_type',
      'aggregate_id',
      'payload',
      'idempotency_key',
      'status',
      'attempts',
      'next_attempt_at',
      'locked_at',
      'processed_at',
      'last_error',
      'created_at',
      'tenant_id',
      'aggregate_type',
    ]),
    support_ticket_events: new Set([
      'id',
      'ticket_id',
      'actor_type',
      'actor_id',
      'event_type',
      'payload',
      'created_at',
    ]),
  };
  const records = structuredClone(seed);
  const operations = [];

  function from(table) {
    assert.ok(columns[table], `unknown table: ${table}`);
    const queryState = { table, action: 'select', filters: [], selection: '*', order: null };
    const query = {
      select(selection = '*') {
        queryState.selection = selection;
        if (selection !== '*') {
          for (const column of selection.split(',').map((value) => value.trim())) {
            assert.ok(columns[table].has(column), `unknown ${table} column: ${column}`);
          }
        }
        return query;
      },
      eq(column, value) {
        assert.ok(columns[table].has(column), `unknown ${table} filter: ${column}`);
        queryState.filters.push((row) => row[column] === value);
        return query;
      },
      in(column, values) {
        assert.ok(columns[table].has(column), `unknown ${table} filter: ${column}`);
        queryState.filters.push((row) => values.includes(row[column]));
        return query;
      },
      order(column, options) {
        assert.ok(columns[table].has(column), `unknown ${table} order: ${column}`);
        queryState.order = { column, ascending: options?.ascending !== false };
        return query;
      },
      limit(value) {
        queryState.limit = value;
        return query;
      },
      insert(value) {
        queryState.action = 'insert';
        queryState.payload = Array.isArray(value) ? value : [value];
        for (const row of queryState.payload) {
          for (const column of Object.keys(row)) {
            assert.ok(columns[table].has(column), `unknown ${table} insert column: ${column}`);
          }
          if (table === 'support_messages') {
            assert.ok(['student', 'agent', 'AI', 'system'].includes(row.author_type));
            assert.ok(['public', 'internal'].includes(row.visibility));
          }
        }
        operations.push({ table, action: 'insert', rows: queryState.payload });
        return query;
      },
      update(value) {
        queryState.action = 'update';
        queryState.payload = value;
        for (const column of Object.keys(value)) {
          assert.ok(columns[table].has(column), `unknown ${table} update column: ${column}`);
        }
        operations.push({ table, action: 'update', filters: queryState.filters });
        return query;
      },
      maybeSingle: async () => execute(true),
      single: async () => execute(true),
      then(resolve, reject) {
        return execute(false).then(resolve, reject);
      },
    };

    function execute(single) {
      let rows = records[table];
      if (queryState.action === 'insert') {
        rows = queryState.payload.map((row, index) => ({
          id: `synthetic-message-${operations.length}-${index}`,
          created_at: '2026-12-13T00:00:00.000Z',
          ...row,
        }));
        records[table].push(...rows);
      } else {
        if (queryState.action === 'select') {
          operations.push({
            table,
            action: 'select',
            filters: queryState.filters,
          });
        }
        rows = rows.filter((row) => queryState.filters.every((filter) => filter(row)));
        if (queryState.action === 'update') {
          for (const row of rows) Object.assign(row, queryState.payload);
        }
        if (queryState.order) {
          const direction = queryState.order.ascending ? 1 : -1;
          rows = [...rows].sort(
            (left, right) =>
              direction *
              String(left[queryState.order.column]).localeCompare(
                String(right[queryState.order.column])
              )
          );
        }
        if (queryState.limit !== undefined) rows = rows.slice(0, queryState.limit);
      }

      if (queryState.selection !== '*') {
        const selected = new Set(
          queryState.selection.split(',').map((value) => value.trim())
        );
        rows = rows.map((row) =>
          Object.fromEntries(Object.entries(row).filter(([column]) => selected.has(column)))
        );
      }
      const data = single ? rows[0] || null : rows;
      return Promise.resolve({ data, error: null });
    }

    return query;
  }

  return { from, records, operations };
}

function signedWebhookRequest(payload, webhookId = 'msg_synthetic_event') {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', process.env.WHOP_WEBHOOK_SECRET)
    .update(`${webhookId}.${timestamp}.${rawBody}`)
    .digest('base64');

  return new Request('http://localhost/api/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'webhook-id': webhookId,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${signature}`,
    },
    body: rawBody,
  });
}

test('settings endpoints stay unavailable without authorization', async () => {
  const { GET, POST } = await import('../app/api/settings/route.ts');

  for (const response of [await GET(), await POST()]) {
    assert.equal(response.status, 503);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.doesNotMatch(await response.text(), /telegram_chat_id|zoom_url|brand_color/);
  }
});

test('chat returns the human-support message without contacting Gemini', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = async () => {
    fetchCalls += 1;
    throw new Error('Unexpected network request in test');
  };

  try {
    const { POST } = await import('../app/api/chat/route.ts');
    const response = await POST(
      new Request('http://localhost/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: 'synthetic prompt', history: [] }),
      })
    );
    const body = await response.json();

    assert.equal(response.status, 503);
    assert.match(body.reply, /formulario de soporte humano/);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('invalid Whop signatures are rejected before any database operation', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  supabaseAdmin.from = () => {
    databaseCalls += 1;
    throw new Error('Unexpected database operation in test');
  };

  try {
    const { POST } = await import('../app/api/webhook/route.ts');
    const response = await POST(
      new Request('http://localhost/api/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'webhook-id': 'msg_synthetic_event',
          'webhook-timestamp': String(Math.floor(Date.now() / 1000)),
          'webhook-signature': 'v1,invalid-signature',
        },
        body: JSON.stringify({
          id: 'msg_synthetic_event',
          type: 'app_installation.created',
          account_id: 'biz_synthetic',
          data: {},
        }),
      })
    );

    assert.equal(response.status, 401);
    assert.equal(databaseCalls, 0);
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('verified Whop payloads with invalid schemas do not access the database', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  supabaseAdmin.from = () => {
    databaseCalls += 1;
    throw new Error('Unexpected database operation in test');
  };

  try {
    const { POST } = await import('../app/api/webhook/route.ts');
    const response = await POST(
      signedWebhookRequest({ id: 'msg_synthetic_event', type: 'app_installation.created' })
    );

    assert.equal(response.status, 400);
    assert.equal(databaseCalls, 0);
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('Whop persistence failures return an error and do not overwrite event history', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  const upserts = [];
  supabaseAdmin.from = (table) => ({
    upsert: async (record, options) => {
      upserts.push({ table, record, options });
      return { error: table === 'company_settings' ? { message: 'synthetic failure' } : null };
    },
  });

  try {
    const { POST } = await import('../app/api/webhook/route.ts');
    const response = await POST(
      signedWebhookRequest(
        {
          id: 'msg_synthetic_event',
          type: 'app_installation.created',
          account_id: 'biz_synthetic',
          data: {},
        },
        'msg_synthetic_install'
      )
    );

    assert.equal(response.status, 500);
    assert.equal(upserts.length, 2);
    assert.equal(upserts[0].options.ignoreDuplicates, true);
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('GHL outbox stays paused without accessing the database', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const { isOutboxPaused, processOutboxBatch } = await import('../lib/queues/outbox.ts');
  const originalPaused = process.env.GHL_OUTBOX_PAUSED;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  process.env.NODE_ENV = 'production';
  process.env.GHL_OUTBOX_PAUSED = 'false';
  assert.equal(isOutboxPaused(), true);
  supabaseAdmin.from = () => {
    databaseCalls += 1;
    throw new Error('Unexpected database operation in test');
  };

  try {
    assert.deepEqual(await processOutboxBatch(1), {
      processed: 0,
      succeeded: 0,
      failed: 0,
    });
    assert.equal(databaseCalls, 0);
  } finally {
    process.env.GHL_OUTBOX_PAUSED = originalPaused;
    process.env.NODE_ENV = originalNodeEnv;
    supabaseAdmin.from = originalFrom;
  }
});

test('outbox maintenance state follows its fail-closed setting outside production', async () => {
  const { isOutboxPaused } = await import('../lib/queues/outbox.ts');
  const originalPaused = process.env.GHL_OUTBOX_PAUSED;
  const originalNodeEnv = process.env.NODE_ENV;

  try {
    process.env.NODE_ENV = 'test';
    delete process.env.GHL_OUTBOX_PAUSED;
    assert.equal(isOutboxPaused(), true);
    process.env.GHL_OUTBOX_PAUSED = 'true';
    assert.equal(isOutboxPaused(), true);
  } finally {
    process.env.GHL_OUTBOX_PAUSED = originalPaused;
    process.env.NODE_ENV = originalNodeEnv;
  }
});

test('support message queries never address tenant_id and preserve ticket/visibility scoping', async () => {
  const fs = await import('node:fs/promises');
  const [adminRoute, studentRoute, studentMessageRoute, ticketService, outbox] = await Promise.all([
    fs.readFile(new URL('../app/api/admin/tickets/route.ts', import.meta.url), 'utf8'),
    fs.readFile(new URL('../app/api/support/my-tickets/route.ts', import.meta.url), 'utf8'),
    fs.readFile(
      new URL('../app/api/support/tickets/[ticketId]/messages/route.ts', import.meta.url),
      'utf8'
    ),
    fs.readFile(new URL('../lib/support/ticket-service.ts', import.meta.url), 'utf8'),
    fs.readFile(new URL('../lib/queues/outbox.ts', import.meta.url), 'utf8'),
  ]);
  const supportMessageColumns = new Set([
    'id',
    'ticket_id',
    'author_type',
    'author_id',
    'channel',
    'body',
    'visibility',
    'external_message_id',
    'conversation_id',
    'attachments',
    'created_at',
  ]);
  const assertValidMessageColumns = (source, allowedColumns = supportMessageColumns) => {
    const selectColumns = source.match(/\.select\(\s*'([^']+)'/);
    if (selectColumns) {
      for (const column of selectColumns[1].split(',').map((value) => value.trim())) {
        assert.ok(allowedColumns.has(column), `unknown database column: ${column}`);
      }
    }
    const insertColumns = source.match(/\.insert\(\s*\{([\s\S]*?)\}\s*\)/);
    if (insertColumns) {
      const baseIndent = insertColumns[1].match(/^\n( *)[a-z_]+\s*:/)?.[1]?.length ?? 0;
      const topLevelKey = new RegExp(`^ {${baseIndent}}([a-z_]+)\\s*:`, 'gm');
      for (const [, column] of insertColumns[1].matchAll(topLevelKey)) {
        assert.ok(allowedColumns.has(column), `unknown database column: ${column}`);
      }
    }
  };
  const adminMessagesRead = adminRoute.slice(
    adminRoute.indexOf(".from('support_messages')"),
    adminRoute.indexOf('if (messagesError)')
  );
  const adminMessageInsert = adminRoute.slice(
    adminRoute.indexOf(".from('support_messages')", adminRoute.indexOf('export async function POST')),
    adminRoute.indexOf('.single()', adminRoute.indexOf('export async function POST'))
  );
  const studentMessagesRead = studentRoute.slice(
    studentRoute.indexOf(".from('support_messages')"),
    studentRoute.indexOf('if (messagesError)')
  );
  const studentMessageInsert = studentMessageRoute.slice(
    studentMessageRoute.indexOf(".from('support_messages')"),
    studentMessageRoute.indexOf('.single()')
  );
  for (const query of [
    adminMessagesRead,
    adminMessageInsert,
    studentMessagesRead,
    studentMessageInsert,
  ]) {
    assert.ok(query.length > 0);
    assertValidMessageColumns(query);
    assert.doesNotMatch(query, /\btenant_id\b/);
  }
  const eventInsert = ticketService.slice(
    ticketService.indexOf(".from('support_ticket_events')"),
    ticketService.indexOf('if (eventError)')
  );
  assert.ok(eventInsert.length > 0);
  assertValidMessageColumns(
    eventInsert,
    new Set(['id', 'ticket_id', 'actor_type', 'actor_id', 'event_type', 'payload', 'created_at'])
  );
  assert.doesNotMatch(eventInsert, /\btenant_id\b/);
  assert.match(outbox, /sync_status: 'FAILED'/);
  assert.match(adminRoute, /ticket\.sync_status === 'FAILED'/);
  assert.doesNotMatch(outbox, /sync_status: 'ERROR'/);
  assert.match(adminRoute, /\.in\('ticket_id', ticketIds\)/);
  assert.match(adminRoute, /requireCompanyAccess\(companyId\)/);
  assert.match(adminRoute, /\.eq\('tenant_id', companyId\)/);
  assert.doesNotMatch(
    adminRoute.slice(adminRoute.indexOf(".from('support_messages')"), adminRoute.indexOf("if (messagesError)")),
    /\btenant_id\b/
  );
  assert.match(adminRoute, /\.insert\(\s*\{[\s\S]*?ticket_id: ticket\.id,[\s\S]*?author_type: 'agent'/);
  assert.match(studentRoute, /\.eq\('student_whop_id', student\.userId\)/);
  assert.match(studentRoute, /\.eq\('tenant_id', student\.companyId\)/);
  assert.match(studentRoute, /\.eq\('visibility', 'public'\)/);
  assert.doesNotMatch(
    studentRoute.slice(studentRoute.indexOf(".from('support_messages')"), studentRoute.indexOf('if (messagesError)')),
    /\btenant_id\b/
  );
  assert.match(studentMessageRoute, /\.eq\('student_whop_id', student\.userId\)/);
  assert.match(studentMessageRoute, /\.eq\('tenant_id', student\.companyId\)/);
  assert.doesNotMatch(
    studentMessageRoute.slice(
      studentMessageRoute.indexOf(".from('support_messages')"),
      studentMessageRoute.indexOf('if (messageError')
    ),
    /\btenant_id\b/
  );
});

test('admin dashboard and student panel distinguish load failure from no tickets', async () => {
  const fs = await import('node:fs/promises');
  const [dashboard, studentPanel] = await Promise.all([
    fs.readFile(new URL('../app/dashboard/[companyId]/page.tsx', import.meta.url), 'utf8'),
    fs.readFile(new URL('../components/MyTicketsPanel.tsx', import.meta.url), 'utf8'),
  ]);

  assert.match(dashboard, /setLoadError\(data\.error/);
  assert.match(dashboard, /dashboardLoaded \? stats\.total : '—'/);
  assert.match(dashboard, /No se muestran datos porque falló la carga/);
  assert.match(dashboard, /No hay tickets registrados para esta empresa/);
  assert.match(dashboard, /Reintentar carga|Reintentar/);
  assert.doesNotMatch(dashboard, /Sincronizado en tiempo real con GoHighLevel/);
  assert.match(dashboard, /La cola permanece pausada/);
  assert.match(dashboard, /outboxPaused !== false/);
  assert.match(studentPanel, /: loadError \?/);
  assert.match(studentPanel, /No hay solicitudes vinculadas a esta sesión de Whop/);
  assert.match(studentPanel, /Reintentar/);
});

test('student reads only owned public messages across synthetic tenant and student boundaries', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  const ownTicket = '00000000-0000-4000-8000-000000000001';
  const otherStudentTicket = '00000000-0000-4000-8000-000000000002';
  const otherTenantTicket = '00000000-0000-4000-8000-000000000003';
  const database = createSchemaCheckedSupportDb({
    support_tickets: [
      {
        id: ownTicket,
        tenant_id: 'biz_jbDM2ID0GqGW3z',
        student_whop_id: 'user_synthetic',
        ticket_number: 'SYN-1',
        student_name: 'Synthetic Student',
        program: 'Synthetic Program',
        category: 'Support',
        status: 'IN_PROGRESS',
        subject: 'Own request',
        description: 'Synthetic description',
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:00:00.000Z',
      },
      {
        id: otherStudentTicket,
        tenant_id: 'biz_jbDM2ID0GqGW3z',
        student_whop_id: 'user_other',
        ticket_number: 'SYN-2',
        student_name: 'Other Student',
        program: 'Synthetic Program',
        category: 'Support',
        status: 'IN_PROGRESS',
        subject: 'Other student request',
        description: 'Synthetic description',
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:00:00.000Z',
      },
      {
        id: otherTenantTicket,
        tenant_id: 'biz_other',
        student_whop_id: 'user_synthetic',
        ticket_number: 'SYN-3',
        student_name: 'Synthetic Student',
        program: 'Synthetic Program',
        category: 'Support',
        status: 'IN_PROGRESS',
        subject: 'Other tenant request',
        description: 'Synthetic description',
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:00:00.000Z',
      },
    ],
    support_messages: [
      {
        id: 'public-own',
        ticket_id: ownTicket,
        author_type: 'agent',
        author_id: 'Synthetic Agent',
        channel: 'SERVE',
        visibility: 'public',
        body: 'Visible reply',
        created_at: '2026-12-11T00:00:00.000Z',
      },
      {
        id: 'internal-own',
        ticket_id: ownTicket,
        author_type: 'agent',
        author_id: 'Synthetic Agent',
        channel: 'SERVE',
        visibility: 'internal',
        body: 'Internal note must not leak',
        created_at: '2026-12-11T00:01:00.000Z',
      },
      {
        id: 'public-other-student',
        ticket_id: otherStudentTicket,
        author_type: 'agent',
        author_id: 'Synthetic Agent',
        channel: 'SERVE',
        visibility: 'public',
        body: 'Other student reply',
        created_at: '2026-12-11T00:02:00.000Z',
      },
      {
        id: 'public-other-tenant',
        ticket_id: otherTenantTicket,
        author_type: 'agent',
        author_id: 'Synthetic Agent',
        channel: 'SERVE',
        visibility: 'public',
        body: 'Other tenant reply',
        created_at: '2026-12-11T00:03:00.000Z',
      },
    ],
    integration_outbox: [],
  });
  supabaseAdmin.from = database.from;

  try {
    await withWhopMocks(
      { has_access: true, access_level: 'customer' },
      async () => {
        const { GET } = await import('../app/api/support/my-tickets/route.ts');
        const token = await signedUserToken();
        const response = await GET(
          new Request('http://localhost/api/support/my-tickets', {
            headers: { 'x-whop-user-token': token },
          })
        );
        const body = await response.json();

        assert.equal(response.status, 200);
        assert.deepEqual(body.tickets.map((ticket) => ticket.id), [ownTicket]);
        assert.deepEqual(body.tickets[0].messages.map((message) => message.id), [
          'public-own',
        ]);
        assert.doesNotMatch(JSON.stringify(body), /Internal note must not leak|Other tenant|Other student/);
        const messageRead = database.operations.find(
          (operation) => operation.table === 'support_messages' && operation.action === 'select'
        );
        assert.ok(messageRead);
      }
    );
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('student message insertion uses owned ticket_id and valid public message columns', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  const ownTicket = '00000000-0000-4000-8000-000000000011';
  const otherStudentTicket = '00000000-0000-4000-8000-000000000012';
  const otherTenantTicket = '00000000-0000-4000-8000-000000000013';
  const database = createSchemaCheckedSupportDb({
    support_tickets: [
      {
        id: ownTicket,
        tenant_id: 'biz_jbDM2ID0GqGW3z',
        student_whop_id: 'user_synthetic',
        ticket_number: 'SYN-11',
        student_name: 'Synthetic Student',
        status: 'IN_PROGRESS',
      },
      {
        id: otherStudentTicket,
        tenant_id: 'biz_jbDM2ID0GqGW3z',
        student_whop_id: 'user_other',
        ticket_number: 'SYN-12',
        student_name: 'Other Student',
        status: 'IN_PROGRESS',
      },
      {
        id: otherTenantTicket,
        tenant_id: 'biz_other',
        student_whop_id: 'user_synthetic',
        ticket_number: 'SYN-13',
        student_name: 'Synthetic Student',
        status: 'IN_PROGRESS',
      },
    ],
    support_messages: [],
    integration_outbox: [],
  });
  supabaseAdmin.from = database.from;

  try {
    await withWhopMocks(
      { has_access: true, access_level: 'customer' },
      async () => {
        const { POST } = await import(
          '../app/api/support/tickets/[ticketId]/messages/route.ts'
        );
        const token = await signedUserToken();
        const post = (ticketId) =>
          POST(
            new Request(`http://localhost/api/support/tickets/${ticketId}/messages`, {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-whop-user-token': token,
              },
              body: JSON.stringify({ message: 'Synthetic student reply' }),
            }),
            { params: Promise.resolve({ ticketId }) }
          );

        const validResponse = await post(ownTicket);
        assert.equal(validResponse.status, 200);
        assert.equal(database.records.support_messages.length, 1);
        assert.equal(database.records.support_messages[0].ticket_id, ownTicket);
        assert.equal(database.records.support_messages[0].visibility, 'public');
        assert.equal('tenant_id' in database.records.support_messages[0], false);
        assert.equal(database.records.integration_outbox.length, 1);
        assert.equal(database.records.integration_outbox[0].tenant_id, 'biz_jbDM2ID0GqGW3z');

        for (const ticketId of [otherStudentTicket, otherTenantTicket]) {
          const response = await post(ticketId);
          assert.equal(response.status, 404);
        }
        assert.equal(database.records.support_messages.length, 1);
      }
    );
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('Telegram alert fields are escaped before HTML formatting', async () => {
  const { escapeTelegramHtml } = await import('../lib/support/ticket-service.ts');
  const escaped = escapeTelegramHtml('<a href="https://attacker.example">alert</a> &');
  assert.equal(
    escaped,
    '&lt;a href=&quot;https://attacker.example&quot;&gt;alert&lt;/a&gt; &amp;'
  );
  assert.doesNotMatch(escaped, /<a\b/i);
});

test('Whop JWT validation rejects tampering, expiry, issuer, audience and production dev tokens', async () => {
  const { getVerifiedWhopSession } = await import('../lib/whop.ts');
  const originalNodeEnv = process.env.NODE_ENV;

  try {
    await withWhopMocks(
      { has_access: true, access_level: 'customer' },
      async () => {
        process.env.NODE_ENV = 'production';
        const validToken = await signedUserToken();
        const validHeaders = new Headers({ 'x-whop-user-token': validToken });
        assert.deepEqual(await getVerifiedWhopSession(validHeaders), {
          userId: 'user_synthetic',
          isVerified: true,
        });

        const [header, payload, signature] = validToken.split('.');
        const manipulatedToken = `${header}.${payload}.${signature.slice(0, -2)}aa`;
        const tokensToReject = [
          'not.a.jwt',
          manipulatedToken,
          await signedUserToken({ expiresAt: Math.floor(Date.now() / 1000) - 60 }),
          await signedUserToken({ issuer: 'urn:wrong-issuer' }),
          await signedUserToken({ audience: 'app_wrong' }),
          await signedUserToken({ isDev: true }),
        ];

        for (const token of tokensToReject) {
          assert.equal(
            await getVerifiedWhopSession(
              new Headers({ 'x-whop-user-token': token })
            ),
            null
          );
        }
      }
    );
  } finally {
    process.env.NODE_ENV = originalNodeEnv;
  }
});

test('anonymous support access and students without Whop access are rejected before database use', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  supabaseAdmin.from = () => {
    databaseCalls += 1;
    throw new Error('Unexpected database operation in test');
  };

  try {
    const { GET } = await import('../app/api/support/my-tickets/route.ts');
    const anonymousResponse = await GET(
      new Request('http://localhost/api/support/my-tickets')
    );
    assert.equal(anonymousResponse.status, 401);

    await withWhopMocks(
      { has_access: false, access_level: 'no_access' },
      async () => {
        const token = await signedUserToken();
        const response = await GET(
          new Request('http://localhost/api/support/my-tickets', {
            headers: { 'x-whop-user-token': token },
          })
        );
        assert.equal(response.status, 403);
      }
    );
    assert.equal(databaseCalls, 0);
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('student ticket message operations scope ownership to the verified student and tenant', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  const filters = [];
  const tables = [];
  supabaseAdmin.from = (table) => {
    tables.push(table);
    return createQueryMock(table, { data: null, error: null }, filters);
  };

  try {
    await withWhopMocks(
      { has_access: true, access_level: 'customer' },
      async () => {
        const { POST } = await import(
          '../app/api/support/tickets/[ticketId]/messages/route.ts'
        );
        const token = await signedUserToken();
        const response = await POST(
          new Request(
            'http://localhost/api/support/tickets/00000000-0000-4000-8000-000000000001/messages',
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-whop-user-token': token,
              },
              body: JSON.stringify({ message: 'synthetic reply' }),
            }
          ),
          {
            params: Promise.resolve({
              ticketId: '00000000-0000-4000-8000-000000000001',
            }),
          }
        );

        assert.equal(response.status, 404);
        assert.deepEqual(tables, ['support_tickets']);
        assert.ok(
          filters.some(
            (filter) =>
              filter.column === 'tenant_id' &&
              filter.value === 'biz_jbDM2ID0GqGW3z'
          )
        );
        assert.ok(
          filters.some(
            (filter) =>
              filter.column === 'student_whop_id' &&
              filter.value === 'user_synthetic'
          )
        );
      }
    );
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('admin access requires a Supabase-authenticated active staff member and tenant grant', async () => {
  const { requireCompanyAccess, requireStaff, AuthError } = await import(
    '../lib/auth.ts'
  );
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;

  await assert.rejects(
    requireStaff(async () => ({
      auth: {
        getUser: async () => ({
          data: { user: null },
          error: { message: 'not authenticated' },
        }),
      },
    })),
    (error) => error instanceof AuthError && error.status === 401
  );
  assert.equal(databaseCalls, 0);

  const filters = [];
  supabaseAdmin.from = (table) => {
    databaseCalls += 1;
    const rows = {
      serve_staff: {
        data: {
          user_id: 'auth_user_synthetic',
          full_name: 'Synthetic Staff',
          global_role: 'staff',
          is_active: true,
        },
        error: null,
      },
      tenants: {
        data: { company_id: 'biz_other', client_name: 'Synthetic Tenant' },
        error: null,
      },
      serve_staff_access: { data: null, error: null },
    };
    return createQueryMock(table, rows[table], filters);
  };

  try {
    await assert.rejects(
      requireCompanyAccess('biz_other', ['admin'], async () => ({
        auth: {
          getUser: async () => ({
            data: {
              user: { id: 'auth_user_synthetic', email: 'staff@example.test' },
            },
            error: null,
          }),
        },
      })),
      (error) => error instanceof AuthError && error.status === 403
    );
    assert.ok(
      filters.some(
        (filter) =>
          filter.table === 'serve_staff_access' &&
          filter.column === 'company_id' &&
          filter.value === 'biz_other'
      )
    );
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});

test('GoHighLevel webhook remains unavailable without authenticated signature support', async () => {
  const { supabaseAdmin } = await import('../lib/supabase.ts');
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  supabaseAdmin.from = () => {
    databaseCalls += 1;
    throw new Error('Unexpected database operation in test');
  };

  try {
    const { POST } = await import(
      '../app/api/integrations/highlevel/webhook/route.ts'
    );
    const response = await POST(
      new Request('http://localhost/api/integrations/highlevel/webhook', {
        method: 'POST',
        body: JSON.stringify({ event: 'synthetic' }),
      })
    );
    assert.equal(response.status, 503);
    assert.equal(databaseCalls, 0);
  } finally {
    supabaseAdmin.from = originalFrom;
  }
});
