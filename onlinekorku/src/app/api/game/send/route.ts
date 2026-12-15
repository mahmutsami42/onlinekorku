import { getHub } from '@/server/rooms/hub';
import type { C2S } from '@/shared/protocol';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
export async function OPTIONS() { return new Response(null, { status: 204, headers: CORS }); }

/** Client -> server channel. Every message is validated and rate-limited inside the hub. */
export async function POST(req: Request) {
  const len = Number(req.headers.get('content-length') ?? '0');
  if (len > 20000) return Response.json({ ok: false }, { status: 413, headers: CORS });
  let body: { pid?: unknown; key?: unknown; msg?: unknown };
  try { body = await req.json(); } catch { return Response.json({ ok: false }, { status: 400, headers: CORS }); }
  if (typeof body.pid !== 'string' || typeof body.key !== 'string' || !body.msg || typeof body.msg !== 'object') return Response.json({ ok: false }, { status: 400, headers: CORS });
  const ok = getHub().handle(body.pid, body.key, body.msg as C2S);
  return Response.json({ ok }, { status: ok ? 200 : 410, headers: CORS });
}
