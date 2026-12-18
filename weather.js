// 今日の天気（Open-Meteo：登録不要・無料）。ブラウザとNodeの両方で動く
(function (root) {
  const forecastUrl = (lat, lon) => "https://api.open-meteo.com/v1/forecast?" + new URLSearchParams({
    latitude: String(lat), longitude: String(lon),
    daily: "weather_code,temperature_2m_max,temperature_2m_min", timezone: "auto", forecast_days: "1",
  });

  // WMO の天気コード → 日本語
  const CODES = [
    [[0], "快晴"], [[1], "晴れ"], [[2], "晴れ時々曇り"], [[3], "曇り"], [[45, 48], "霧"],
    [[51, 53, 55, 56, 57], "霧雨"], [[61], "小雨"], [[63], "雨"], [[65], "大雨"], [[66, 67], "みぞれ"],
    [[71], "小雪"], [[73], "雪"], [[75], "大雪"], [[77], "あられ"],
    [[80, 81], "にわか雨"], [[82], "激しいにわか雨"], [[85, 86], "にわか雪"], [[95], "雷雨"], [[96, 99], "雷雨（ひょう）"],
  ];
  function describe(code) { const hit = CODES.find(([cs]) => cs.includes(Number(code))); return hit ? hit[1] : "—"; }

  function parseForecast(json) {
    const d = json && json.daily;
    if (!d || !d.weather_code || !d.weather_code.length) return null;
    return { max: Math.round(d.temperature_2m_max[0]), min: Math.round(d.temperature_2m_min[0]), text: describe(d.weather_code[0]) };
  }
  const label = (f) => `${f.max}° / ${f.min}°　${f.text}`;

  const api = { forecastUrl, describe, parseForecast, label };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.Weather = api;
})(typeof window !== "undefined" ? window : globalThis);
