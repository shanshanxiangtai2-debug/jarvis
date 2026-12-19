// 音符とスペクトラムを動かすリズム（オリジナルのパターン。実際の音は鳴らさない）。ブラウザとNodeの両方で動く
// 1小節 = 16分音符×16。x が鳴るところ。arp はシンセのアルペジオ（半音の高さ）で、スペクトラムの山の位置になる
(function (root) {
  const PATTERNS = {
    pop: { name: "エレクトロ・ポップ", bpm: 140,
      kick: "x...x...x...x...", snare: "....x.......x...", hat: "..x...x...x...x.",
      arp: [0, 7, 12, 7, 3, 7, 12, 15, 0, 7, 12, 7, 5, 9, 12, 17], note: "x...x.x...x...x." },
    fast: { name: "ハイテンポ", bpm: 172,
      kick: "x...x...x...x...", snare: "....x.......x.x.", hat: "x.xxx.xxx.xxx.xx",
      arp: [0, 12, 7, 12, 3, 12, 7, 12, 5, 12, 9, 12, 7, 14, 12, 19], note: "x.x.x.x.x.x.x.x." },
    mid: { name: "ミディアム", bpm: 116,
      kick: "x......xx.......", snare: "....x.......x...", hat: "..x...x...x...xx",
      arp: [0, 3, 7, 10, 12, 10, 7, 3, 0, 5, 9, 12, 14, 12, 9, 5], note: "x.....x...x....." },
  };
  const STEPS = 16;
  const stepMs = (bpm) => 60000 / bpm / 4;

  // 時刻 t(ms) における位置：何小節目の何ステップ目か、ステップ内の経過(0〜1)
  function position(t, bpm) {
    const s = t / stepMs(bpm), n = Math.floor(s);
    return { bar: Math.floor(n / STEPS), step: ((n % STEPS) + STEPS) % STEPS, phase: s - n, index: n };
  }
  // 直近に鳴った音からの減衰（鳴った直後が1、だんだん0へ）。何ステップ前まで遡るか max で決める
  function env(pattern, step, phase, decay, max = 4) {
    for (let back = 0; back <= max; back++) {
      if (pattern[(step - back + STEPS) % STEPS] === "x") return Math.exp(-(back + phase) * decay);
    }
    return 0;
  }
  // スペクトラムの各帯(bins本)の高さ 0〜1 を out に書き込む。low=キック、中ほど=スネアとアルペジオ、high=ハイハット
  function levels(t, p, out, bins = out.length) {
    const { step, phase } = position(t, p.bpm);
    const k = env(p.kick, step, phase, 1.6), sn = env(p.snare, step, phase, 1.3), h = env(p.hat, step, phase, 2.6, 2);
    const arpCenter = 0.3 + (p.arp[step] / 24) * 0.45, arpEnv = Math.exp(-phase * 1.2);
    for (let i = 0; i < bins; i++) {
      const x = i / (bins - 1);
      const kick = k * Math.max(0, 1 - x / 0.22);
      const snare = sn * 0.75 * Math.exp(-((x - 0.42) ** 2) / 0.02);
      const hat = h * 0.6 * Math.max(0, (x - 0.65) / 0.35);
      const arp = arpEnv * 0.8 * Math.exp(-((x - arpCenter) ** 2) / 0.004);
      out[i] = Math.min(1, Math.max(kick, snare, hat, arp));
    }
    return { step, phase };
  }
  const hasNote = (p, step) => p.note[step] === "x";

  const api = { PATTERNS, STEPS, stepMs, position, env, levels, hasNote };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Rhythm = api;
})(typeof window !== "undefined" ? window : globalThis);
