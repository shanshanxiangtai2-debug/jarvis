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

// ---- ストリーミング ----
const sse = (events) => events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");

test("SSE parser handles events split across chunks", () => {
  const p = C.createSSEParser();
  const text = sse([{ type: "ping" }, { type: "message_stop" }]);
  const out = [...p.feed(text.slice(0, 7)), ...p.feed(text.slice(7, 30)), ...p.feed(text.slice(30))];
  assert.deepEqual(out.map((e) => e.type), ["ping", "message_stop"]);
});

test("accumulator rebuilds text, thinking+signature and tool_use blocks, and reports text deltas", () => {
  const a = C.createMessageAccumulator();
  const deltas = [];
  for (const e of [
    { type: "message_start", message: { content: [] } },
    { type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "SIG" } },
    { type: "content_block_stop", index: 0 },
    { type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "お調べ" } },
    { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "します。" } },
    { type: "content_block_stop", index: 1 },
    { type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "t1", name: "get_garoon_events", input: {} } },
    { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"start_date":"2026-' } },
    { type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '12-19","end_date":"2026-12-19"}' } },
    { type: "content_block_stop", index: 2 },
    { type: "message_delta", delta: { stop_reason: "tool_use" } },
    { type: "message_stop" },
  ]) { const d = a.apply(e); if (d) deltas.push(d); }
  assert.deepEqual(deltas, ["お調べ", "します。"]);
  const m = a.result();
  assert.equal(m.stop_reason, "tool_use");
  assert.deepEqual(m.content, [
    { type: "thinking", thinking: "", signature: "SIG" },
    { type: "text", text: "お調べします。" },
    { type: "tool_use", id: "t1", name: "get_garoon_events", input: { start_date: "2026-12-19", end_date: "2026-12-19" } },
  ]);
  assert.equal(C.parseReply(m).toolUses[0].input.end_date, "2026-12-19");
});

test("accumulator throws on a stream error event", () => {
  const a = C.createMessageAccumulator();
  assert.throws(() => a.apply({ type: "error", error: { type: "overloaded_error", message: "x" } }), /overloaded/);
});

test("echoContent drops thinking/tool_use before the last fallback block, keeps text and the block", () => {
  const content = [
    { type: "thinking", thinking: "", signature: "a" }, { type: "text", text: "途中" }, { type: "tool_use", id: "x", name: "n", input: {} },
    { type: "fallback", model: "m" },
    { type: "thinking", thinking: "", signature: "b" }, { type: "tool_use", id: "y", name: "n", input: {} },
  ];
  assert.deepEqual(C.echoContent(content).map((b) => b.type + (b.signature || b.id || "")), ["text", "fallback", "thinkingb", "tool_usey"]);
  const plain = [{ type: "thinking", thinking: "", signature: "a" }, { type: "text", text: "a" }];
  assert.deepEqual(C.echoContent(plain), plain);
});

test("sentence splitter emits whole sentences and merges very short ones", () => {
  const s = C.createSentenceSplitter();
  const out = [];
  for (const piece of ["かしこまり", "ました。本日は10時から定例、", "14時から来客です。はい。", "では"]) out.push(...s.push(piece));
  out.push(...s.flush());
  assert.deepEqual(out, ["かしこまりました。", "本日は10時から定例、14時から来客です。はい。", "では"]);
});

test("buildRequest can stream", () => {
  assert.equal(JSON.parse(C.buildRequest("k", [], "", new Date(), { stream: true }).init.body).stream, true);
  assert.equal(JSON.parse(C.buildRequest("k", [], "", new Date()).init.body).stream, undefined);
});

test("isOpenEntryCommand detects requests to open the 新規入場 screen", () => {
  for (const t of ["新規入場を開いて", "新規入場開いて。", "新規入場の画面を見せて", "グリーンサイト開いて", "新規入場", "しんきにゅうじょう開いて", "新規入場をお願い"])
    assert.ok(C.isOpenEntryCommand(t), t);
  for (const t of ["今日の予定は？", "新規入場の書類って何が必要か教えてくれる？例えば健康診断とか資格とかいろいろあるよね", "開いて", "明日の新規入場者は何人？"])
    assert.ok(!C.isOpenEntryCommand(t), t);
});
