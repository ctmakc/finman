// test/ocr-parsing.test.js — the text-parsing helpers of the receipt OCR (ocrService):
// extractNumbers, dollarCurrency, detectMerchant, detectItems. Pure functions on OCR text;
// tesseract and LLM vision are never invoked.
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-jwt-secret-fixed';
process.env.SESSION_SECRET = process.env.SESSION_SECRET || 'test-session-secret-fixed';

const ocr = require('../services/ocrService');

describe('extractNumbers', () => {
  test('comma and dot decimals, space and comma thousands', () => {
    expect(ocr.extractNumbers('Хліб бородинський    24,00')).toEqual([24]);
    expect(ocr.extractNumbers('TOTAL $1,234.56')).toEqual([1234.56]);
    expect(ocr.extractNumbers('Сума 1 234,56 грн')).toEqual([1234.56]);
    expect(ocr.extractNumbers('ИТОГО 1.234,56')).toEqual([1234.56]);
    expect(ocr.extractNumbers('Double Double 2.19')).toEqual([2.19]);
  });

  test('quantity and price separated by a letter stay apart', () => {
    expect(ocr.extractNumbers('Молоко 2 x 32,50')).toEqual([2, 32.5]);
    expect(ocr.extractNumbers('Молоко 2.5% 1шт 32,50')).toEqual([2.5, 1, 32.5]);
  });

  test('zero and lines without digits give nothing; the minus sign is not kept', () => {
    expect(ocr.extractNumbers('Кава 0,00')).toEqual([]);
    expect(ocr.extractNumbers('Дякуємо за покупку!')).toEqual([]);
    expect(ocr.extractNumbers('Знижка -10,00')).toEqual([10]);
  });

  // Bug: services/ocrService.js:144 — the number pattern /\d[\d\s .,]*\d/ lets any run of
  // whitespace join digit groups, so receipt columns ("qty   price", "unit  line total") are
  // glued into one number: "1   24,00" -> 124, "89,95  179,90" -> 89.95179 (-> 89.95).
  // A thousands separator is a single space; a column gap must keep the numbers apart.
  test.skip('bug: a multi-space column gap glues quantity / unit price and line total into one amount', () => {
    expect(ocr.extractNumbers('Хліб   1   24,00')).toEqual([1, 24]);
    expect(ocr.extractNumbers('Кава мелена 2 x 89,95  179,90')).toEqual([2, 89.95, 179.9]);
    expect(ocr.detectItems(['Хліб   1   24,00'])[0].price).toBe(24);
    expect(ocr.detectItems(['Кава мелена 2 x 89,95  179,90'])[0].price).toBe(179.9);
  });
});

describe('dollarCurrency (a bare "$" on a receipt)', () => {
  const withDefault = (value) => {
    const prev = process.env.DEFAULT_CURRENCY;
    if (value === undefined) delete process.env.DEFAULT_CURRENCY;
    else process.env.DEFAULT_CURRENCY = value;
    let out;
    try {
      jest.isolateModules(() => {
        out = require('../services/ocrService').dollarCurrency();
      });
    } finally {
      if (prev === undefined) delete process.env.DEFAULT_CURRENCY;
      else process.env.DEFAULT_CURRENCY = prev;
    }
    return out;
  };

  test('is the deployment dollar when the default currency is a dollar', () => {
    expect(withDefault('CAD')).toBe('CAD');
    expect(withDefault('aud')).toBe('AUD');
    expect(withDefault('USD')).toBe('USD');
  });

  test('is USD when the deployment currency is not a dollar', () => {
    expect(withDefault('UAH')).toBe('USD');
    expect(withDefault('EUR')).toBe('USD');
  });

  test('the shipped default (no DEFAULT_CURRENCY) is CAD', () => {
    expect(withDefault(undefined)).toBe('CAD');
  });
});

describe('detectMerchant', () => {
  test('skips blank, numeric, symbol and "receipt" header lines', () => {
    expect(ocr.detectMerchant(['', '  ', '********', '12345678', 'Чек № 123', 'КАСОВИЙ ЧЕК', 'ТОВ "АТБ-МАРКЕТ"  м. Київ']))
      .toBe('ТОВ "АТБ-МАРКЕТ" м. Київ'); // double spaces collapsed
    expect(ocr.detectMerchant(['ФІСКАЛЬНИЙ ЧЕК', 'Tim Hortons #1234'])).toBe('Tim Hortons #1234');
    expect(ocr.detectMerchant(['Кассовый чек', 'ПЯТЁРОЧКА'])).toBe('ПЯТЁРОЧКА');
    expect(ocr.detectMerchant(['RECEIPT', 'WALMART SUPERCENTRE'])).toBe('WALMART SUPERCENTRE');
  });

  test('a line with more digits than letters is not a name', () => {
    expect(ocr.detectMerchant(['ПН 123456789012', 'Store 123456'])).toBeNull();
    expect(ocr.detectMerchant(['A1', 'Ok'])).toBe('Ok'); // one letter is not enough
  });

  test('long lines are cut to 80 characters; nothing usable is null', () => {
    expect(ocr.detectMerchant(['M'.repeat(120)])).toHaveLength(80);
    expect(ocr.detectMerchant([])).toBeNull();
    expect(ocr.detectMerchant(['', '   ', '---'])).toBeNull();
  });
});

describe('detectItems', () => {
  test('a Ukrainian receipt: name left of the first digit, last number is the price, service lines skipped', () => {
    const items = ocr.detectItems([
      'СІЛЬПО',
      'Молоко 2.5% 1шт      32,50',
      'Хліб x 24,00',
      'ПДВ 20%              41,07',
      'СУМА ДО СПЛАТИ       246,40',
      'Готівка              300,00',
      'Решта                53,60',
      'Оплата карткою 300,00',
      '12345',
      'Apples × 3.49',
    ]);
    expect(items).toEqual([
      { name: 'Молоко', price: 32.5, quantity: 1 },
      { name: 'Хліб', price: 24, quantity: 1 },
      { name: 'Apples', price: 3.49, quantity: 1 },
    ]);
  });

  test('a Russian receipt skips ИТОГО / НДС / сдача / наличные', () => {
    const items = ocr.detectItems(['Сыр Российский 1 кг 459,90', 'НДС 10% 41,81', 'ИТОГО 459,90', 'Наличными 500,00', 'Сдача 40,10']);
    expect(items).toEqual([{ name: 'Сыр Российский', price: 459.9, quantity: 1 }]);
  });

  test('a one-letter name or a line starting with the quantity is not an item', () => {
    expect(ocr.detectItems(['X 5,00', '1 Double Double 2.19'])).toEqual([]);
  });

  test('names are cut to 60 characters and at most 50 items are kept', () => {
    expect(ocr.detectItems([`${'Щ'.repeat(90)} 10,00`])[0].name).toHaveLength(60);
    const many = Array.from({ length: 70 }, (_, i) => `Item ${String.fromCharCode(65 + (i % 26))} 1,00`);
    expect(ocr.detectItems(many)).toHaveLength(50);
  });

  // Bug: services/ocrService.js:44 — TOTAL_NEGATIVE excludes tax lines ('tax', 'vat', 'пдв',
  // 'ндс') but not the Canadian sales taxes GST / HST / PST / QST, although "$" defaults to
  // CAD. On a Canadian receipt the tax line becomes a purchased "item".
  test.skip('bug: Canadian GST/HST/PST/QST tax lines are listed as receipt items', () => {
    const items = ocr.detectItems(['Bagel 2.49', 'Coffee 1.99', 'SUBTOTAL 4.48', 'GST 5% 0.22', 'PST 7% 0.31', 'HST 13% 0.58', 'QST 9.975% 0.45', 'TOTAL 5.01']);
    expect(items.map((i) => i.name)).toEqual(['Bagel', 'Coffee']);
  });
});
