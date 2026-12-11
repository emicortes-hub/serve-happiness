
import 'server-only';

import { WhopClient } from '@whop/sdk';
import { getVerifiedWhopSession } from '@/lib/whop';

const PST_COMPANY_ID = 'biz_jbDM2ID0GqGW3z';

export class StudentAuthError extends Error {
  constructor(
    message: string,
    public status: number
  ) {
    super(message);
    this.name = 'StudentAuthError';
  }
}

export async function requireStudent(headers: Headers) {
  const session = await getVerifiedWhopSession(headers);

  if (!session?.isVerified || !session.userId) {
    throw new StudentAuthError(
      'Sesión de Whop no válida',
      401
    );
  }

  const token = process.env.WHOP_API_KEY;
  const experienceId = process.env.WHOP_SUPPORT_EXPERIENCE_ID;

  if (!token || !experienceId) {
    throw new StudentAuthError(
      'Configuración de soporte incompleta',
      503
    );
  }

  const client = new WhopClient({
    token,
    apiVersionDate: '2026-11-13-1',
  });

  let access;

  try {
    access = await client.users.checkAccess({
      id: session.userId,
      resource_id: experienceId,
    });
  } catch {
    console.error('[SERVE AUTH] Error consultando acceso Whop');

    throw new StudentAuthError(
      'No se pudo verificar el acceso a Whop',
      503
    );
  }

  if (
    access.has_access !== true ||
    !['customer', 'admin'].includes(access.access_level)
  ) {
    throw new StudentAuthError(
      'No tienes acceso a esta experiencia',
      403
    );
  }

  return {
    userId: session.userId,
    companyId: PST_COMPANY_ID,
    experienceId,
    accessLevel: access.access_level,
  };
}
