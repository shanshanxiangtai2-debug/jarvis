// Garoon 中継サーバー（Cloudflare Workers）
// ジャービスのページからの予定APIの呼び出しだけを、nkd.cybozu.com にそのまま受け渡す。
// パスワードなどは保存しない（ジャービスから届いたヘッダーを中継するだけ）。
const GAROON = "https://nkd.cybozu.com/g";
const DEFAULT_ORIGIN = "https://shanshanxiangtai2-debug.github.io";
const PATH = /^\/api\/v1\/schedule\/events(\/\d+)?$/;
const METHODS = ["GET", "POST", "PATCH", "DELETE"];

function cors(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": METHODS.join(", "),
    "Access-Control-Allow-Headers": "X-Cybozu-Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export default {
  async fetch(request, env = {}) {
    const allowed = (env.ALLOWED_ORIGINS || DEFAULT_ORIGIN).split(",").map((s) => s.trim());
    const origin = request.headers.get("Origin") || "";
    if (!allowed.includes(origin)) return new Response("forbidden origin", { status: 403 });

    const url = new URL(request.url);
    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(origin) });
    if (!PATH.test(url.pathname) || !METHODS.includes(request.method)) {
      return new Response("not allowed", { status: 404, headers: cors(origin) });
    }
    const auth = request.headers.get("X-Cybozu-Authorization");
    if (!auth) return new Response("missing auth", { status: 401, headers: cors(origin) });

    const headers = { "X-Cybozu-Authorization": auth };
    const ct = request.headers.get("Content-Type");
    if (ct) headers["Content-Type"] = ct;
    const upstream = await fetch(GAROON + url.pathname + url.search, {
      method: request.method,
      headers,
      body: ["GET", "DELETE"].includes(request.method) ? undefined : await request.text(),
    });
    const out = new Headers(cors(origin));
    const uct = upstream.headers.get("Content-Type");
    if (uct) out.set("Content-Type", uct);
    return new Response(upstream.status === 204 ? null : await upstream.text(), { status: upstream.status, headers: out });
  },
};
