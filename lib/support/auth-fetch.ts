'use client';

export async function supportFetch(
  path: string,
  options: RequestInit = {}
): Promise<Response> {
  if (!path.startsWith('/api/support/')) {
    throw new Error('Ruta de soporte no permitida');
  }

  const url = new URL(path, window.location.origin);
  if (
    url.origin !== window.location.origin ||
    !url.pathname.startsWith('/api/support/')
  ) {
    throw new Error('Destino no permitido');
  }

  const headers = new Headers(options.headers);
  if (process.env.NODE_ENV === 'development') {
    const token = new URLSearchParams(window.location.search).get(
      'whop-dev-user-token'
    );
    if (token) {
      headers.set('x-whop-user-token', token);
    }
  }

  return fetch(url.toString(), {
    ...options,
    headers,
    credentials: 'same-origin',
    redirect: 'error',
    cache: 'no-store',
  });
}
