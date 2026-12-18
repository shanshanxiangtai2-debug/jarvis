// 純粋ロジック（ブラウザとNodeの両方で使う）
(function (root) {
  const MODEL = "claude-opus-5-5";
  const MAX_HISTORY = 40;

  function buildSystemPrompt(name, now) {
    const d = now instanceof Date ? now : new Date();
    const when = d.toLocaleString("ja-JP", { dateStyle: "full", timeStyle: "short" });
    return [
      "あなたは「ジャービス」。主人に仕える、有能で丁寧な、少しウィットのあるAI執事です。",
      `主人のことは「${name || "ボス"}」と呼んでください。`,
      "返答は音声で読み上げられます。短く自然な話し言葉の日本語で、普段は1〜3文で答えてください。",
      "箇条書き・表・マークダウン記号・絵文字・URLは使わないでください。",
      "予定の登録を頼まれたら add_calendar_event、予定の確認を頼まれたら check_calendar ツールを必ず使ってください。",
      "「明日」「来週の火曜」などは現在の日時を基準に具体的な日付に直し、終了時刻の指定がなければ開始の1時間後にしてください。",
      "ツールを使うときは「こちらでよろしいですか」のような短い一言だけ添えてください。登録できたとは言わないでください（ボスが確認ボタンを押して登録します）。",
      "予定の変更・削除・終日予定にはまだ対応していないので、頼まれたらそう伝えてください。",
      "会話履歴の［ ］内はアプリが自動で記録したメモです。あなたは［ ］を書かず、必要なら毎回ツールを使ってください。",
      `現在の日時: ${when}`,
    ].join("\n");
  }

  const TOOLS = [
    {
      name: "add_calendar_event",
      description: "iPadのカレンダーに予定を1件登録する確認を出す。ボスが確認ボタンを押すと登録される。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["title", "start", "end", "location"],
        properties: {
          title: { type: "string", description: "予定の件名（例: 歯医者）" },
          start: { type: "string", description: "開始日時。形式 YYYY-MM-DDTHH:MM（例: 2026-12-19T15:00）" },
          end: { type: "string", description: "終了日時。形式 YYYY-MM-DDTHH:MM。指定がなければ開始の1時間後" },
          location: { type: "string", description: "場所。なければ空文字" },
        },
      },
    },
    {
      name: "check_calendar",
      description: "指定した日の予定をiPadのカレンダーから読み上げる。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["date"],
        properties: { date: { type: "string", description: "確認する日。形式 YYYY-MM-DD" } },
      },
    },
  ];

  // ---- 日時ヘルパー（すべて端末のローカル時刻として扱う） ----
  const pad = (n) => String(n).padStart(2, "0");
  function parseLocal(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(String(s || "").trim());
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    return d.getMonth() === +m[2] - 1 ? d : null; // 2月30日などを弾く
  }
  const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const toSlash = (d) => `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const WD = "日月火水木金土";
  const dayJa = (d) => `${d.getMonth() + 1}月${d.getDate()}日(${WD[d.getDay()]})`;
  const timeJa = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;

  function normalizeEvent(input) {
    const start = parseLocal(input && input.start);
    const title = String((input && input.title) || "").trim();
    if (!start || !title || !/T/.test(input.start)) return null;
    let end = parseLocal(input.end);
    if (!end || !/T/.test(input.end) || end <= start) end = new Date(start.getTime() + 60 * 60000);
    return { type: "add", title, start: toIso(start), end: toIso(end), location: String(input.location || "").trim() };
  }

  function formatEventJa(ev) {
    const s = parseLocal(ev.start), e = parseLocal(ev.end);
    const same = s.toDateString() === e.toDateString();
    return `${dayJa(s)} ${timeJa(s)}〜${same ? "" : dayJa(e) + " "}${timeJa(e)}`;
  }
  const formatDateJa = (date) => dayJa(parseLocal(date));

  const shortcutUrl = (name, text) =>
    `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(text)}`;
  function addEventUrl(ev) {
    return shortcutUrl("ジャービス予定追加", JSON.stringify({
      title: ev.title, start: toSlash(parseLocal(ev.start)), end: toSlash(parseLocal(ev.end)), location: ev.location || "",
    }));
  }
  const checkCalendarUrl = (date) => shortcutUrl("ジャービス予定確認", toSlash(parseLocal(date)).slice(0, 10));

  function trimHistory(history, max = MAX_HISTORY) {
    let h = history.slice(-max);
    while (h.length && h[0].role !== "user") h = h.slice(1); // 先頭は必ずuser
    return h;
  }

  function buildRequest(apiKey, history, name, now) {
    return {
      url: "https://api.anthropic.com/v1/messages",
      init: {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": apiKey,
          "anthropic-version": "2026-10-21",
          "anthropic-beta": "server-side-fallback-2026-07-01",
          "anthropic-dangerous-direct-browser-access": "true",
        },
        body: JSON.stringify({
          model: MODEL,
          max_tokens: 16000,
          output_config: { effort: "low" },
          fallbacks: "default",
          system: buildSystemPrompt(name, now),
          tools: TOOLS,
          // 履歴はテキストのみ保存・送信（thinkingブロックは送り返さない）
          messages: trimHistory(history).map((m) => ({ role: m.role, content: m.content })),
        }),
      },
    };
  }

  // 返事を { text, actions } に。tool_use はアプリ側の確認カード（actions）に変換する
  function parseReply(json) {
    if (json && json.stop_reason === "refusal") {
      return { text: "申し訳ありません、ボス。そのご依頼にはお応えできかねます。", actions: [] };
    }
    const blocks = (json && json.content) || [];
    const actions = [];
    let dropped = false;
    for (const b of blocks) {
      if (b.type !== "tool_use") continue;
      if (b.name === "add_calendar_event") {
        const ev = normalizeEvent(b.input);
        ev ? actions.push(ev) : (dropped = true);
      } else if (b.name === "check_calendar") {
        const d = parseLocal(b.input && b.input.date);
        d ? actions.push({ type: "check", date: toIso(d).slice(0, 10) }) : (dropped = true);
      }
    }
    let text = blocks.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    if (!text && actions.length) text = actions[0].type === "add" ? "こちらの内容でよろしいですか。" : "かしこまりました。下のボタンで予定をお読みします。";
    if (!text && dropped) text = "失礼しました、日時をうまく読み取れませんでした。もう一度おっしゃっていただけますか。";
    return { text: text || "……失礼しました、うまく言葉が出てきませんでした。", actions };
  }

  function errorMessage(status) {
    if (status === 401 || status === 403) return "APIキーが正しくないようです。設定（右上の歯車）からご確認ください。";
    if (status === 429) return "少々混み合っております。数秒おいてもう一度どうぞ。";
    if (status === 0) return "通信できませんでした。インターネット接続をご確認ください。";
    if (status >= 500) return "AIサーバー側で問題が起きているようです。少し待って再度お試しください。";
    return `エラーが発生しました（コード ${status}）。`;
  }

  // 「終わり」などの短い発話だけを終了の合図とみなす（文の一部なら会話を続ける）
  function isEndCommand(text) {
    const t = String(text || "").replace(/[\s。、.!！?？]/g, "");
    return /^(もう)?(終わり|おわり|終了|おしまい|ストップ)(です|だよ|で|にして|して)?$/.test(t);
  }

  const api = { MODEL, TOOLS, isEndCommand, formatEventJa, formatDateJa, addEventUrl, checkCalendarUrl, MAX_HISTORY, buildSystemPrompt, trimHistory, buildRequest, parseReply, errorMessage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JarvisCore = api;
})(typeof window !== "undefined" ? window : globalThis);
