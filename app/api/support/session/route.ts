import { NextResponse } from 'next/server';
import { requireStudent, StudentAuthError } from '@/lib/auth-student';

export async function GET(req: Request) {
  try {
    const student = await requireStudent(req.headers);
    return NextResponse.json(
      { authenticated: true, userId: student.userId },
      { headers: { 'Cache-Control': 'private, no-store' } }
    );
  } catch (error) {
    const status = error instanceof StudentAuthError ? error.status : 503;
    return NextResponse.json(
      { authenticated: false },
      { status, headers: { 'Cache-Control': 'private, no-store' } }
    );
  }
}
