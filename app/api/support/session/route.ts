
import 'server-only';

import { NextResponse } from 'next/server';
import {
  requireStudent,
  StudentAuthError,
} from '@/lib/auth-student';

export async function GET(req: Request) {
  try {
    await requireStudent(req.headers);

    return NextResponse.json(
      { ok: true, authenticated: true },
      { headers: { 'Cache-Control': 'no-store' } }
    );
  } catch (error) {
    if (error instanceof StudentAuthError) {
      return NextResponse.json(
        { ok: false, error: error.message },
        { status: error.status }
      );
    }

    return NextResponse.json(
      { ok: false, error: 'Error interno del servidor' },
      { status: 500 }
    );
  }
}
