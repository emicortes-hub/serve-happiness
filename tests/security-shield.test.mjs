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
  const { processOutboxBatch } = await import('../lib/queues/outbox.ts');
  const originalPaused = process.env.GHL_OUTBOX_PAUSED;
  const originalNodeEnv = process.env.NODE_ENV;
  const originalFrom = supabaseAdmin.from;
  let databaseCalls = 0;
  process.env.NODE_ENV = 'production';
  process.env.GHL_OUTBOX_PAUSED = 'false';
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
