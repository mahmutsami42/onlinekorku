import { getHub, type Sink } from '@/server/rooms/hub';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

const ID_RE = /^[A-Za-z0-9_-]{8,48}$/;

/** Server -> client channel (Server-Sent Events). Carries lobby state, snapshots and events. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const pid = url.searchParams.get('pid') ?? '';
  const key = url.searchParams.get('key') ?? '';
  const name = url.searchParams.get('name') ?? '';
  if (!ID_RE.test(pid) || !ID_RE.test(key)) return new Response('bad request', { status: 400 });
  const hub = getHub();
  const enc = new TextEncoder();
  let sink: Sink | null = null;
  let closed = false;
  const stream = new ReadableStream({
    start(controller) {
      const safe = (s: string) => { if (closed) return; try { controller.enqueue(enc.encode(s)); } catch { closed = true; } };
      sink = {
        send: (m) => safe(`data: ${JSON.stringify(m)}\n\n`),
        ping: () => safe(': ka\n\n'),
        close: () => { if (!closed) { closed = true; try { controller.close(); } catch { /* already closed */ } } },
      };
      safe('retry: 1500\n\n');
      if (!hub.connect(pid, key, name, sink)) { safe(`data: ${JSON.stringify({ t: 'err', code: 'auth' })}\n\n`); sink.close(); return; }
      req.signal.addEventListener('abort', () => { closed = true; if (sink) hub.disconnect(pid, sink); });
    },
    cancel() { closed = true; if (sink) hub.disconnect(pid, sink); },
  });
  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'Access-Control-Allow-Origin': '*' },
  });
}
