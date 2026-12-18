const test = require("node:test");
const assert = require("node:assert");
const W = require("../weather.js");

test("forecastUrl asks Open-Meteo for today's max/min and weather code", () => {
  const u = new URL(W.forecastUrl(35.68, 139.76));
  assert.equal(u.origin + u.pathname, "https://api.open-meteo.com/v1/forecast");
  assert.equal(u.searchParams.get("daily"), "weather_code,temperature_2m_max,temperature_2m_min");
  assert.equal(u.searchParams.get("timezone"), "auto");
  assert.equal(u.searchParams.get("forecast_days"), "1");
  assert.equal(u.searchParams.get("latitude"), "35.68");
});

test("describe maps WMO weather codes to Japanese", () => {
  assert.equal(W.describe(0), "快晴");
  assert.equal(W.describe(2), "晴れ時々曇り");
  assert.equal(W.describe(3), "曇り");
  assert.equal(W.describe(63), "雨");
  assert.equal(W.describe(73), "雪");
  assert.equal(W.describe(95), "雷雨");
  assert.equal(W.describe(12345), "—");
});

test("parseForecast rounds temperatures and formats the label", () => {
  const f = W.parseForecast({ daily: { weather_code: [61], temperature_2m_max: [12.6], temperature_2m_min: [3.2] } });
  assert.deepEqual(f, { max: 13, min: 3, text: "小雨" });
  assert.equal(W.label(f), "13° / 3°　小雨");
  assert.equal(W.parseForecast({}), null);
});
