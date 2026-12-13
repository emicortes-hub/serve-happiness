function unavailable() {
  return Response.json(
    { error: 'La configuración está temporalmente no disponible.' },
    { status: 503, headers: { 'Cache-Control': 'no-store' } }
  );
}

export async function GET() {
  return unavailable();
}

export async function POST() {
  return unavailable();
}
