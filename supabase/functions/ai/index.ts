// 바이브 코딩 연수 웹앱 — AI 중계 서버 함수 (Supabase Edge Function, 이름: ai)
// Claude API 키는 이 함수 안에서만 쓰이며 웹페이지에는 절대 노출되지 않습니다.
// 필요한 비밀값(Secrets): ANTHROPIC_API_KEY
// 선택 비밀값: AI_DAILY_LIMIT(1인 하루 횟수, 기본 40), MODEL_FAST, MODEL_SMART

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });

const MODES: Record<string, { smart: boolean; max: number }> = {
  feedback: { smart: false, max: 1200 },
  chat: { smart: false, max: 1500 },
  polish: { smart: false, max: 1200 },
  html: { smart: true, max: 12000 },
};

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const KEY = Deno.env.get("ANTHROPIC_API_KEY");
  if (!KEY) return json({ error: "no_key", message: "ANTHROPIC_API_KEY 비밀값이 설정되지 않았습니다." }, 500);

  const auth = req.headers.get("Authorization") || "";
  const apikey = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
  const base = Deno.env.get("SUPABASE_URL");
  const limit = Number(Deno.env.get("AI_DAILY_LIMIT") || 40);

  // 로그인 확인 + 하루 사용 횟수 증가
  const bump = await fetch(`${base}/rest/v1/rpc/ai_bump`, {
    method: "POST",
    headers: { apikey, Authorization: auth, "Content-Type": "application/json" },
    body: JSON.stringify({ lim: limit }),
  });
  if (!bump.ok) return json({ error: "auth", message: "로그인이 필요합니다." }, 401);
  if ((await bump.json()) !== true) return json({ error: "limit", message: `오늘 AI 사용 한도(${limit}회)를 모두 썼습니다.` }, 429);

  let body: { mode?: string; system?: string; messages?: { role: string; content: string }[] };
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  const mode = MODES[body.mode || ""] ? body.mode! : "chat";
  const cfg = MODES[mode];
  const msgs = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-14)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
  if (!msgs.length || msgs[0].role !== "user" || msgs[msgs.length - 1].role !== "user") return json({ error: "bad_request" }, 400);

  const model = cfg.smart
    ? (Deno.env.get("MODEL_SMART") || "claude-sonnet-5-5")
    : (Deno.env.get("MODEL_FAST") || "claude-haiku-5-5");

  const up = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model,
      max_tokens: cfg.max,
      system: (body.system || "").slice(0, 6000) || undefined,
      messages: msgs,
      stream: true,
    }),
  });
  if (!up.ok || !up.body) {
    const detail = await up.text().catch(() => "");
    return json({ error: "upstream", status: up.status, message: detail.slice(0, 500) }, 502);
  }
  return new Response(up.body, { headers: { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" } });
});
