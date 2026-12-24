// lib/chatSearch.js — the transactions a chat question is about (debt D6). The AI CFO chat got
// only a summary and the 15 newest rows, so an older purchase did not exist for it. Pure:
// words, amounts, months and years of the question against all the person's rows.
'use strict';

const STOP = new Set(('the and for what when where which who how much many did does was were have has had buy bought spend spent pay paid cost ' +
  'last this that month year week ago from with about your you can could tell show find all any total money purchase purchases transaction transactions expense expenses income ' +
  'когда где что как какой какая какие сколько купил купила купили покупал покупала покупки покупка потратил потратила потратили тратил платил платила заплатил заплатила стоил стоила стоило ' +
  'мой моя мои мне меня был была было были это этот эта эти если для или при про все всего деньги расходы траты расход доход доходы операции операция раз последний последняя прошлый прошлом месяц месяце год году неделя ' +
  'коли де що як який яка які скільки купив придбав придбала витратив витратила платив сплатив сплатила коштував коштувала мій моя мої мені був була було були цей ця ці для або про всі гроші витрати дохід останній минулому місяць місяці рік році').split(/\s+/));

const MONTHS = [
  ['january', 'jan', 'январ', 'січень', 'січні', 'січня'], ['february', 'feb', 'феврал', 'лютий', 'лютому', 'лютого'],
  ['march', 'mar', 'март', 'берез'], ['april', 'apr', 'апрел', 'квіт'], ['may', 'май', 'мае', 'мая', 'трав'],
  ['june', 'jun', 'июн', 'черв'], ['july', 'jul', 'июл', 'лип'], ['august', 'aug', 'август', 'серп'],
  ['september', 'sept', 'sep', 'сентябр', 'верес'], ['october', 'oct', 'октябр', 'жовт'],
  ['november', 'nov', 'ноябр', 'листопад'], ['december', 'dec', 'декабр', 'груд'],
];
// English names match whole words («mart» is not March); the Slavic ones are stems.
const monthOf = (w) => MONTHS.findIndex((names) => names.some((n) => (/^[a-z]+$/.test(n) || n.length <= 3 ? w === n : w.startsWith(n))));

const words = (text) => String(text || '').toLowerCase().replace(/ё/g, 'е').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

// Endings change («телевизор» / «телевизора», «headphones» / «headphone»): compare the beginning.
function stem(w) {
  if (/[а-яіїєґ]/.test(w)) return w.length >= 6 ? w.slice(0, -2) : w.length === 5 ? w.slice(0, -1) : w;
  return w.length >= 5 ? w.replace(/(es|s)$/, '') : w;
}

function parse(question) {
  const text = String(question || '');
  const amounts = [];
  const years = [];
  const bare = text.replace(/\d{1,3}(?:[ ,]\d{3})+(?:\.\d{1,2})?|\d+(?:[.,]\d{1,2})?/g, (m) => {
    const n = Number(m.replace(/[ ,](?=\d{3})/g, '').replace(',', '.'));
    if (/^20\d\d$/.test(m)) years.push(m);
    else if (n >= 5) amounts.push(n);
    return ' ';
  });
  const terms = [];
  const months = [];
  for (const w of words(bare)) {
    const m = monthOf(w);
    // «may» is a verb far more often than a month: only «in May» counts.
    if (m >= 0 && (w !== 'may' || /\bin may\b/i.test(text))) months.push(m + 1);
    else if (w.length >= 2 && !STOP.has(w) && (w.length >= 3 || /^(tv|pc)$/.test(w))) terms.push(stem(w));
  }
  return { terms: [...new Set(terms)], amounts, months, years };
}

// rows: { date, type, amount, currency, description, category, subcategory, supplier, note }, newest first.
function search(question, rows, limit = 30) {
  const q = parse(question);
  const when = (r) => (!q.months.length || q.months.includes(Number(String(r.date).slice(5, 7))))
    && (!q.years.length || q.years.includes(String(r.date).slice(0, 4)));
  const dated = q.months.length || q.years.length ? rows.filter(when) : rows;
  const scored = [];
  if (q.terms.length || q.amounts.length) {
    for (const r of dated) {
      const hay = words([r.description, r.supplier, r.category, r.subcategory, r.note].join(' '));
      let score = 0;
      for (const t of q.terms) if (hay.some((w) => (t.length >= 4 ? w.startsWith(t) : w === t))) score += 1;
      const abs = Math.abs(Number(r.amount));
      for (const a of q.amounts) if (Math.abs(abs - a) < (Number.isInteger(a) ? 1 : 0.005)) score += 1;
      if (score) scored.push({ r, score });
    }
  }
  let found;
  if (scored.length) {
    const best = Math.max(...scored.map((x) => x.score));
    found = scored.filter((x) => x.score === best).map((x) => x.r);
  } else if ((q.months.length || q.years.length) && dated.length) {
    found = dated; // «what did I spend in March»
  } else return null;
  const totals = {};
  for (const r of found) {
    const k = `${r.type === 'income' ? 'income' : 'expense'} ${r.currency || ''}`.trim();
    totals[k] = Math.round(((totals[k] || 0) + Math.abs(Number(r.amount) || 0)) * 100) / 100;
  }
  return { count: found.length, totals, rows: found.slice(0, limit) };
}

function toPrompt(result, searched) {
  if (!result) return '';
  const lines = [`=== TRANSACTIONS MATCHING THIS QUESTION (searched all ${searched} transactions of the user) ===`,
    `Matched: ${result.count}. Totals: ${Object.entries(result.totals).map(([k, v]) => `${k} ${v}`).join(', ')}.`
    + (result.count > result.rows.length ? ` The ${result.rows.length} newest are listed.` : '')];
  for (const t of result.rows) {
    lines.push(`- ${String(t.date).slice(0, 10)} ${t.type === 'income' ? '+' : '-'}${Math.abs(t.amount)} ${t.currency || ''} ${t.category || 'uncat'} "${t.description || ''}"${t.supplier ? ` (${t.supplier})` : ''}${t.note ? ` note: ${t.note}` : ''}`);
  }
  return lines.join('\n');
}

module.exports = { parse, search, toPrompt };
