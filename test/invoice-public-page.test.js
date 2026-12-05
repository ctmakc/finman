// test/invoice-public-page.test.js — the client's page of one published invoice (/i/<token>):
// escaping, paid/void/overdue states, the pay block, card fee note, sticky bar, noindex, language.
const { invoicePage, messagePage, langOf, T } = require('../services/invoice/publicPage');

const URLS = { pdfUrl: '/i/tok123/pdf', signupUrl: '/signup?ref=invoice' };

function makeP(over = {}) {
  const view = {
    number: 'INV-0042',
    seller_name: 'Acme Studio',
    client_name: 'Bob Client',
    client_details: '1 Main St\nOttawa ON',
    currency: 'cad',
    issue_date: '2026-11-13',
    due_date: '2026-12-13',
    items: [{ description: 'Design work', detail: 'Logo + cards', qty: 2, price_cents: 50000, amount_cents: 100000 }],
    subtotal_cents: 100000,
    tax_rate: 13,
    tax_label: 'HST',
    tax_cents: 13000,
    total_cents: 113000,
    data: { seller: { lines: ['10 King St', 'Toronto'] } },
    terms: null,
    notes: null,
    logo: null,
    ...(over.view || {}),
  };
  return {
    token: 'tok123',
    status: 'sent',
    balance_cents: 113000,
    paid_cents: 0,
    ...over,
    view,
    pay: {
      card_url: null, paypal_url: null, card_total_cents: 113000, fee_cents: 0, fee_pct: 0,
      etransfer: null, reference: 'INV-0042', bank: null,
      ...(over.pay || {}),
    },
  };
}
const page = (over, lang = 'en') => invoicePage(lang, makeP(over), URLS);
const payBlockOf = (html) => {
  const m = /<section class="ip-plate ip-pay" id="pay">[\s\S]*?<\/section>/.exec(html);
  return m ? m[0] : null;
};

describe('langOf', () => {
  test.each([
    ['ru-RU,ru;q=0.9,en;q=0.8', 'ru'],
    ['uk-UA', 'uk'],
    ['de-DE,uk;q=0.7,en;q=0.5', 'uk'], // first supported language wins
    ['EN-gb', 'en'],
    ['en-US,ru;q=0.5', 'en'],
    ['fr-FR,de', 'en'],
    ['', 'en'],
  ])('%p -> %s', (header, lang) => {
    expect(langOf({ headers: { 'accept-language': header } })).toBe(lang);
  });

  test('no request / no headers -> en', () => {
    expect(langOf(null)).toBe('en');
    expect(langOf({})).toBe('en');
    expect(langOf({ headers: {} })).toBe('en');
  });
});

describe('invoicePage: document', () => {
  test('is never indexed and leaks no referrer', () => {
    const html = page();
    expect(html).toMatch(/<meta name="robots" content="noindex, nofollow">/);
    expect(html).toMatch(/<meta name="referrer" content="no-referrer">/);
    expect(html).toMatch(/^<!doctype html>\n<html lang="en">/);
  });

  test('title carries the number and the seller; amount due is the balance', () => {
    const html = page();
    expect(html).toContain('<title>Invoice INV-0042 · Acme Studio</title>');
    expect(html).toContain('<h1>Invoice INV-0042</h1>');
    expect(html).toContain('<p class="ip-amount">1,130.00 <span>CAD</span></p>');
    expect(html).toContain('Due Dec 13, 2026');
    expect(html).toContain('<span class="ip-k">Issued</span> Nov 13, 2026');
  });

  test('items, subtotal, tax line "HST 13%" and total', () => {
    const html = page();
    expect(html).toContain('<b>Design work</b><small>Logo + cards</small>');
    expect(html).toContain('<td class="ip-num">2</td><td class="ip-num">500.00</td>');
    expect(html).toMatch(/<th colspan="3">Subtotal<\/th><td class="ip-num">1,000.00<\/td>/);
    expect(html).toMatch(/<th colspan="3">HST 13%<\/th><td class="ip-num">130.00<\/td>/);
    expect(html).toMatch(/<th colspan="3">Total<\/th><td class="ip-num">1,130.00 CAD<\/td>/);
  });

  test('a tax label that already has a % is kept as written; no rate -> no subtotal/tax rows', () => {
    expect(page({ view: { tax_label: 'GST 5%', tax_rate: 5 } })).toContain('<th colspan="3">GST 5%</th>');
    const noTax = page({ view: { tax_rate: null, tax_label: null } });
    expect(noTax).not.toContain('Subtotal');
    expect(noTax).not.toMatch(/HST|Tax/);
  });

  test('item amount falls back to qty × price when amount_cents is missing', () => {
    const html = page({ view: { items: [{ description: 'Hours', qty: 1.5, price_cents: 8000 }] } });
    expect(html).toContain('<td class="ip-num">1.5</td><td class="ip-num">80.00</td>\n      <td class="ip-num">120.00</td>');
  });

  test('partial payment shows "Paid so far"; terms get the invoice number', () => {
    const html = page({ paid_cents: 30000, balance_cents: 83000, view: { terms: 'Pay **{number}** within 30 days' } });
    expect(html).toContain('Paid so far: 300.00 CAD');
    expect(html).toContain('<p class="ip-amount">830.00 <span>CAD</span></p>');
    expect(html).toContain('Pay INV-0042 within 30 days'); // ** markers stripped
  });

  test('logo is served next to the PDF; footer links to signup', () => {
    const html = page({ view: { logo: 'x.png' } });
    expect(html).toContain('<img class="ip-logo" src="/i/tok123/logo" alt="Acme Studio">');
    expect(html).toContain('<a href="/signup?ref=invoice" rel="noopener">Make your own invoices</a>');
    expect(html).toContain('href="/i/tok123/pdf?download=1"');
  });
});

describe('invoicePage: escaping of issuer and client text', () => {
  const XSS = '<img src=x onerror=alert(1)>';
  const html = page({
    token: '"><script>t()</script>',
    view: {
      number: '<b>N</b>',
      seller_name: `Evil & Co ${XSS}`,
      client_name: `Client ${XSS}`,
      client_details: `line1\n<script>alert("d")</script>`,
      items: [{ description: `Item ${XSS}`, detail: '<i>d</i>', qty: 1, price_cents: 100, amount_cents: 100 }],
      tax_label: '<u>VAT</u>',
      notes: `It's "quoted" <b>`,
      terms: '<a href=//evil>{number}</a>',
      data: { seller: { lines: ['<svg onload=x>'] }, client_label: '<em>To</em>' },
    },
    pay: { etransfer: 'pay@acme.test', reference: '<ref>' },
  });

  test('no raw tag from user data reaches the page', () => {
    expect(html).not.toContain(XSS);
    expect(html).not.toContain('<script>alert');
    expect(html).not.toContain('<script>t()');
    expect(html).not.toContain('<svg');
    expect(html).not.toContain('<b>N</b>');
    expect(html).not.toContain('<u>VAT</u>');
    expect(html).not.toContain('<em>To</em>');
    expect(html).not.toContain('<a href=//evil>');
    expect(html).not.toContain('<ref>');
    expect(html).not.toContain('<i>d</i>');
  });

  test('values appear entity-encoded', () => {
    expect(html).toContain('Evil &amp; Co &lt;img src=x onerror=alert(1)&gt;');
    expect(html).toContain('data-token="&quot;&gt;&lt;script&gt;t()&lt;/script&gt;"');
    expect(html).toContain('It&#39;s &quot;quoted&quot; &lt;b&gt;');
    expect(html).toContain('<span>&lt;script&gt;alert(&quot;d&quot;)&lt;/script&gt;</span>');
    expect(html).toContain('<title>Invoice &lt;b&gt;N&lt;/b&gt; · Evil &amp; Co');
    expect(html).toContain('&lt;a href=//evil&gt;&lt;b&gt;N&lt;/b&gt;&lt;/a&gt;');
  });
});

describe('invoicePage: states and the pay block', () => {
  const card = { card_url: 'https://pay.example/c?ref=INV-0042&amount=1163.90', card_total_cents: 116390, fee_cents: 3390, fee_pct: 3 };

  test('open invoice with a card link: pay block, card total with fee, fee note, sticky bar', () => {
    const html = page({ pay: card });
    const block = payBlockOf(html);
    expect(block).toContain('<h2>How to pay</h2>');
    expect(block).toContain('href="https://pay.example/c?ref=INV-0042&amp;amount=1163.90"');
    expect(block).toContain('Pay by card · 1,163.90 CAD');
    expect(block).toContain('<small class="ip-fee">includes 3% card fee, paid by the payer</small>');
    expect(html).toContain('<div class="ip-sticky" hidden>');
    expect(html).toContain('<b>1,130.00 CAD</b>');
    expect(html).toContain('<a class="ip-btn ip-btn-primary" href="#pay">How to pay</a>');
  });

  test('card + PayPal: PayPal is the soft button and the fee note appears once', () => {
    const html = page({ pay: { ...card, paypal_url: 'https://paypal.me/acme/1163.90CAD' } });
    const block = payBlockOf(html);
    expect(block).toContain('class="ip-btn ip-btn-soft" href="https://paypal.me/acme/1163.90CAD"');
    expect(block.match(/ip-fee/g)).toHaveLength(1);
  });

  test('PayPal alone is primary and carries the fee note', () => {
    const block = payBlockOf(page({ pay: { paypal_url: 'https://paypal.me/acme/1163.90CAD', card_total_cents: 116390, fee_cents: 3390, fee_pct: 2.5 } }));
    expect(block).toContain('class="ip-btn ip-btn-primary" href="https://paypal.me/acme/1163.90CAD"');
    expect(block).toContain('Pay with PayPal · 1,163.90 CAD');
    expect(block).toContain('includes 2.5% card fee');
  });

  test('no fee -> no fee note', () => {
    const block = payBlockOf(page({ pay: { card_url: 'https://pay.example/c', card_total_cents: 113000 } }));
    expect(block).toContain('Pay by card · 1,130.00 CAD');
    expect(block).not.toContain('ip-fee');
  });

  test('e-Transfer and bank only: balance without fee, copy rows, no sticky bar', () => {
    const html = page({
      pay: {
        etransfer: 'pay@acme.test',
        bank: { title: '**Wire**', key: [{ k: 'IBAN', v: 'DE00 1234' }], rest: [{ k: '', v: '' }, { k: 'SWIFT', v: 'ABCDDEFF' }], note: 'Fees on payer' },
      },
    });
    const block = payBlockOf(html);
    expect(block).toContain('<h3>Interac e-Transfer · 1,130.00 CAD</h3>');
    expect(block).toContain('<span class="ip-copy-v" data-copy-src>pay@acme.test</span>');
    expect(block).toContain('<h3>Wire · 1,130.00 CAD</h3>');
    expect(block).toContain('data-copy-src>DE00 1234</span>');
    expect(block).toContain('data-copy-src>ABCDDEFF</span>');
    expect(block).toContain('<p class="ip-small">Fees on payer</p>');
    expect(block.match(/>Reference</g)).toHaveLength(2);
    expect(html).not.toContain('ip-sticky');
    expect(html).not.toContain('href="#pay"');
  });

  test('open invoice without any payment method says the details are in the PDF', () => {
    const block = payBlockOf(page({ pay: { bank: { key: [{ k: '', v: '' }] } } }));
    expect(block).toContain('<p class="ip-small">Payment details are in the PDF.</p>');
  });

  test.each([
    ['paid', { status: 'paid', paid_cents: 113000, balance_cents: 0 }, 'ip-state-paid', 'This invoice is paid. Thank you.'],
    ['void', { status: 'void' }, 'ip-state-void', 'This invoice was cancelled by the issuer.'],
  ])('%s: state line, amount due 0.00, no pay block, no sticky bar', (_, over, cls, text) => {
    const html = page({ ...over, pay: card });
    expect(html).toContain(`<p class="ip-state ${cls}">${text}</p>`);
    expect(html).toContain('<p class="ip-amount">0.00 <span>CAD</span></p>');
    expect(payBlockOf(html)).toBeNull();
    expect(html).not.toContain('ip-sticky');
    expect(html).not.toContain('Pay by card');
  });

  test('paid invoice does not show "Paid so far"', () => {
    expect(page({ status: 'paid', paid_cents: 113000, balance_cents: 0 })).not.toContain('Paid so far');
  });

  test('zero balance on a sent invoice hides the pay block too', () => {
    const html = page({ balance_cents: 0, pay: card });
    expect(payBlockOf(html)).toBeNull();
    expect(html).not.toContain('ip-sticky');
  });

  test('overdue: late state with the due date, pay block still open', () => {
    const html = page({ status: 'overdue', pay: card });
    expect(html).toContain('<p class="ip-state ip-state-late">Payment is overdue · Due Dec 13, 2026</p>');
    expect(payBlockOf(html)).not.toBeNull();
    expect(html).toContain('ip-sticky');
  });
});

describe('invoicePage: language', () => {
  test('ru texts and html lang', () => {
    const html = page({ status: 'paid', balance_cents: 0 }, 'ru');
    expect(html).toContain('<html lang="ru">');
    expect(html).toContain('<h1>Счёт INV-0042</h1>');
    expect(html).toContain('Счёт оплачен. Спасибо.');
    expect(html).toContain('Деньги идут напрямую к Acme Studio.');
  });

  test('uk texts', () => {
    const html = page({}, 'uk');
    expect(html).toContain('<html lang="uk">');
    expect(html).toContain('Рахунок INV-0042');
    expect(html).toContain('До сплати');
  });

  test('unknown language falls back to English texts', () => {
    const html = page({}, 'de');
    expect(html).toContain('<h1>Invoice INV-0042</h1>');
    expect(html).toContain('Amount due');
  });

  test('no seller name: title is the number alone and the note uses a dash', () => {
    const html = page({ view: { seller_name: '' } });
    expect(html).toContain('<title>Invoice INV-0042</title>');
    expect(html).toContain('Payment goes straight to —.');
  });

  test('every language has the same keys', () => {
    const keys = Object.keys(T.en).sort();
    expect(Object.keys(T.ru).sort()).toEqual(keys);
    expect(Object.keys(T.uk).sort()).toEqual(keys);
  });
});

describe('messagePage', () => {
  test('gone: link turned off, noindex, signup footer', () => {
    const html = messagePage('en', 'gone', '/signup');
    expect(html).toContain('<title>This link is turned off</title>');
    expect(html).toContain('<h1>This link is turned off</h1>');
    expect(html).toContain('The issuer turned this invoice link off.');
    expect(html).toContain('noindex, nofollow');
    expect(html).toContain('<a href="/signup" rel="noopener">');
  });

  test('anything else is "not found", in the requested language', () => {
    expect(messagePage('en', 'missing', '/s')).toContain('<h1>Invoice not found</h1>');
    expect(messagePage('ru', 'whatever', '/s')).toContain('<h1>Счёт не найден</h1>');
    expect(messagePage('uk', 'gone', '/s')).toContain('<h1>Посилання вимкнено</h1>');
  });

  test('signup url is escaped', () => {
    const html = messagePage('en', 'gone', '/s?a=1&b="x"');
    expect(html).toContain('href="/s?a=1&amp;b=&quot;x&quot;"');
  });
});
