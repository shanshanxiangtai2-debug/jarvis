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
      `現在の日時: ${when}`,
    ].join("\n");
  }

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
          // 履歴はテキストのみ保存・送信（thinkingブロックは送り返さない）
          messages: trimHistory(history).map((m) => ({ role: m.role, content: m.content })),
        }),
      },
    };
  }

  function parseReply(json) {
    if (json && json.stop_reason === "refusal") {
      return "申し訳ありません、ボス。そのご依頼にはお応えできかねます。";
    }
    const text = ((json && json.content) || [])
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("")
      .trim();
    return text || "……失礼しました、うまく言葉が出てきませんでした。";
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

  const api = { MODEL, isEndCommand, MAX_HISTORY, buildSystemPrompt, trimHistory, buildRequest, parseReply, errorMessage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JarvisCore = api;
})(typeof window !== "undefined" ? window : globalThis);
