// public/js/breakdown.js — «Where the money went» on Reports (owner 05.12: «how much I paid Amazon,
// Rogers in a year… how much on towels»). Sums for a period by supplier, by category with its
// subcategories, or by tag, sorted by amount (GET /api/reports/breakdown — in the browser engine for
// encrypted accounts). A row opens Transactions filtered to it.
const FMBreakdown = {
  by: 'supplier',
  period: 'year',
  sort: 'total',
  data: null,

  range() {
    const now = new Date();
    const y = now.getFullYear();
    const pad = (n) => String(n).padStart(2, '0');
    const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    if (this.period === 'last-year') return { start: `${y - 1}-01-01`, end: `${y - 1}-12-31` };
    if (this.period === 'month') return { start: `${y}-${pad(now.getMonth() + 1)}-01`, end: ymd(new Date(y, now.getMonth() + 1, 0)) };
    if (this.period === '12m') { const s = new Date(now); s.setFullYear(y - 1); s.setDate(s.getDate() + 1); return { start: ymd(s), end: ymd(now) }; }
    return { start: `${y}-01-01`, end: `${y}-12-31` };
  },

  card() {
    const tab = (v, label) => `<button type="button" role="tab" class="bd-tab" data-bd-by="${v}" aria-selected="${this.by === v}">${label}</button>`;
    return `
      <section class="card bd-card" id="money-breakdown" aria-labelledby="bd-title">
        <div class="bd-head">
          <h2 id="bd-title">Where the money went</h2>
          <label class="bd-period"><span class="sr-only">Period</span>
            <select id="bd-period" class="form-control">
              <option value="year">This year</option>
              <option value="last-year">Last year</option>
              <option value="12m">Last 12 months</option>
              <option value="month">This month</option>
            </select>
          </label>
        </div>
        <div class="bd-controls">
          <div class="bd-tabs" role="tablist" aria-label="Group by">
            ${tab('supplier', 'Suppliers')}${tab('category', 'Categories')}${tab('tag', 'Tags')}
          </div>
          <button type="button" class="sd-linkbtn bd-sort" id="bd-sort">Sorted by amount</button>
        </div>
        <div id="bd-body" class="bd-body" aria-live="polite"><p class="bd-empty">Loading…</p></div>
      </section>`;
  },

  async load() {
    const body = document.getElementById('bd-body');
    if (!body) return;
    const r = this.range();
    const q = new URLSearchParams({ by: this.by, start: r.start, end: r.end, sort: this.sort, dir: this.sort === 'name' ? 'asc' : 'desc' });
    try {
      const res = await fetchWithAuth(`/api/reports/breakdown?${q}`);
      if (!res.ok) throw new Error(String(res.status));
      this.data = await res.json();
      this.draw();
    } catch (e) {
      body.innerHTML = '<p class="bd-empty">Could not load the breakdown. Try again in a moment.</p>';
    }
  },

  money(n) {
    const cur = this.data && this.data.currency;
    return UI.esc(typeof fmFormatCurrency === 'function' ? fmFormatCurrency(n, cur) : UI.convertedMoney(n, cur));
  },

  draw() {
    const body = document.getElementById('bd-body');
    const d = this.data;
    if (!body || !d) return;
    if (!d.rows.length) {
      body.innerHTML = '<p class="bd-empty">No spending in this period yet.</p>';
      return;
    }
    const max = Math.max(...d.rows.filter((r) => !r.depth).map((r) => r.total), 0.01);
    const esc = UI.esc;
    const rows = d.rows.map((r, i) => {
      const parentTotal = r.depth ? (d.rows.slice(0, i).reverse().find((p) => p.depth === r.depth - 1) || {}).total || max : max;
      const width = Math.max(1, Math.round((r.total / (r.depth ? parentTotal : max)) * 100));
      const mark = this.by === 'supplier' && window.FMAvatar
        ? FMAvatar.html({ type: 'expense', supplier: r.name, category: r.name })
        : (this.by === 'tag' ? `<span class="bd-hash" aria-hidden="true">#</span>` : '');
      return `
        <li class="bd-row bd-depth-${Math.min(r.depth, 4)}" style="--bd-depth:${r.depth}" data-bd-key="${esc(r.path || r.name)}"${r.untagged ? ' data-bd-untagged="1"' : ''} tabindex="0">
          ${mark}
          <span class="bd-name">${esc(r.name)}<span class="bd-count">${r.count} ${r.count === 1 ? 'payment' : 'payments'}</span></span>
          <span class="bd-amt">${this.money(r.total)}<span class="bd-pct">${r.percent}%</span></span>
          <span class="bd-bar" aria-hidden="true"><span style="width:${width}%"></span></span>
        </li>`;
    }).join('');
    body.innerHTML = `
      <p class="bd-total">Spent <strong>${this.money(d.total)}</strong> · ${d.count} payments · ${esc(d.period.start)} – ${esc(d.period.end)}</p>
      <ol class="bd-rows bd-by-${esc(d.by)}">${rows}</ol>
      ${d.missingRates && d.missingRates.length ? `<p class="bd-note">No exchange rate for ${esc(d.missingRates.join(', '))}: those amounts are counted as is.</p>` : ''}`;
  },

  open(key, untagged) {
    if (untagged) return;
    const r = this.range();
    appState.filters = { startDate: r.start, endDate: r.end, accountId: null, category: null, type: 'expense', search: '', supplier: '', tag: '', page: 1 };
    if (this.by === 'supplier') appState.filters.supplier = key;
    else if (this.by === 'tag') appState.filters.tag = key;
    else appState.filters.category = key;
    navigateTo('transactions');
  },

  init() {
    const card = document.getElementById('money-breakdown');
    if (!card || card.dataset.wired) return this.load();
    card.dataset.wired = '1';
    const sel = document.getElementById('bd-period');
    sel.value = this.period;
    sel.addEventListener('change', () => { this.period = sel.value; this.load(); });
    card.addEventListener('click', (e) => {
      const tab = e.target.closest('[data-bd-by]');
      if (tab) {
        this.by = tab.dataset.bdBy;
        card.querySelectorAll('[data-bd-by]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
        this.load();
        return;
      }
      if (e.target.closest('#bd-sort')) {
        this.sort = this.sort === 'total' ? 'name' : 'total';
        e.target.closest('#bd-sort').textContent = this.sort === 'total' ? 'Sorted by amount' : 'Sorted by name';
        this.load();
        return;
      }
      const row = e.target.closest('.bd-row');
      if (row) this.open(row.dataset.bdKey, row.dataset.bdUntagged);
    });
    card.addEventListener('keydown', (e) => {
      const row = e.key === 'Enter' && e.target.closest('.bd-row');
      if (row) this.open(row.dataset.bdKey, row.dataset.bdUntagged);
    });
    return this.load();
  },
};
window.FMBreakdown = FMBreakdown;
