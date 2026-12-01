/**
 * The only piece of the published site that is not static: it keeps the last
 * progress report the PC has sent, for /progress. Nothing about her or what you
 * talk about goes through here.
 *
 * Needs a Redis database connected to the Vercel project (its address and token
 * come as environment variables) and PROGRESS_SECRET, the same as on the PC.
 */
declare const process: { env: Record<string, string | undefined> };

const KEY = 'qualia:progress';
const LARGEST = 20_000;

const address = () => process.env.KV_REST_API_URL ?? process.env.UPSTASH_REDIS_REST_URL;
const token = () => process.env.KV_REST_API_TOKEN ?? process.env.UPSTASH_REDIS_REST_TOKEN;

async function redis(...command: string[]): Promise<unknown> {
  const url = address();
  if (!url || !token()) throw new Error('no database');
  const r = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token()}` }, body: JSON.stringify(command) });
  if (!r.ok) throw new Error(`database ${r.status}`);
  return ((await r.json()) as { result: unknown }).result;
}

/** Takes the same time however much of it is right. */
function same(a: string, b: string): boolean {
  let d = a.length ^ b.length;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ (b.charCodeAt(i % Math.max(1, b.length)) || 0);
  return d === 0;
}

const answer = (body: string, status = 200) => new Response(body, { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

export async function GET(): Promise<Response> {
  try {
    const last = await redis('GET', KEY);
    return typeof last === 'string' ? answer(last) : answer('{"error":"no news yet"}', 404);
  } catch {
    return answer('{"error":"not set up"}', 503);
  }
}

export async function POST(request: Request): Promise<Response> {
  const secret = process.env.PROGRESS_SECRET;
  if (!secret || !same(request.headers.get('authorization') ?? '', `Bearer ${secret}`)) return answer('{"error":"no"}', 401);
  const text = await request.text();
  if (text.length > LARGEST) return answer('{"error":"too large"}', 413);
  try {
    JSON.parse(text);
  } catch {
    return answer('{"error":"not json"}', 400);
  }
  try {
    await redis('SET', KEY, text);
    return answer('{"ok":true}');
  } catch {
    return answer('{"error":"not set up"}', 503);
  }
}
