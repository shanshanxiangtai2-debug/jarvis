const test = require("node:test");
const assert = require("node:assert");
const C = require("../jarvis-core.js");

test("system prompt uses name and default", () => {
  assert.match(C.buildSystemPrompt("トニー"), /「トニー」/);
  assert.match(C.buildSystemPrompt(""), /「ボス」/);
});
test("trimHistory keeps last 40 and starts with user", () => {
  const h = Array.from({ length: 51 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", content: String(i) }));
  const t = C.trimHistory(h);
  assert.ok(t.length <= 40);
  assert.equal(t[0].role, "user");
  assert.equal(t.at(-1).content, "50");
});
test("buildRequest shape", () => {
  const r = C.buildRequest("k", [{ role: "user", content: "やあ" }], "ボス");
  const b = JSON.parse(r.init.body);
  assert.equal(r.init.headers["x-api-key"], "k");
  assert.equal(b.model, "claude-opus-5-5");
  assert.equal(b.fallbacks, "default");
  assert.deepEqual(b.messages, [{ role: "user", content: "やあ" }]);
  assert.equal(b.thinking, undefined);
});
test("parseReply joins text, ignores thinking, handles refusal", () => {
  assert.deepEqual(C.parseReply({ content: [{ type: "thinking", thinking: "" }, { type: "text", text: "はい" }] }), { text: "はい", actions: [] });
  assert.match(C.parseReply({ stop_reason: "refusal", content: [] }).text, /お応えできかねます/);
});
test("parseReply turns tool_use into actions", () => {
  const r = C.parseReply({ stop_reason: "tool_use", content: [
    { type: "text", text: "こちらでよろしいですか。" },
    { type: "tool_use", name: "add_calendar_event", input: { title: "歯医者", start: "2026-12-19T15:00", end: "", location: "" } },
    { type: "tool_use", name: "check_calendar", input: { date: "2026-12-20" } },
    { type: "tool_use", name: "unknown_tool", input: {} } ] });
  assert.equal(r.text, "こちらでよろしいですか。");
  assert.deepEqual(r.actions, [
    { type: "add", title: "歯医者", start: "2026-12-19T15:00", end: "2026-12-19T16:00", location: "" },
    { type: "check", date: "2026-12-20" } ]);
});
test("parseReply drops events with bad dates and fixes end before start", () => {
  const r = C.parseReply({ content: [
    { type: "tool_use", name: "add_calendar_event", input: { title: "x", start: "あした", end: "", location: "" } },
    { type: "tool_use", name: "add_calendar_event", input: { title: "y", start: "2026-12-31T23:30", end: "2026-12-31T22:00", location: "" } } ] });
  assert.deepEqual(r.actions, [{ type: "add", title: "y", start: "2026-12-31T23:30", end: "2027-01-01T00:30", location: "" }]);
  assert.ok(r.text.length > 0);
});
test("formatEventJa and formatDateJa", () => {
  assert.equal(C.formatEventJa({ start: "2026-12-19T15:00", end: "2026-12-19T16:00" }), "12月19日(土) 15:00〜16:00");
  assert.equal(C.formatEventJa({ start: "2026-12-31T23:30", end: "2027-01-01T00:30" }), "12月31日(木) 23:30〜1月1日(金) 0:30");
  assert.equal(C.formatDateJa("2026-12-20"), "12月20日(日)");
});
test("shortcut URLs", () => {
  const u = C.addEventUrl({ title: "歯医者 & 検診", start: "2026-12-19T15:00", end: "2026-12-19T16:00", location: "" });
  assert.ok(u.startsWith("shortcuts://run-shortcut?name=" + encodeURIComponent("ジャービス予定追加") + "&input=text&text="));
  const payload = JSON.parse(decodeURIComponent(u.split("&text=")[1]));
  assert.deepEqual(payload, { title: "歯医者 & 検診", start: "2026/12/19 15:00", end: "2026/12/19 16:00", location: "" });
  assert.equal(C.checkCalendarUrl("2026-12-20"), "shortcuts://run-shortcut?name=" + encodeURIComponent("ジャービス予定確認") + "&input=text&text=2026%2F12%2F20");
});
test("buildRequest sends calendar tools, strict", () => {
  const b = JSON.parse(C.buildRequest("k", [{ role: "user", content: "a" }], "").init.body);
  assert.deepEqual(b.tools.map((t) => t.name), ["add_calendar_event", "check_calendar"]);
  assert.ok(b.tools.every((t) => t.strict === true && t.input_schema.additionalProperties === false));
  assert.match(b.system, /予定/);
});
test("errorMessage for 401 and network", () => {
  assert.match(C.errorMessage(401), /APIキー/);
  assert.match(C.errorMessage(0), /接続/);
});
test("isEndCommand detects 終わり variants only as the whole utterance", () => {
  for (const t of ["終わり", "おわり", "終わり。", " 終了 ", "もう終わり", "終わりで", "おしまい", "ストップ"]) assert.ok(C.isEndCommand(t), t);
  for (const t of ["終わりの時間を教えて", "会議が終わったら教えて", "", "こんにちは"]) assert.ok(!C.isEndCommand(t), t);
});
