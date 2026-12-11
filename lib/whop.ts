
import 'server-only';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const WHOP_JWKS = createRemoteJWKSet(
  new URL('https://api.whop.com/.well-known/jwks.json')
);

export interface VerifiedWhopSession {
  userId: string;
  isVerified: boolean;
}

/**
 * Verifica criptográficamente la identidad del usuario de Whop.
 */
export async function getVerifiedWhopSession(
  headers: Headers
): Promise<VerifiedWhopSession | null> {
  const token = headers.get('x-whop-user-token');
  const appId = process.env.NEXT_PUBLIC_WHOP_APP_ID;

  if (!token || !appId) {
    return null;
  }

  try {
    const { payload } = await jwtVerify(token, WHOP_JWKS, {
      algorithms: ['ES256'],
      issuer: 'urn:whopcom:exp-proxy',
      audience: appId,
      requiredClaims: ['sub', 'iss', 'aud', 'exp'],
    });

    if (
      typeof payload.sub !== 'string' ||
      !payload.sub.startsWith('user_') ||
      payload.aud !== appId
    ) {
      return null;
    }

    return {
      userId: payload.sub,
      isVerified: true,
    };
  } catch {
    console.warn('[SERVE AUTH] Token Whop rechazado');
    return null;
  }
}

/**
 * Verificación administrativa heredada.
 * Pendiente de migración al SDK actual.
 */
export async function verifyWhopCompanyAccess(
  userId: string,
  companyId: string
): Promise<boolean> {
  try {
    if (!process.env.WHOP_API_KEY || !userId || !companyId) {
      return false;
    }

    const response = await fetch(
      'https://api.whop.com/api/v5/company/authorized_users',
      {
        headers: {
          Authorization: `Bearer ${process.env.WHOP_API_KEY}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      }
    );

    if (!response.ok) {
      return false;
    }

    const data = await response.json();
    const list = Array.isArray(data?.data) ? data.data : [];

    return list.some(
      (u: any) =>
        (u.user_id === userId || u.id === userId) &&
        u.company_id === companyId
    );
  } catch {
    console.error('[SERVE AUTH] Error verificando acceso administrativo');
    return false;
  }
}

/**
 * Verificación de membresía heredada.
 * Pendiente de migración al SDK actual.
 */
export async function verifyUserMembership(
  userId: string,
  productId: string
): Promise<boolean> {
  try {
    if (!process.env.WHOP_API_KEY || !userId || !productId) {
      return false;
    }

    const params = new URLSearchParams({
      user_id: userId,
      product_id: productId,
    });

    const response = await fetch(
      `https://api.whop.com/api/v2/memberships?${params}`,
      {
        headers: {
          Authorization: `Bearer ${process.env.WHOP_API_KEY}`,
          Accept: 'application/json',
        },
        cache: 'no-store',
      }
    );

    if (!response.ok) {
      return false;
    }

    const data = await response.json();

    return (
      Array.isArray(data?.data) &&
      data.data.some((m: any) => m.status === 'active')
    );
  } catch {
    console.error('[SERVE AUTH] Error verificando membresía');
    return false;
  }
}
