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
test("parseReply splits text and tool uses; handles refusal", () => {
  const r = C.parseReply({ stop_reason: "tool_use", content: [{ type: "thinking", thinking: "" }, { type: "text", text: "お調べします。" },
    { type: "tool_use", id: "t1", name: "get_garoon_events", input: { start_date: "2026-12-19", end_date: "2026-12-19" } }] });
  assert.equal(r.text, "お調べします。");
  assert.deepEqual(r.toolUses, [{ id: "t1", name: "get_garoon_events", input: { start_date: "2026-12-19", end_date: "2026-12-19" } }]);
  assert.equal(r.content.length, 3);
  assert.equal(r.stopReason, "tool_use");
  assert.match(C.parseReply({ stop_reason: "refusal", content: [] }).text, /お応えできかねます/);
});
test("buildRequest appends this turn's blocks after text history and sends tools", () => {
  const turn = [{ role: "user", content: "明日の予定は？" }, { role: "assistant", content: [{ type: "thinking", thinking: "", signature: "s" }, { type: "tool_use", id: "t1", name: "x", input: {} }] }];
  const b = JSON.parse(C.buildRequest("k", [{ role: "user", content: "やあ" }, { role: "assistant", content: "はい" }], "", new Date(), { tools: [{ name: "x" }], turn }).init.body);
  assert.equal(b.messages.length, 4);
  assert.deepEqual(b.messages[3], turn[1]);
  assert.deepEqual(b.tools, [{ name: "x" }]);
  assert.match(b.system, /Garoon/);
});
test("errorMessage for 401 and network", () => {
  assert.match(C.errorMessage(401), /APIキー/);
  assert.match(C.errorMessage(0), /接続/);
});
test("isEndCommand detects 終わり variants only as the whole utterance", () => {
  for (const t of ["終わり", "おわり", "終わり。", " 終了 ", "もう終わり", "終わりで", "おしまい", "ストップ"]) assert.ok(C.isEndCommand(t), t);
  for (const t of ["終わりの時間を教えて", "会議が終わったら教えて", "", "こんにちは"]) assert.ok(!C.isEndCommand(t), t);
});
