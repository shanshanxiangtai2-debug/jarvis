// TZ=Asia/Tokyo で実行する（package.json の test スクリプト参照）
const test = require("node:test");
const assert = require("node:assert");
const G = require("../garoon.js");

const LOGIN = "taro";
const ev = (o = {}) => ({
  id: "101", eventType: "REGULAR", subject: "定例", eventMenu: "", isAllDay: false, facilities: [],
  start: { dateTime: "2026-12-19T10:00:00+09:00", timeZone: "Asia/Tokyo" },
  end: { dateTime: "2026-12-19T11:00:00+09:00", timeZone: "Asia/Tokyo" },
  attendees: [{ type: "USER", code: LOGIN, name: "山田太郎" }], ...o,
});

// 記録付きの偽 fetch
function fakeFetch(routes) {
  const log = [];
  const f = async (url, init) => {
    log.push({ url, method: init.method, headers: init.headers, body: init.body && JSON.parse(init.body) });
    const key = init.method + " " + new URL(url).pathname;
    const r = routes[key] || { status: 404, json: { message: "nf" } };
    const out = typeof r === "function" ? r(url, init) : r;
    return { ok: out.status < 300, status: out.status, text: async () => (out.json === undefined ? "" : JSON.stringify(out.json)) };
  };
  f.log = log;
  return f;
}
const client = (routes) => { const f = fakeFetch(routes); return { c: G.makeClient({ relay: "https://relay.example/", login: LOGIN, password: "pässwörd", fetch: f }), f }; };

test("rfc3339 uses the device offset", () => {
  assert.equal(G.rfc3339("2026-12-19T15:00"), "2026-12-19T15:00:00+09:00");
});

test("editBlocker: only my own plain events are editable", () => {
  assert.equal(G.editBlocker(ev(), LOGIN), "");
  assert.equal(G.editBlocker(ev({ attendees: [] }), LOGIN), "");
  assert.match(G.editBlocker(ev({ attendees: [{ type: "USER", code: LOGIN }, { type: "USER", code: "hanako" }] }), LOGIN), /ほかの参加者/);
  assert.match(G.editBlocker(ev({ attendees: [{ type: "ORGANIZATION", code: "sales" }] }), LOGIN), /ほかの参加者/);
  assert.match(G.editBlocker(ev({ eventType: "REPEATING" }), LOGIN), /繰り返し/);
  assert.match(G.editBlocker(ev({ isAllDay: true }), LOGIN), /終日/);
  assert.match(G.editBlocker(ev({ facilities: [{ id: "1" }] }), LOGIN), /施設/);
});

test("summarize converts Garoon times to local ISO", () => {
  const s = G.summarize(ev(), LOGIN);
  assert.deepEqual([s.id, s.title, s.start, s.end, s.editable], ["101", "定例", "2026-12-19T10:00", "2026-12-19T11:00", true]);
});

test("client sends auth header (UTF-8 base64) and the right URL for list, with paging", async () => {
  let calls = 0;
  const { c, f } = client({ "GET /api/v1/schedule/events": () => ({ status: 200, json: { events: [ev({ id: String(++calls) })], hasNext: calls < 2 } }) });
  const events = await c.list("2026-12-19", "2026-12-20");
  assert.equal(events.length, 2);
  const u = new URL(f.log[0].url);
  assert.equal(u.origin + u.pathname, "https://relay.example/api/v1/schedule/events");
  assert.equal(u.searchParams.get("rangeStart"), "2026-12-19T00:00:00+09:00");
  assert.equal(u.searchParams.get("rangeEnd"), "2026-12-21T00:00:00+09:00");
  assert.equal(u.searchParams.get("orderBy"), "start asc");
  assert.equal(new URL(f.log[1].url).searchParams.get("offset"), "100");
  assert.equal(Buffer.from(f.log[0].headers["X-Cybozu-Authorization"], "base64").toString("utf8"), "taro:pässwörd");
});

test("client maps HTTP errors to Japanese messages", async () => {
  const { c } = client({ "GET /api/v1/schedule/events/9": { status: 401, json: {} } });
  await assert.rejects(c.get("9"), /パスワードが違う/);
  const bad = G.makeClient({ relay: "x", login: "a", password: "b", fetch: async () => { throw new TypeError("net"); } });
  await assert.rejects(bad.get("1"), /中継サーバーに接続できません/);
});

test("handleTool get_garoon_events returns summaries; rejects bad ranges", async () => {
  const { c } = client({ "GET /api/v1/schedule/events": { status: 200, json: { events: [ev()], hasNext: false } } });
  const r = await G.handleTool("get_garoon_events", { start_date: "2026-12-19", end_date: "2026-12-19" }, c, LOGIN);
  assert.equal(JSON.parse(r.result).events[0].title, "定例");
  assert.ok((await G.handleTool("get_garoon_events", { start_date: "2026-12-01", end_date: "2027-02-01" }, c, LOGIN)).isError);
  assert.ok((await G.handleTool("get_garoon_events", { start_date: "あした", end_date: "2026-12-01" }, c, LOGIN)).isError);
});

test("handleTool add makes a card with 1h default end; apply posts the right body", async () => {
  const { c, f } = client({ "POST /api/v1/schedule/events": { status: 200, json: { id: "200" } } });
  const r = await G.handleTool("propose_add_garoon_event", { title: "資料作成", start: "2026-12-25T10:00", end: "", notes: "" }, c, LOGIN);
  assert.deepEqual(r.card, { kind: "add", title: "資料作成", start: "2026-12-25T10:00", end: "2026-12-25T11:00", notes: "" });
  assert.equal(f.log.length, 0, "提案の段階では何も送らない");
  await G.applyCard(r.card, c, LOGIN);
  assert.deepEqual(f.log[0].body, {
    eventType: "REGULAR", subject: "資料作成", notes: "",
    start: { dateTime: "2026-12-25T10:00:00+09:00", timeZone: "Asia/Tokyo" },
    end: { dateTime: "2026-12-25T11:00:00+09:00", timeZone: "Asia/Tokyo" },
    isAllDay: false, isStartOnly: false, attendees: [{ type: "USER", code: LOGIN }],
  });
});

test("handleTool update keeps duration when only start moves; patch sends only changes", async () => {
  const { c, f } = client({ "GET /api/v1/schedule/events/101": { status: 200, json: ev() }, "PATCH /api/v1/schedule/events/101": { status: 200, json: ev() } });
  const r = await G.handleTool("propose_update_garoon_event", { event_id: "101", title: "", start: "2026-12-19T15:00", end: "" }, c, LOGIN);
  assert.equal(r.card.kind, "update");
  assert.deepEqual([r.card.after.start, r.card.after.end, r.card.after.title], ["2026-12-19T15:00", "2026-12-19T16:00", "定例"]);
  await G.applyCard(r.card, c, LOGIN);
  const patch = f.log.find((l) => l.method === "PATCH");
  assert.deepEqual(Object.keys(patch.body).sort(), ["end", "start"]);
  assert.equal(patch.body.start.dateTime, "2026-12-19T15:00:00+09:00");
});

test("handleTool update/delete refuse events with other attendees; no-op update is an error", async () => {
  const shared = ev({ attendees: [{ type: "USER", code: LOGIN }, { type: "USER", code: "hanako" }] });
  const { c } = client({ "GET /api/v1/schedule/events/101": { status: 200, json: shared } });
  const u = await G.handleTool("propose_update_garoon_event", { event_id: "101", title: "x", start: "", end: "" }, c, LOGIN);
  assert.ok(u.isError && /ほかの参加者/.test(u.result) && !u.card);
  const d = await G.handleTool("propose_delete_garoon_event", { event_id: "101" }, c, LOGIN);
  assert.ok(d.isError && !d.card);
  const { c: c2 } = client({ "GET /api/v1/schedule/events/101": { status: 200, json: ev() } });
  assert.ok((await G.handleTool("propose_update_garoon_event", { event_id: "101", title: "定例", start: "", end: "" }, c2, LOGIN)).isError);
});

test("handleTool delete makes a card; apply sends DELETE", async () => {
  const { c, f } = client({ "GET /api/v1/schedule/events/101": { status: 200, json: ev() }, "DELETE /api/v1/schedule/events/101": { status: 204 } });
  const r = await G.handleTool("propose_delete_garoon_event", { event_id: "101" }, c, LOGIN);
  assert.equal(r.card.kind, "delete");
  await G.applyCard(r.card, c, LOGIN);
  assert.equal(f.log.at(-1).method, "DELETE");
});

test("tools are strict with closed schemas", () => {
  assert.deepEqual(G.TOOLS.map((t) => t.name), ["get_garoon_events", "propose_add_garoon_event", "propose_update_garoon_event", "propose_delete_garoon_event"]);
  for (const t of G.TOOLS) {
    assert.equal(t.strict, true);
    assert.equal(t.input_schema.additionalProperties, false);
    assert.deepEqual([...t.input_schema.required].sort(), Object.keys(t.input_schema.properties).sort());
  }
});

test("weekColumns groups events by day (overlap, all-day, multi-day, start-only), sorted", () => {
  const S = (o) => ({ title: "x", allDay: false, ...o });
  const cols = G.weekColumns([
    S({ title: "朝会", start: "2026-12-18T09:00", end: "2026-12-18T09:30" }),
    S({ title: "研修", start: "2026-12-18T22:00", end: "2026-12-19T02:00" }),
    S({ title: "休暇", start: "2026-12-19T00:00", end: "2026-12-19T23:59", allDay: true }),
    S({ title: "締切", start: "2026-12-20T17:00", end: "2026-12-20T17:00" }),
    S({ title: "早朝", start: "2026-12-18T07:00", end: "2026-12-18T08:00" }),
  ], "2026-12-18", new Date(2026, 11, 19, 12));
  assert.equal(cols.length, 7);
  assert.deepEqual(cols.map((c) => c.date), ["2026-12-18", "2026-12-19", "2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"]);
  assert.deepEqual(cols[0].items.map((i) => i.time + " " + i.title), ["7:00 早朝", "9:00 朝会", "22:00 研修"]);
  assert.deepEqual(cols[1].items.map((i) => i.time + " " + i.title), ["終日 休暇", "〜2:00 研修"]);
  assert.deepEqual(cols[2].items.map((i) => i.time + " " + i.title), ["17:00 締切"]);
  assert.equal(cols[0].label, "12/18(金)");
  assert.deepEqual(cols.map((c) => c.isToday), [false, true, false, false, false, false, false]);
});

test("addDays shifts a YYYY-MM-DD date", () => {
  assert.equal(G.addDays("2026-12-28", 7), "2027-01-04");
  assert.equal(G.addDays("2026-12-28", -7), "2026-12-21");
});

test("weekColumns items carry the event id", () => {
  const cols = G.weekColumns([{ id: "7", title: "a", start: "2026-12-18T09:00", end: "2026-12-18T10:00", allDay: false }], "2026-12-18");
  assert.equal(cols[0].items[0].id, "7");
});

test("detailOf builds the detail view from a raw Garoon event", () => {
  const d = G.detailOf(ev({ eventMenu: "会議", notes: "議題：予算\n資料は共有フォルダ",
    attendees: [{ type: "USER", code: LOGIN, name: "山田太郎" }, { type: "USER", code: "hanako", name: "佐藤花子" }],
    facilities: [{ id: "3", name: "第1会議室" }] }), LOGIN);
  assert.equal(d.title, "定例");
  assert.equal(d.when, "12月19日(土) 10:00〜11:00");
  assert.equal(d.menu, "会議");
  assert.equal(d.notes, "議題：予算\n資料は共有フォルダ");
  assert.deepEqual(d.attendees, ["山田太郎", "佐藤花子"]);
  assert.deepEqual(d.facilities, ["第1会議室"]);
  assert.match(d.editable, /変更できません.*施設予約/);
  assert.equal(d.url, "https://nkd.cybozu.com/g/schedule/view.csp?event=101");
  const allDay = G.detailOf(ev({ isAllDay: true, start: { dateTime: "2026-12-19T00:00:00+09:00" }, end: { dateTime: "2026-12-20T23:59:59+09:00" } }), LOGIN);
  assert.equal(allDay.when, "12月19日(土)〜12月20日(日) 終日");
  assert.match(G.detailOf(ev(), LOGIN).editable, /^ジャービスから変更・削除できます/);
  assert.equal(G.detailOf(ev({ eventType: "REPEATING" }), LOGIN).repeating, true);
});

test("todayBrief counts today's events and finds the next one", () => {
  const now = new Date(2026, 11, 18, 8, 30);
  const ev = (id, s, e, allDay = false) => ({ id, title: "E" + id, start: s, end: e, allDay });
  const events = [
    ev("1", "2026-12-18T07:00", "2026-12-18T08:00"),        // 終わった
    ev("2", "2026-12-18T10:00", "2026-12-18T11:00"),        // 次
    ev("3", "2026-12-18T14:00", "2026-12-18T15:00"),
    ev("4", "2026-12-18T00:00", "2026-12-18T23:59", true),  // 終日
    ev("5", "2026-12-19T09:00", "2026-12-19T10:00"),        // 明日
    ev("6", "2026-12-17T23:00", "2026-12-18T01:00"),        // 昨日から続く
  ];
  const b = G.todayBrief(events, now);
  assert.equal(b.count, 5);
  assert.deepEqual(b.next, { id: "2", title: "E2", time: "10:00", minutes: 90 });
  assert.equal(G.todayBrief(events, new Date(2026, 11, 18, 16, 0)).next, null);
  assert.deepEqual(G.todayBrief([], now), { count: 0, next: null });
});
