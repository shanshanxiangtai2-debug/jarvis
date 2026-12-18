// Garoon（cybozu.com）スケジュール連携。中継サーバー経由で REST API /api/v1/schedule/events を使う。
// ブラウザとNodeの両方で動く（fetch を差し替えてテストできる）。
(function (root) {
  // ---- 日時ヘルパー（端末のローカル時刻で扱う） ----
  const pad = (n) => String(n).padStart(2, "0");
  function parseLocal(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(String(s || "").trim());
    if (!m) return null;
    const d = new Date(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0));
    return d.getMonth() === +m[2] - 1 && d.getDate() === +m[3] ? d : null; // 2月30日などを弾く
  }
  const isDateTime = (s) => /T/.test(String(s)) && !!parseLocal(s);
  const toIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const WD = "日月火水木金土";
  const dayJa = (d) => `${d.getMonth() + 1}月${d.getDate()}日(${WD[d.getDay()]})`;
  const timeJa = (d) => `${d.getHours()}:${pad(d.getMinutes())}`;

  function formatRangeJa(startIso, endIso) {
    const s = parseLocal(startIso), e = parseLocal(endIso);
    const same = s.toDateString() === e.toDateString();
    return `${dayJa(s)} ${timeJa(s)}〜${same ? "" : dayJa(e) + " "}${timeJa(e)}`;
  }

  // "2026-12-19T15:00" → "2026-12-19T15:00:00+09:00"（端末のタイムゾーンのオフセット付き）
  function rfc3339(localIso) {
    const d = parseLocal(localIso);
    const off = -d.getTimezoneOffset(), sign = off >= 0 ? "+" : "-", a = Math.abs(off);
    return `${toIso(d)}:00${sign}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
  }
  const tzName = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || "Asia/Tokyo"; } catch { return "Asia/Tokyo"; } };
  const fromGaroon = (dt) => toIso(new Date(dt));

  // 開始・終了を整える。終了なし／開始以前なら開始の1時間後
  function normalizeTimes(start, end) {
    if (!isDateTime(start)) return null;
    const s = parseLocal(start);
    let e = isDateTime(end) ? parseLocal(end) : null;
    if (!e || e <= s) e = new Date(s.getTime() + 60 * 60000);
    return { start: toIso(s), end: toIso(e) };
  }

  // ---- 週カレンダー表示用 ----
  const ymd = (d) => toIso(d).slice(0, 10);
  function addDays(date, n) { const d = parseLocal(date); return ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); }

  // summarize() 済みの予定を、startDate から7日分の列に振り分ける
  function weekColumns(events, startDate, now = new Date()) {
    const cols = [];
    for (let i = 0; i < 7; i++) {
      const date = addDays(startDate, i), d0 = parseLocal(date), d1 = parseLocal(addDays(date, 1));
      const items = [];
      for (const ev of events) {
        const s = parseLocal(ev.start), e = parseLocal(ev.end) || s;
        if (!s) continue;
        const inDay = s < d1 && (e > d0 || s >= d0); // 終了時刻なし（開始のみ）の予定も開始日に出す
        if (!inDay) continue;
        const time = ev.allDay ? "終日" : s >= d0 ? timeJa(s) : `〜${timeJa(e)}`;
        items.push({ id: ev.id, time, title: ev.title, sort: ev.allDay ? -1 : Math.max(s, d0) });
      }
      items.sort((a, b) => a.sort - b.sort);
      cols.push({ date, label: `${d0.getMonth() + 1}/${d0.getDate()}(${WD[d0.getDay()]})`, dow: d0.getDay(),
        isToday: ymd(now) === date, items: items.map(({ id, time, title }) => ({ id, time, title })) });
    }
    return cols;
  }

  // ---- 今日の概要（画面上部のパネル用）：今日の件数と、次に始まる予定 ----
  function todayBrief(events, now = new Date()) {
    const d0 = parseLocal(ymd(now)), d1 = parseLocal(addDays(ymd(now), 1));
    let count = 0, next = null;
    for (const ev of events) {
      const s = parseLocal(ev.start), e = parseLocal(ev.end) || s;
      if (!s || !(s < d1 && (e > d0 || s >= d0))) continue;
      count++;
      if (!ev.allDay && s > now && (!next || s < next.s)) next = { s, ev };
    }
    return { count, next: next && { id: next.ev.id, title: next.ev.title, time: timeJa(next.s), minutes: Math.round((next.s - now) / 60000) } };
  }

  // ---- 予定の詳細表示用 ----
  const GAROON_WEB = "https://nkd.cybozu.com/g";
  function detailOf(ev, login) {
    const s = summarize(ev, login);
    let when;
    if (s.allDay) {
      const a = parseLocal(s.start), b = parseLocal(s.end) || a;
      when = (a.toDateString() === b.toDateString() ? dayJa(a) : `${dayJa(a)}〜${dayJa(b)}`) + " 終日";
    } else when = s.end && s.end !== s.start ? formatRangeJa(s.start, s.end) : `${dayJa(parseLocal(s.start))} ${timeJa(parseLocal(s.start))}`;
    return {
      title: s.title, when, menu: s.menu, notes: ev.notes || "",
      attendees: s.attendees, facilities: (ev.facilities || []).map((f) => f.name).filter(Boolean),
      repeating: s.repeating,
      editable: s.editable ? "ジャービスから変更・削除できます" : `ジャービスからは変更できません（${s.notEditableReason.replace(/ため$/, "")}）`,
      url: `${GAROON_WEB}/schedule/view.csp?event=${encodeURIComponent(s.id)}`,
    };
  }

  // ---- 予定の判定と要約 ----
  // 自分だけの通常予定（繰り返し・終日・施設・他の参加者なし）だけ編集してよい
  function editBlocker(ev, login) {
    if (ev.eventType === "REPEATING") return "繰り返し予定のため";
    if (ev.eventType !== "REGULAR") return "通常の予定ではないため";
    if (ev.isAllDay) return "終日予定のため";
    if ((ev.facilities || []).length) return "施設予約を含むため";
    const others = (ev.attendees || []).filter((a) => !(a.type === "USER" && a.code === login));
    if (others.length) return "ほかの参加者がいるため";
    return "";
  }

  function summarize(ev, login) {
    const blocker = editBlocker(ev, login);
    return {
      id: String(ev.id),
      title: ev.subject || "（件名なし）",
      menu: ev.eventMenu || "",
      start: ev.start ? fromGaroon(ev.start.dateTime) : "",
      end: ev.end ? fromGaroon(ev.end.dateTime) : "",
      allDay: !!ev.isAllDay,
      repeating: ev.eventType === "REPEATING",
      attendees: (ev.attendees || []).map((a) => a.name).filter(Boolean),
      editable: !blocker,
      ...(blocker ? { notEditableReason: blocker } : {}),
    };
  }

  // ---- リクエスト本文 ----
  const dt = (iso) => ({ dateTime: rfc3339(iso), timeZone: tzName() });
  function buildAddBody({ title, start, end, notes }, login) {
    return {
      eventType: "REGULAR", subject: title, notes: notes || "",
      start: dt(start), end: dt(end), isAllDay: false, isStartOnly: false,
      attendees: [{ type: "USER", code: login }],
    };
  }
  function buildPatchBody(before, after) {
    const body = {};
    if (after.title !== before.title) body.subject = after.title;
    if (after.start !== before.start || after.end !== before.end) { body.start = dt(after.start); body.end = dt(after.end); }
    return body;
  }

  // ---- 通信 ----
  function b64utf8(s) {
    const bytes = new TextEncoder().encode(s); let bin = "";
    bytes.forEach((b) => (bin += String.fromCharCode(b)));
    return btoa(bin);
  }

  function errorText(status, json) {
    if (status === 401) return "GaroonのログインIDかパスワードが違うようです。設定をご確認ください。";
    if (status === 403) return "Garoonへのアクセスが許可されませんでした（権限や接続制限の可能性があります）。";
    if (status === 404) return "Garoonで該当する予定が見つかりませんでした。";
    if (status === 0) return "中継サーバーに接続できませんでした。設定のURLと通信状態をご確認ください。";
    const msg = json && (json.message || (json.error && json.error.message));
    return `Garoonでエラーが発生しました（${status}${msg ? "：" + msg : ""}）。`;
  }

  class GaroonError extends Error { constructor(status, json) { super(errorText(status, json)); this.status = status; } }

  function makeClient({ relay, login, password, fetch: f }) {
    const doFetch = f || ((...a) => fetch(...a));
    const base = String(relay || "").replace(/\/+$/, "") + "/api/v1/schedule/events";
    async function call(method, path, { query, body } = {}) {
      const url = base + path + (query ? "?" + new URLSearchParams(query) : "");
      const headers = { "X-Cybozu-Authorization": b64utf8(`${login}:${password}`) };
      if (body) headers["Content-Type"] = "application/json";
      let res;
      try { res = await doFetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined }); }
      catch { throw new GaroonError(0); }
      const text = await res.text();
      let json = null; try { json = text ? JSON.parse(text) : null; } catch {}
      if (!res.ok) throw new GaroonError(res.status, json);
      return json;
    }
    return {
      async list(startDate, endDate) {
        const s = parseLocal(startDate), e = parseLocal(endDate);
        const endNext = new Date(e.getFullYear(), e.getMonth(), e.getDate() + 1);
        const events = [];
        for (let offset = 0, page = 0; page < 5; page++, offset += 100) {
          const r = await call("GET", "", { query: {
            rangeStart: rfc3339(toIso(s)), rangeEnd: rfc3339(toIso(endNext)),
            orderBy: "start asc", limit: "100", offset: String(offset),
          } });
          events.push(...(r.events || []));
          if (!r.hasNext) break;
        }
        return events;
      },
      get: (id) => call("GET", "/" + encodeURIComponent(id)),
      add: (body) => call("POST", "", { body }),
      update: (id, body) => call("PATCH", "/" + encodeURIComponent(id), { body }),
      remove: (id) => call("DELETE", "/" + encodeURIComponent(id)),
    };
  }

  // ---- Claude に渡すツール ----
  const TOOLS = [
    {
      name: "get_garoon_events",
      description: "Garoonからボスの予定を取得する。予定を聞かれたとき、空き時間を探すとき、変更・削除の対象を探すときに使う。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["start_date", "end_date"],
        properties: {
          start_date: { type: "string", description: "取得する最初の日。形式 YYYY-MM-DD" },
          end_date: { type: "string", description: "取得する最後の日（この日を含む）。形式 YYYY-MM-DD。最大31日間" },
        },
      },
    },
    {
      name: "propose_add_garoon_event",
      description: "Garoonに予定を1件登録する確認カードを出す。ボスがボタンを押したときだけ登録される。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["title", "start", "end", "notes"],
        properties: {
          title: { type: "string", description: "件名（例: 資料作成）" },
          start: { type: "string", description: "開始日時。形式 YYYY-MM-DDTHH:MM" },
          end: { type: "string", description: "終了日時。形式 YYYY-MM-DDTHH:MM。指定がなければ空文字（開始の1時間後になる）" },
          notes: { type: "string", description: "メモ。なければ空文字" },
        },
      },
    },
    {
      name: "propose_update_garoon_event",
      description: "Garoonの既存の予定を変更する確認カードを出す。event_id は get_garoon_events の結果の id。ボスがボタンを押したときだけ変更される。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["event_id", "title", "start", "end"],
        properties: {
          event_id: { type: "string", description: "変更する予定の id" },
          title: { type: "string", description: "新しい件名。変えないなら空文字" },
          start: { type: "string", description: "新しい開始日時 YYYY-MM-DDTHH:MM。変えないなら空文字" },
          end: { type: "string", description: "新しい終了日時 YYYY-MM-DDTHH:MM。開始だけ変えて長さを保つなら空文字" },
        },
      },
    },
    {
      name: "propose_delete_garoon_event",
      description: "Garoonの既存の予定を削除する確認カードを出す。event_id は get_garoon_events の結果の id。ボスがボタンを押したときだけ削除される。",
      strict: true,
      input_schema: {
        type: "object", additionalProperties: false, required: ["event_id"],
        properties: { event_id: { type: "string", description: "削除する予定の id" } },
      },
    },
  ];

  const CARD_SHOWN = "確認カードを画面に表示しました。まだ反映されていません。ボスがボタンを押すと反映されます。「こちらでよろしいですか」と短く確認してください。";

  // ツール呼び出しを処理して { result, isError, card } を返す
  async function handleTool(name, input, client, login) {
    try {
      if (name === "get_garoon_events") {
        const s = parseLocal(input.start_date), e = parseLocal(input.end_date);
        if (!s || !e || e < s) return { result: "日付の形式が正しくありません（YYYY-MM-DD）。", isError: true };
        if ((e - s) / 86400000 > 31) return { result: "一度に取得できるのは31日間までです。期間を分けてください。", isError: true };
        const events = await client.list(input.start_date, input.end_date);
        return { result: JSON.stringify({ events: events.map((ev) => summarize(ev, login)) }) };
      }
      if (name === "propose_add_garoon_event") {
        const title = String(input.title || "").trim();
        const t = normalizeTimes(input.start, input.end);
        if (!title || !t) return { result: "件名か開始日時が正しくありません（YYYY-MM-DDTHH:MM）。", isError: true };
        return { result: CARD_SHOWN, card: { kind: "add", title, ...t, notes: String(input.notes || "").trim() } };
      }
      if (name === "propose_update_garoon_event" || name === "propose_delete_garoon_event") {
        const ev = await client.get(input.event_id);
        const before = summarize(ev, login);
        if (!before.editable) return { result: `この予定は${before.notEditableReason}、ジャービスからは変更・削除できません。Garoonで直接操作するようボスにお伝えください。`, isError: true };
        if (name === "propose_delete_garoon_event") return { result: CARD_SHOWN, card: { kind: "delete", id: before.id, before } };
        const title = String(input.title || "").trim() || before.title;
        let start = before.start, end = before.end;
        if (input.start) {
          if (!isDateTime(input.start)) return { result: "開始日時の形式が正しくありません（YYYY-MM-DDTHH:MM）。", isError: true };
          start = toIso(parseLocal(input.start));
          end = input.end ? input.end : toIso(new Date(parseLocal(start).getTime() + (parseLocal(before.end) - parseLocal(before.start))));
        } else if (input.end) end = input.end;
        const t = normalizeTimes(start, end);
        if (!t) return { result: "日時が正しくありません。", isError: true };
        const after = { ...before, title, ...t };
        if (!Object.keys(buildPatchBody(before, after)).length) return { result: "変更点がありません。何を変えるかボスに確認してください。", isError: true };
        return { result: CARD_SHOWN, card: { kind: "update", id: before.id, before, after } };
      }
      return { result: "不明なツールです。", isError: true };
    } catch (e) {
      return { result: e instanceof GaroonError ? e.message : "予期しないエラー: " + e.message, isError: true };
    }
  }

  // 確認カードのボタンが押されたときに実際に反映する
  async function applyCard(card, client, login) {
    if (card.kind === "add") return client.add(buildAddBody(card, login));
    if (card.kind === "update") return client.update(card.id, buildPatchBody(card.before, card.after));
    if (card.kind === "delete") return client.remove(card.id);
    throw new Error("unknown card");
  }

  const api = { TOOLS, CARD_SHOWN, parseLocal, normalizeTimes, formatRangeJa, rfc3339, summarize, editBlocker,
    buildAddBody, buildPatchBody, weekColumns, todayBrief, addDays, ymd, detailOf, makeClient, handleTool, applyCard, GaroonError, b64utf8, dayJa };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Garoon = api;
})(typeof window !== "undefined" ? window : globalThis);
