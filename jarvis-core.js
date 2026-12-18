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
      "ボスの予定はGaroonにあります。予定・空き時間を聞かれたら get_garoon_events で調べてから答えてください。推測で答えてはいけません。",
      "予定の登録・変更・削除は propose_ で始まるツールで確認カードを出します。変更・削除の前には必ず get_garoon_events で対象の予定を探し、その id を使ってください。候補が複数あればどれかボスに尋ねてください。",
      "確認カードを出しただけではまだ反映されていません。「登録しました」などと言わず、「こちらでよろしいですか」と短く確認してください。",
      "「明日」「来週の火曜」などは現在の日時を基準に具体的な日付に直し、終了時刻の指定がなければ空文字にしてください。",
      "ほかの参加者がいる予定・繰り返し予定・終日予定・施設予約は変更・削除できません。その場合はGaroonで直接操作するようお伝えください。",
      "会話履歴の［ ］内はアプリが自動で記録したメモです。あなたは［ ］を書かず、必要なら毎回ツールを使ってください。",
      `現在の日時: ${when}`,
    ].join("\n");
  }

  function trimHistory(history, max = MAX_HISTORY) {
    let h = history.slice(-max);
    while (h.length && h[0].role !== "user") h = h.slice(1); // 先頭は必ずuser
    return h;
  }

  // history: 過去の会話（テキストのみ）。turn: このターン内のツールのやりとり（content配列のまま追記していく）
  function buildRequest(apiKey, history, name, now, { tools = [], turn = [] } = {}) {
    const body = {
      model: MODEL,
      max_tokens: 16000,
      output_config: { effort: "low" },
      fallbacks: "default",
      system: buildSystemPrompt(name, now),
      // 過去のターンはテキストだけ送る（thinkingブロックは送り返さない）。今のターンは届いたまま送り返す
      messages: [...trimHistory(history).map((m) => ({ role: m.role, content: m.content })), ...turn],
    };
    if (tools.length) body.tools = tools;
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
        body: JSON.stringify(body),
      },
    };
  }

  // 返事を { text, toolUses, content, stopReason } に分解する
  function parseReply(json) {
    const stopReason = json && json.stop_reason;
    if (stopReason === "refusal") {
      return { text: "申し訳ありません、ボス。そのご依頼にはお応えできかねます。", toolUses: [], content: [], stopReason };
    }
    const content = (json && json.content) || [];
    const toolUses = content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, input: b.input || {} }));
    const text = content.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
    return { text, toolUses, content, stopReason };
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

  const api = { MODEL, MAX_HISTORY, isEndCommand, buildSystemPrompt, trimHistory, buildRequest, parseReply, errorMessage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JarvisCore = api;
})(typeof window !== "undefined" ? window : globalThis);
