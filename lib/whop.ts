import 'server-only';
import { createRemoteJWKSet, jwtVerify } from 'jose';

const WHOP_JWKS = createRemoteJWKSet(
  new URL('https://api.whop.com/.well-known/jwks.json')
);

export interface VerifiedWhopSession {
  userId: string;
  isVerified: true;
}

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
      (process.env.NODE_ENV !== 'development' && payload.isDev === true) ||
      typeof payload.sub !== 'string' ||
      !payload.sub.startsWith('user_') ||
      payload.aud !== appId
    ) {
      return null;
    }

    return { userId: payload.sub, isVerified: true };
  } catch {
    console.warn('[SERVE AUTH] Token Whop rechazado');
    return null;
  }
}
