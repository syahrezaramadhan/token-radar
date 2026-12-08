// Token Radar's page: the board, its filters and its detail view, rendered from window.RADAR.
//
// The page holds the same model as lib/model.ts and recomputes every row's implied value from the
// figures it shows: if a row's value did not come from the model, the page says so in the console.
// The farm plans are generated in the page from the same rules as the model, so the plan a protocol
// shows is the plan its own category, chains, TVL and age imply.
//
// The page's state lives in the hash: #q=search, #category=, #chain=, #tab=board|live, #p=slug,
// #sort=column and #dir=asc|desc. A link to a hash is a link to a view: the board, one protocol's
// detail, or one category filtered.

(function () {
  'use strict';

  const data = window.RADAR;
  if (!data || !Array.isArray(data.rows)) {
    document.body.insertAdjacentHTML('beforeend', '<p class="noscript">The radar data did not load.</p>');
    return;
  }

  const MODEL = data.model;
  const byId = (id) => document.getElementById(id);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

  // ---------------------------------------------------------------- the model, in the page

  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function impliedOf(r) {
    const growth = clamp(typeof r.change_7d === 'number' ? r.change_7d : 0, MODEL.growth_floor, MODEL.growth_cap);
    const growthMult = 1 + (growth / 100) * MODEL.growth_weight;
    const chainMult = 1 + MODEL.chain_step * Math.min(r.chains.length, MODEL.chain_cap);
    const age = r.age_days === null ? MODEL.unknown_age_days : r.age_days;
    const maturityMult = MODEL.maturity_floor + (Math.min(Math.max(age, 0), MODEL.maturity_days) / MODEL.maturity_days) * MODEL.maturity_range;
    return Math.max(1, Math.round(r.tvl_usd * r.peer_multiple * growthMult * chainMult * maturityMult));
  }

  // Every row's value must come from this model: a row that does not match is a row the page
  // cannot trust, and the console names it.
  const mismatches = data.rows.filter((r) => impliedOf(r) !== r.implied_value_usd);
  if (mismatches.length > 0) console.warn('implied values do not match the model:', mismatches.map((r) => r.slug).join(', '));

  const money = (n) => {
    if (n === null || n === undefined) return '—';
    if (n >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
    if (n >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
    if (n >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
    return '$' + n.toLocaleString('en-US');
  };
  const pct = (n) => (n === null || n === undefined ? '—' : (n > 0 ? '+' : '') + n.toFixed(1) + '%');
  const ageText = (days) => (days === null ? 'unknown' : days < 30 ? days + 'd' : days < 365 ? Math.round(days / 30) + 'mo' : (days / 365).toFixed(1) + 'y');

  // ---------------------------------------------------------------- the farm plan, in the page

  function chainOf(r) { return r.chains.length > 0 ? r.chains[0] : 'its main chain'; }
  function capitalFor(r) {
    if (r.tvl_usd >= 5e9) return 250;
    if (r.tvl_usd >= 1e9) return 150;
    if (r.tvl_usd >= 1e8) return 100;
    return 50;
  }
  function holdDaysFor(age) {
    if (age === null) return 30;
    if (age < 180) return 60;
    if (age < 365) return 45;
    return 30;
  }
  function actionFor(r, capital, chain) {
    const c = (r.category || '').toLowerCase();
    const name = r.name;
    if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Supply $' + capital + ' of USDC to ' + name + ' on ' + chain + ' and keep the position open.';
    if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return 'Provide $' + capital + ' of liquidity to ' + name + '\'s main pool on ' + chain + ' and keep the position open.';
    if (c.includes('bridge')) return 'Bridge $' + capital + ' of USDC to ' + chain + ' through ' + name + ' and use the bridged funds in its app.';
    if (c.includes('staking') || c.includes('restak')) return 'Stake $' + capital + ' of the chain\'s staking asset through ' + name + ' and keep the receipt.';
    if (c.includes('perpetual') || c.includes('derivative') || c.includes('options')) return 'Deposit $' + capital + ' of USDC as margin on ' + name + ' and open one small hedge.';
    if (c.includes('prediction')) return 'Fund $' + capital + ' and place one market position on ' + name + '.';
    if (c.includes('curator') || c.includes('allocator') || c.includes('risk')) return 'Deposit $' + capital + ' into a ' + name + ' vault on ' + chain + ' and keep the shares.';
    if (c.includes('stable')) return 'Mint or deposit $' + capital + ' of the stable asset through ' + name + ' on ' + chain + '.';
    if (c.includes('rwa')) return 'Mint $' + capital + ' of the protocol\'s yield asset on ' + chain + ' and hold it.';
    if (c.includes('insurance')) return 'Buy $' + capital + ' of cover from ' + name + ' on ' + chain + ' and keep the policy.';
    if (c.includes('launchpad')) return 'Join $' + capital + ' to ' + name + '\'s next launch on ' + chain + ' and complete its entry steps.';
    if (c.includes('payment')) return 'Route $' + capital + ' of payments through ' + name + ' on ' + chain + ' and keep the receipts.';
    if (c.includes('privacy')) return 'Move $' + capital + ' through ' + name + '\'s private pool on ' + chain + ' and keep the receipt.';
    if (c.includes('ai')) return 'Run $' + capital + ' of activity through ' + name + '\'s agent features on ' + chain + ' and keep the receipts.';
    if (c.includes('nft')) return 'Hold $' + capital + ' of the collection through ' + name + ' on ' + chain + ' and keep the position.';
    return 'Deposit $' + capital + ' of USDC into ' + name + ' on ' + chain + ' and keep the position open.';
  }
  function farmSteps(r) {
    const chain = chainOf(r);
    const capital = capitalFor(r);
    const hold = holdDaysFor(r.age_days);
    return [
      { text: 'Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.', cost: 'under $3 of gas for the first transaction', time: '5 minutes' },
      { text: actionFor(r, capital, chain), cost: '$' + capital + ' of capital and about $' + (capital >= 150 ? 8 : 4) + ' of gas', time: '15 minutes to set up' },
      { text: 'Make one qualifying action each week, such as a deposit, a borrow, a swap or a vote.', cost: 'about $2 of gas a week', time: '10 minutes a week' },
      { text: 'Hold the position for at least ' + hold + ' days so the activity is counted in more than one snapshot.', cost: 'the $' + capital + ' stays in the position', time: hold + ' days' },
      { text: 'Before you withdraw, open the protocol\'s own points or rewards page and claim only from the link it publishes.', cost: 'no fee to check, and never pay to claim', time: '10 minutes' },
      { text: 'Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.', cost: 'nothing but the log', time: '5 minutes' },
      { text: 'Check the protocol\'s TVL every week on its public tracker: if TVL falls for a month while no token appears, close the position and move the capital to the next rank.', cost: 'nothing but the check', time: '5 minutes a week' },
    ];
  }

  // ---------------------------------------------------------------- state

  const state = { q: '', category: '', chain: '', tab: 'board', slug: null, sort: 'rank', dir: 'asc' };

  function readHash() {
    const h = new URLSearchParams(location.hash.slice(1));
    state.q = h.get('q') || '';
    state.category = h.get('category') || '';
    state.chain = h.get('chain') || '';
    state.tab = h.get('tab') === 'live' ? 'live' : 'board';
    state.slug = h.get('p') || null;
    state.sort = h.get('sort') || (state.tab === 'live' ? 'mcap' : 'rank');
    state.dir = h.get('dir') === 'desc' ? 'desc' : 'asc';
  }
  function writeHash() {
    const h = new URLSearchParams();
    if (state.q) h.set('q', state.q);
    if (state.category) h.set('category', state.category);
    if (state.chain) h.set('chain', state.chain);
    if (state.tab === 'live') h.set('tab', 'live');
    if (state.slug) h.set('p', state.slug);
    if (state.sort !== 'rank' && state.sort !== 'mcap') h.set('sort', state.sort);
    if (state.dir === 'desc') h.set('dir', 'desc');
    const next = '#' + h.toString();
    if (location.hash !== next) history.replaceState(null, '', next);
  }

  // ---------------------------------------------------------------- header, facts, model

  byId('model-version').textContent = 'model ' + data.model_version;
  byId('top-meta').innerHTML = [
    '<span>Snapshot ' + esc(data.as_of) + '</span>',
    '<span>Source: ' + esc(data.source) + '</span>',
    '<span>Floor ' + money(data.floor_usd) + '</span>',
    '<span>' + data.board_size + ' ranked</span>',
  ].join('');
  byId('facts').innerHTML = [
    ['Watchlist', data.watchlist_size + ' protocols'],
    ['Board', data.board_size + ' ranked rows'],
    ['Early radar', data.early_size + ' below the floor'],
    ['Live token', data.live_size + ' protocols set aside'],
    ['Global peer multiple', '×' + data.global_multiple.toFixed(3)],
    ['Top implied value', money(data.rows[0] ? data.rows[0].implied_value_usd : 0)],
  ].map(([k, v]) => '<div class="fact"><span>' + k + '</span><b>' + esc(v) + '</b></div>').join('');
  byId('formula').textContent =
    'implied = TVL × peer multiple × (1 + clamp(7d change, ' + MODEL.growth_floor + ', ' + MODEL.growth_cap + ') / 100 × ' + MODEL.growth_weight + ')' +
    ' × (1 + ' + MODEL.chain_step + ' × min(chains, ' + MODEL.chain_cap + '))' +
    ' × (' + MODEL.maturity_floor + ' + min(age, ' + MODEL.maturity_days + 'd) / ' + MODEL.maturity_days + ' × ' + MODEL.maturity_range + ')' +
    ' — peer multiple = median market-cap / TVL of live-token protocols in the same category (min ' + MODEL.peer_min_n + ' peers, else the global median), clamped to [' + MODEL.multiple_min + ', ' + MODEL.multiple_max + ']; age unknown counts as ' + MODEL.unknown_age_days + ' days.';

  const calib = Object.entries(data.multiples).sort((a, b) => b[1].multiple - a[1].multiple);
  byId('calibration').innerHTML = calib.map(([cat, v]) =>
    '<tr><td>' + esc(cat) + '</td><td class="num">×' + v.multiple.toFixed(3) + '</td><td class="num">' + v.n + '</td></tr>').join('') +
    '<tr class="calibration-global"><td>All categories (global fallback)</td><td class="num">×' + data.global_multiple.toFixed(3) + '</td><td class="num">' + data.live_size + ' shown</td></tr>';

  // ---------------------------------------------------------------- filters

  const categories = [...new Set(data.rows.map((r) => r.category).filter(Boolean))].sort();
  byId('category').innerHTML = '<option value="">All categories</option>' + categories.map((c) => '<option>' + esc(c) + '</option>').join('');
  const chainCounts = new Map();
  for (const r of data.rows) for (const c of r.chains) chainCounts.set(c, (chainCounts.get(c) || 0) + 1);
  const topChains = [...chainCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 14).map(([c]) => c).sort();
  byId('chain').innerHTML = '<option value="">All chains</option>' + topChains.map((c) => '<option>' + esc(c) + '</option>').join('');

  function filteredRows() {
    let rows = state.tab === 'live' ? data.live : data.rows;
    if (state.q) {
      const q = state.q.toLowerCase();
      rows = rows.filter((r) => r.name.toLowerCase().includes(q) || r.slug.toLowerCase().includes(q));
    }
    if (state.category) rows = rows.filter((r) => r.category === state.category);
    if (state.chain) rows = rows.filter((r) => r.chains.includes(state.chain));
    return rows;
  }

  const comparators = {
    rank: (a, b) => (a.rank || 0) - (b.rank || 0),
    name: (a, b) => a.name.localeCompare(b.name),
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    change: (a, b) => (b.change_7d ?? -Infinity) - (a.change_7d ?? -Infinity),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    implied: (a, b) => (b.implied_value_usd || 0) - (a.implied_value_usd || 0),
    mcap: (a, b) => (b.mcap_usd || 0) - (a.mcap_usd || 0),
  };
  function sortedRows(rows) {
    const cmp = comparators[state.sort] || comparators.rank;
    const out = rows.slice().sort(cmp);
    return state.dir === 'desc' ? out.reverse() : out;
  }

  // ---------------------------------------------------------------- table

  const HEADERS = {
    board: [
      ['rank', 'Rank'], ['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'],
      ['change', '7d'], ['age', 'Age'], ['peer', 'Peer ×'], ['implied', 'Implied value'],
    ],
    live: [
      ['mcap', 'Market cap'], ['name', 'Protocol'], ['category', 'Category'], ['tvl', 'TVL'],
      ['change', '7d'], ['peer', 'Mcap / TVL'],
    ],
  };
  const SORTABLE = new Set(['rank', 'name', 'tvl', 'change', 'age', 'implied', 'mcap']);

  function renderHead() {
    const cols = HEADERS[state.tab];
    byId('head-row').innerHTML = cols.map(([key, label]) => {
      if (!SORTABLE.has(key)) return '<th scope="col">' + label + '</th>';
      const arrow = state.sort === key ? (state.dir === 'asc' ? ' ↑' : ' ↓') : '';
      return '<th scope="col"><button type="button" data-sort="' + key + '">' + label + esc(arrow) + '</button></th>';
    }).join('');
  }

  function badge(rank) {
    if (rank === 1) return ' <span class="rank-badge gold">Top pick</span>';
    if (rank <= 3) return ' <span class="rank-badge">Top 3</span>';
    if (rank <= 10) return ' <span class="rank-badge muted">Top 10</span>';
    return '';
  }

  function renderRows() {
    const rows = sortedRows(filteredRows());
    const maxImplied = data.rows[0] ? data.rows[0].implied_value_usd : 1;
    const body = byId('rows');
    if (rows.length === 0) {
      body.innerHTML = '';
      byId('empty').hidden = false;
    } else {
      byId('empty').hidden = true;
      body.innerHTML = rows.map((r) => {
        const selected = state.slug === r.slug;
        const chains = r.chains.slice(0, 3).join(', ') + (r.chains.length > 3 ? ' +' + (r.chains.length - 3) : '');
        if (state.tab === 'live') {
          const ratio = r.mcap_usd && r.tvl_usd ? (r.mcap_usd / r.tvl_usd).toFixed(2) : '—';
          return '<tr data-slug="' + esc(r.slug) + '" data-selected="' + selected + '">' +
            '<td class="num">' + money(r.mcap_usd) + '</td>' +
            '<td><span class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.slug) + ' · ' + esc(chains) + '</span></span></td>' +
            '<td>' + esc(r.category || '—') + '</td>' +
            '<td class="num">' + money(r.tvl_usd) + '</td>' +
            '<td class="num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : '') + '">' + pct(r.change_7d) + '</td>' +
            '<td class="num">×' + ratio + '</td></tr>';
        }
        const w = Math.max(2, Math.round((r.implied_value_usd / maxImplied) * 100));
        return '<tr data-slug="' + esc(r.slug) + '" data-selected="' + selected + '">' +
          '<td class="num">' + r.rank + badge(r.rank) + '</td>' +
          '<td><span class="name"><b>' + esc(r.name) + '</b><span class="sub">' + esc(r.slug) + ' · ' + esc(chains) + '</span></span></td>' +
          '<td>' + esc(r.category || '—') + '</td>' +
          '<td class="num">' + money(r.tvl_usd) + '</td>' +
          '<td class="num ' + (r.change_7d > 0 ? 'pos' : r.change_7d < 0 ? 'neg' : '') + '">' + pct(r.change_7d) + '</td>' +
          '<td class="num">' + ageText(r.age_days) + '</td>' +
          '<td class="num">×' + r.peer_multiple.toFixed(3) + '</td>' +
          '<td><span class="implied"><span class="num">' + money(r.implied_value_usd) + '</span><span class="bar" aria-hidden="true"><i style="width:' + w + '%"></i></span></span></td></tr>';
      }).join('');
    }
    byId('count').textContent = rows.length + ' of ' + (state.tab === 'live' ? data.live_size : data.board_size) + ' shown';
  }

  // ---------------------------------------------------------------- detail

  const dialog = byId('detail');
  function openDetail(slug) {
    const r = data.rows.find((x) => x.slug === slug);
    if (!r) return;
    byId('detail-sub').textContent = 'Rank ' + r.rank + ' of ' + data.board_size + ' · pre-token';
    byId('detail-title').textContent = r.name;
    byId('detail-meta').textContent = (r.category || 'Uncategorised') + ' · ' + r.chains.join(', ') + ' · listed ' + (r.listed_at || 'unknown date');
    const growth = clamp(typeof r.change_7d === 'number' ? r.change_7d : 0, MODEL.growth_floor, MODEL.growth_cap);
    const eq = [
      ['TVL', money(r.tvl_usd)],
      ['Peer multiple (' + (r.peer_n >= MODEL.peer_min_n ? r.peer_n + ' live peers in ' + r.category : 'global fallback') + ')', '×' + r.peer_multiple.toFixed(3)],
      ['7-day growth ' + pct(r.change_7d) + ' (clamped ' + growth + '%)', '×' + r.growth_multiplier.toFixed(3)],
      ['Chains (' + r.chains.length + ' × ' + MODEL.chain_step + ')', '×' + r.chain_multiplier.toFixed(3)],
      ['Age ' + ageText(r.age_days), '×' + r.maturity_multiplier.toFixed(3)],
      ['Implied value', money(r.implied_value_usd)],
    ];
    byId('detail-model').innerHTML = '<h3>Why it ranks here</h3><div class="equation">' +
      eq.map(([k, v]) => '<div><span>' + esc(k) + '</span><b>' + esc(v) + '</b></div>').join('') + '</div>';
    byId('detail-steps').innerHTML = farmSteps(r).map((s) =>
      '<li><b>' + esc(s.text) + '</b><span class="cost">Cost: ' + esc(s.cost) + ' · Time: ' + esc(s.time) + '</span></li>').join('');
    if (!dialog.open) dialog.showModal();
  }
  function closeDetail() {
    if (dialog.open) dialog.close();
    if (state.slug) { state.slug = null; writeHash(); }
  }

  // ---------------------------------------------------------------- wiring

  function render() {
    byId('q').value = state.q;
    byId('category').value = state.category;
    byId('chain').value = state.chain;
    byId('tab-board').setAttribute('aria-pressed', String(state.tab === 'board'));
    byId('tab-live').setAttribute('aria-pressed', String(state.tab === 'live'));
    renderHead();
    renderRows();
    if (state.slug) openDetail(state.slug); else if (dialog.open) dialog.close();
  }

  byId('q').addEventListener('input', (e) => { state.q = e.target.value; state.slug = null; writeHash(); renderRows(); });
  byId('category').addEventListener('change', (e) => { state.category = e.target.value; state.slug = null; writeHash(); render(); });
  byId('chain').addEventListener('change', (e) => { state.chain = e.target.value; state.slug = null; writeHash(); render(); });
  byId('tab-board').addEventListener('click', () => { state.tab = 'board'; state.slug = null; state.sort = 'rank'; state.dir = 'asc'; writeHash(); render(); });
  byId('tab-live').addEventListener('click', () => { state.tab = 'live'; state.slug = null; state.sort = 'mcap'; state.dir = 'asc'; writeHash(); render(); });
  byId('clear').addEventListener('click', () => { state.q = ''; state.category = ''; state.chain = ''; writeHash(); render(); });
  byId('detail-close').addEventListener('click', closeDetail);
  dialog.addEventListener('close', () => { if (state.slug) { state.slug = null; writeHash(); } });
  byId('head-row').addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-sort]');
    if (!btn) return;
    const key = btn.getAttribute('data-sort');
    if (state.sort === key) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
    else { state.sort = key; state.dir = 'asc'; }
    writeHash(); render();
  });
  byId('rows').addEventListener('click', (e) => {
    const tr = e.target.closest('tr[data-slug]');
    if (!tr) return;
    if (state.tab === 'live') return;
    state.slug = tr.getAttribute('data-slug');
    writeHash(); render();
  });
  window.addEventListener('hashchange', () => { readHash(); render(); });

  readHash();
  render();
})();
