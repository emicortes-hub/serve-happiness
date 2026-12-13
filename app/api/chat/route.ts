const SUPPORT_MESSAGE =
  'El asistente de IA está temporalmente pausado. Para recibir ayuda, envía tu solicitud mediante el formulario de soporte humano de esta página.';

export async function POST() {
  return Response.json(
    { reply: SUPPORT_MESSAGE },
    { status: 503, headers: { 'Cache-Control': 'no-store' } }
  );
}
