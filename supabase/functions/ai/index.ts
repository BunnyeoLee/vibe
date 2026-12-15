// 바이브 코딩 연수 웹앱 — AI 중계 서버 함수 (Supabase Edge Function, 이름: ai)
// API 키는 이 함수 안에서만 쓰이며 웹페이지에는 노출되지 않습니다.
// 비밀값(Secrets) 중 하나를 넣으세요:
//   GEMINI_API_KEY    (구글 AI Studio 키 — 있으면 Gemini 사용)
//   ANTHROPIC_API_KEY (Claude API 키)
// 선택: AI_DAILY_LIMIT(1인 하루 횟수, 기본 40), GEMINI_MODEL, MODEL_FAST, MODEL_SMART

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (o: unknown, status = 200) =>
  new Response(JSON.stringify(o), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SSE = { ...CORS, "Content-Type": "text/event-stream", "Cache-Control": "no-cache" };

const MODES: Record<string, { smart: boolean; max: number }> = {
  feedback: { smart: false, max: 1200 },
  chat: { smart: false, max: 1500 },
  polish: { smart: false, max: 1200 },
  html: { smart: true, max: 12000 },
};

type Msg = { role: string; content: string };

// Gemini 스트림을 웹앱이 읽는 형식(content_block_delta)으로 바꿔 보냄
async function viaGemini(key: string, msgs: Msg[], max: number): Promise<Response> {
  const prefer = Deno.env.get("GEMINI_MODEL");
  const models = [prefer, "gemini-3.5-flash", "gemini-flash-latest", "gemini-3.5-flash-lite", "gemini-2.5-flash"].filter(Boolean) as string[];
  const body = JSON.stringify({
    contents: msgs.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
    generationConfig: { maxOutputTokens: max * 3, temperature: 0.7 },
  });
  let last = "";
  for (const model of models) {
    const up = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:streamGenerateContent?alt=sse`,
      { method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": key }, body },
    );
    if (up.ok && up.body) {
      const enc = new TextEncoder();
      const dec = new TextDecoder();
      const reader = up.body.getReader();
      const stream = new ReadableStream({
        async start(ctrl) {
          let buf = "";
          const send = (o: unknown) => ctrl.enqueue(enc.encode(`data: ${JSON.stringify(o)}\n\n`));
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              buf += dec.decode(value, { stream: true });
              const lines = buf.split("\n");
              buf = lines.pop() || "";
              for (const ln of lines) {
                if (!ln.startsWith("data:")) continue;
                let ev: any;
                try { ev = JSON.parse(ln.slice(5).trim()); } catch { continue; }
                const cand = ev?.candidates?.[0];
                const text = (cand?.content?.parts || []).filter((p: any) => !p.thought).map((p: any) => p.text || "").join("");
                if (text) send({ type: "content_block_delta", delta: { type: "text_delta", text } });
                if (cand?.finishReason === "MAX_TOKENS") send({ type: "message_delta", delta: { stop_reason: "max_tokens" } });
              }
            }
          } catch (e) {
            send({ type: "error", error: { message: String(e) } });
          }
          send({ type: "message_stop" });
          ctrl.close();
        },
      });
      return new Response(stream, { headers: SSE });
    }
    last = `${model}: ${up.status} ${(await up.text().catch(() => "")).slice(0, 300)}`;
    if (![404, 429, 500, 503].includes(up.status)) break; // 키 오류 등은 다른 모델로 넘어가도 소용없음
  }
  return json({ error: "upstream", message: last }, 502);
}

async function viaClaude(key: string, msgs: Msg[], smart: boolean, max: number): Promise<Response> {
  const model = smart
    ? (Deno.env.get("MODEL_SMART") || "claude-sonnet-5-5")
    : (Deno.env.get("MODEL_FAST") || "claude-haiku-5-5");
  const up = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": key, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ model, max_tokens: max, messages: msgs, stream: true }),
  });
  if (!up.ok || !up.body) {
    const detail = await up.text().catch(() => "");
    return json({ error: "upstream", status: up.status, message: detail.slice(0, 500) }, 502);
  }
  return new Response(up.body, { headers: SSE });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ error: "method" }, 405);

  const GKEY = Deno.env.get("GEMINI_API_KEY");
  const AKEY = Deno.env.get("ANTHROPIC_API_KEY");
  if (!GKEY && !AKEY) return json({ error: "no_key", message: "AI 키(GEMINI_API_KEY 또는 ANTHROPIC_API_KEY)가 설정되지 않았습니다." }, 500);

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

  let body: { mode?: string; messages?: Msg[] };
  try { body = await req.json(); } catch { return json({ error: "bad_request" }, 400); }
  const cfg = MODES[body.mode || ""] || MODES.chat;
  const msgs = (Array.isArray(body.messages) ? body.messages : [])
    .filter((m) => (m.role === "user" || m.role === "assistant") && typeof m.content === "string")
    .slice(-14)
    .map((m) => ({ role: m.role, content: m.content.slice(0, 12000) }));
  if (!msgs.length || msgs[0].role !== "user" || msgs[msgs.length - 1].role !== "user") return json({ error: "bad_request" }, 400);

  return GKEY ? viaGemini(GKEY, msgs, cfg.max) : viaClaude(AKEY!, msgs, cfg.smart, cfg.max);
});
