// test/forecast-no-null-percent.test.js — with a balance near zero the API answers
// changePercent: null, and the page printed "(null%)" next to the change.
const fs = require('fs');
const path = require('path');

function render(changePercent) {
  const box = { innerHTML: '' };
  const src = fs.readFileSync(path.join(__dirname, '../public/js/forecast.js'), 'utf8');
  const doc = { getElementById: () => box, querySelector: () => box, querySelectorAll: () => [], addEventListener() {} };
  const mod = new Function('window', 'document', 't', 'UI', 'localStorage', `${src}\nreturn ForecastModule;`)(
    { UI: { actions() {} } }, doc, (k) => k, { actions() {}, money: String, missingRatesNote: () => '' }, { getItem: () => '' }
  );
  mod.fmt = String;
  mod.forecast = { summary: { currentBalance: 0, projectedBalance: 120, change: 120, changePercent, lowestPoint: 0, avgDailyExpense: 1, avgDailyIncome: 5 }, forecast: [] };
  mod.renderForecast();
  return box.innerHTML;
}

test('no percent when the starting balance is about zero', () => {
  expect(render(null)).toContain('+120</span>');
  expect(render(null)).not.toMatch(/null|undefined%/);
});
test('percent stays when the API sends one, zero included', () => {
  expect(render(12)).toContain('+120 (12%)</span>');
  expect(render(0)).toContain('+120 (0%)</span>');
});
