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
      "ただし、ボスの発言に［画面のカレンダーに表示中の予定］が添えられていて、聞かれた日がその範囲内なら、ツールを使わずにその内容で答えてください（変更・削除の id もそこにあります）。範囲外の日は get_garoon_events で調べてください。",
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
  function buildRequest(apiKey, history, name, now, { tools = [], turn = [], stream = false } = {}) {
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
    if (stream) body.stream = true;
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

  // ---- ストリーミング（返事を少しずつ受け取る） ----
  // SSE のテキストを受け取り、完成したイベント（JSON）を返す
  function createSSEParser() {
    let buf = "";
    return {
      feed(chunk) {
        buf += String(chunk).replace(/\r\n/g, "\n");
        const out = [];
        let i;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i); buf = buf.slice(i + 2);
          const data = block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
          if (!data) continue;
          try { out.push(JSON.parse(data)); } catch {}
        }
        return out;
      },
    };
  }

  // イベントからメッセージ（content と stop_reason）を組み立てる。apply() は新しく届いた本文を返す
  function createMessageAccumulator() {
    const blocks = [], partial = {};
    let stopReason = null, stopDetails = null;
    return {
      apply(e) {
        switch (e.type) {
          case "content_block_start": {
            const b = { ...e.content_block };
            if (b.type === "tool_use") { b.input = {}; partial[e.index] = ""; }
            blocks[e.index] = b;
            return b.type === "text" && b.text ? b.text : "";
          }
          case "content_block_delta": {
            const b = blocks[e.index], d = e.delta || {};
            if (!b) return "";
            if (d.type === "text_delta") { b.text = (b.text || "") + d.text; return d.text; }
            if (d.type === "thinking_delta") b.thinking = (b.thinking || "") + d.thinking;
            else if (d.type === "signature_delta") b.signature = d.signature;
            else if (d.type === "input_json_delta") partial[e.index] += d.partial_json;
            return "";
          }
          case "content_block_stop": {
            const b = blocks[e.index];
            if (b && b.type === "tool_use") { try { b.input = partial[e.index] ? JSON.parse(partial[e.index]) : {}; } catch { b.input = {}; } }
            return "";
          }
          case "message_delta":
            if (e.delta && e.delta.stop_reason) stopReason = e.delta.stop_reason;
            if (e.delta && e.delta.stop_details) stopDetails = e.delta.stop_details;
            return "";
          case "error":
            throw new Error((e.error && (e.error.type + ": " + e.error.message)) || "stream error");
          default:
            return "";
        }
      },
      result() { return { content: blocks.filter(Boolean), stop_reason: stopReason, stop_details: stopDetails }; },
    };
  }

  // ツールの往復で返事を送り返すときの整形。途中で別モデルに切り替わった（fallback ブロックがある）場合、
  // それより前の thinking / tool_use などは送り返さない（本文テキストと fallback ブロックは残す）
  function echoContent(content) {
    let last = -1;
    content.forEach((b, i) => { if (b.type === "fallback") last = i; });
    if (last < 0) return content;
    return content.filter((b, i) => i >= last || b.type === "text" || b.type === "fallback");
  }

  // 読み上げ用に、届いた文章を文ごとに区切る。短すぎる文（「はい。」など）は前後とまとめる
  function createSentenceSplitter(minLen = 6) {
    let buf = "", pending = "";
    return {
      push(text) {
        buf += text;
        const out = [];
        let m;
        while ((m = /[。！？!?\n]/.exec(buf))) {
          const sent = buf.slice(0, m.index + 1).trim(); buf = buf.slice(m.index + 1);
          if (!sent) continue;
          if (sent.length < minLen) { if (out.length && !pending) out[out.length - 1] += sent; else pending += sent; continue; }
          out.push(pending + sent); pending = "";
        }
        return out;
      },
      flush() { const rest = (pending + buf).trim(); buf = pending = ""; return rest ? [rest] : []; },
    };
  }

  // 「終わり」などの短い発話だけを終了の合図とみなす（文の一部なら会話を続ける）
  function isEndCommand(text) {
    const t = String(text || "").replace(/[\s。、.!！?？]/g, "");
    return /^(もう)?(終わり|おわり|終了|おしまい|ストップ)(です|だよ|で|にして|して)?$/.test(t);
  }

  // 「新規入場を開いて」「グリーンサイト開いて」など：AIに聞かずにアプリ側で画面を開く
  function isOpenEntryCommand(text) {
    const t = String(text || "").replace(/[\s。、.!！?？]/g, "");
    if (t.length > 30) return false;
    if (!/(新規入場|しんきにゅうじょう|グリーンサイト|ぐりーんさいと)/.test(t)) return false;
    return /(開|ひら|見せ|みせ|表示|出し|だし|見たい|みたい|お願い|おねがい)/.test(t) || /^(新規入場|グリーンサイト)(画面|の画面)?$/.test(t);
  }

  const api = { MODEL, MAX_HISTORY, createSSEParser, createMessageAccumulator, echoContent, createSentenceSplitter, isEndCommand, isOpenEntryCommand, buildSystemPrompt, trimHistory, buildRequest, parseReply, errorMessage };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.JarvisCore = api;
})(typeof window !== "undefined" ? window : globalThis);
