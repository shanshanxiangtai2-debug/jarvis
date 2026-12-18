import test from "node:test";
import assert from "node:assert";
import worker from "../relay/worker.js";

const ORIGIN = "https://shanshanxiangtai2-debug.github.io";
function withUpstream(fn) {
  const calls = [];
  globalThis.fetch = async (url, init) => { calls.push({ url, init }); return fn(url, init); };
  return calls;
}
const req = (path, init = {}) => new Request("https://relay.example" + path, { ...init, headers: { Origin: ORIGIN, ...(init.headers || {}) } });

test("forwards schedule GET with query and auth to nkd.cybozu.com, adds CORS", async () => {
  const calls = withUpstream(() => new Response('{"events":[]}', { status: 200, headers: { "Content-Type": "application/json" } }));
  const res = await worker.fetch(req("/api/v1/schedule/events?rangeStart=a&limit=100", { headers: { "X-Cybozu-Authorization": "abc" } }));
  assert.equal(res.status, 200);
  assert.equal(await res.text(), '{"events":[]}');
  assert.equal(res.headers.get("Access-Control-Allow-Origin"), ORIGIN);
  assert.equal(calls[0].url, "https://nkd.cybozu.com/g/api/v1/schedule/events?rangeStart=a&limit=100");
  assert.equal(calls[0].init.headers["X-Cybozu-Authorization"], "abc");
});

test("forwards PATCH body and DELETE by id", async () => {
  const calls = withUpstream((u, i) => new Response(i.method === "DELETE" ? null : "{}", { status: i.method === "DELETE" ? 204 : 200 }));
  await worker.fetch(req("/api/v1/schedule/events/123", { method: "PATCH", body: '{"subject":"x"}', headers: { "X-Cybozu-Authorization": "a", "Content-Type": "application/json" } }));
  assert.equal(calls[0].init.body, '{"subject":"x"}');
  const d = await worker.fetch(req("/api/v1/schedule/events/123", { method: "DELETE", headers: { "X-Cybozu-Authorization": "a" } }));
  assert.equal(d.status, 204);
});

test("answers CORS preflight", async () => {
  const res = await worker.fetch(req("/api/v1/schedule/events", { method: "OPTIONS" }));
  assert.equal(res.status, 204);
  assert.match(res.headers.get("Access-Control-Allow-Headers"), /X-Cybozu-Authorization/);
});

test("refuses other origins, other paths, and missing auth without calling Garoon", async () => {
  const calls = withUpstream(() => new Response("{}"));
  const bad = await worker.fetch(new Request("https://relay.example/api/v1/schedule/events", { headers: { Origin: "https://evil.example", "X-Cybozu-Authorization": "a" } }));
  assert.equal(bad.status, 403);
  for (const p of ["/api/v1/base/users", "/api/v1/schedule/events/1/../../base/users", "/api/v1/schedule/events/abc", "/"]) {
    assert.equal((await worker.fetch(req(p, { headers: { "X-Cybozu-Authorization": "a" } }))).status, 404, p);
  }
  assert.equal((await worker.fetch(req("/api/v1/schedule/events"))).status, 401);
  assert.equal(calls.length, 0);
});

test("ALLOWED_ORIGINS env can add origins", async () => {
  withUpstream(() => new Response("{}"));
  const r = new Request("https://relay.example/api/v1/schedule/events", { headers: { Origin: "http://localhost:8765", "X-Cybozu-Authorization": "a" } });
  assert.equal((await worker.fetch(r, { ALLOWED_ORIGINS: ORIGIN + ",http://localhost:8765" })).status, 200);
});
