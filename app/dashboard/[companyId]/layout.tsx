import 'server-only';

import type { ReactNode } from 'react';
import { redirect, notFound } from 'next/navigation';
import {
  requireCompanyAccess,
  AuthError,
} from '@/lib/auth';

export const dynamic = 'force-dynamic';

export default async function DashboardLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ companyId: string }>;
}) {
  const { companyId } = await params;

  try {
    await requireCompanyAccess(companyId);
  } catch (error) {
    if (error instanceof AuthError) {
      if (error.status === 401) {
        redirect('/login');
      }

      if (
        error.status === 403 ||
        error.status === 404
      ) {
        notFound();
      }
    }

    throw error;
  }

  return <>{children}</>;
}