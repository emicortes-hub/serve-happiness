import { NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { processOutboxBatch } from '@/lib/queues/outbox';

function isAuthorized(req: Request): boolean {
  const secret = process.env.INTERNAL_JOB_SECRET;

  if (!secret) return false;

  const authHeader = req.headers.get('authorization') || '';
  const jobHeader = req.headers.get('x-internal-job-secret') || '';

  const matches = (value: string, expected: string) => {
    const a = Buffer.from(value);
    const b = Buffer.from(expected);

    return a.length === b.length && timingSafeEqual(a, b);
  };

  return (
    matches(authHeader, `Bearer ${secret}`) ||
    matches(jobHeader, secret)
  );
}

export async function GET(req: Request) {
  if (!isAuthorized(req)) {
    return NextResponse.json(
      { ok: false, error: 'Unauthorized' },
      { status: 401 }
    );
  }

  try {
    const result = await processOutboxBatch(15);

    return NextResponse.json({
      ok: true,
      ...result,
    });
  } catch {
    console.error('[SERVE Outbox] Error de procesamiento');

    return NextResponse.json(
      { ok: false, error: 'Internal server error' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  return GET(req);
}