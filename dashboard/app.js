// Token Radar v2 dashboard. Renders window.RADAR (written by main.ts from
// the sealed snapshot): accounting strip, validated-model panel, sortable /
// filterable pre-token board, live-token view, and a detail dialog with
// each row's model maths, farm economics and 10 costed farm steps.
(function () {
  var R = window.RADAR;
  var $ = function (id) { return document.getElementById(id); };
  var fmt = function (x) {
    if (x === null || x === undefined) return '—';
    if (Math.abs(x) >= 1e9) return '$' + (x / 1e9).toFixed(2) + 'B';
    if (Math.abs(x) >= 1e6) return '$' + (x / 1e6).toFixed(1) + 'M';
    if (Math.abs(x) >= 1e3) return '$' + (x / 1e3).toFixed(1) + 'K';
    return '$' + Math.round(x).toLocaleString('en-US');
  };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };

  $('top-meta').textContent = 'snapshot ' + R.as_of + ' · watchlist floor ' + fmt(R.floor_usd);

  var a = R.accounting;
  var acct = [
    [a.snapshot_protocols, 'protocols in snapshot', false],
    [a.token_recorded, 'token recorded', false],
    [a.token_with_mcap, 'with market cap (training set)', false],
    [a.no_token_recorded, 'no token recorded', false],
    [a.excluded_products, 'excluded wrapped/staked/bridged', false],
    [a.eligible_pre_token, 'eligible pre-token on board', true],
    [a.watchlist_on_board + '/' + a.watchlist, 'watchlist covered', true],
    [a.early_below_floor, 'early, below the floor', false]
  ];
  $('accounting').innerHTML = acct.map(function (x) {
    return '<div class="acct' + (x[2] ? ' hot' : '') + '"><b>' + x[0] + '</b>' + x[1] + '</div>';
  }).join('');

  var v = R.validation, rv = R.readiness_validation;
  var improve = Math.round((1 - v.cv_mae_log10 / v.peer_cv_mae_log10) * 100);
  $('validation').innerHTML = '<div class="val-grid">' +
    '<div class="val"><h4>Value model · 5-fold CV</h4><div class="big">' + v.cv_mae_log10 +
    '</div><p>MAE in log10(market cap) on ' + v.train_n + ' traded protocols. ' +
    'Peer-median baseline: ' + v.peer_cv_mae_log10 + ' — this model is ' + improve +
    '% closer. Typical error ×' + v.typical_factor + '.</p></div>' +
    '<div class="val"><h4>Walk-forward by listing date</h4><div class="big">' +
    v.walkforward_mae_log10 + '</div><p>Fit on the oldest 70%, tested on the newest ' +
    v.walkforward_n + '. Peer-median baseline: ' + v.peer_walkforward_mae_log10 +
    '. The edge is not in-sample luck.</p></div>' +
    '<div class="val"><h4>Readiness model · CV</h4><div class="big">AUC ' + rv.cv_auc +
    '</div><p>Brier ' + rv.cv_brier + ' vs ' + rv.base_brier + ' for guessing the ' +
    Math.round(rv.prevalence * 100) + '% base rate, over all ' + rv.n + ' protocols.</p></div>' +
    '<div class="val"><h4>Rank uncertainty</h4><div class="big">± range</div>' +
    '<p>300 residual-bootstrap draws (residual SD ' + R.residual_sd_log10 +
    ' in log10) give every row a 5–95% rank range. Close ranks are honestly close.</p></div>' +
    '</div>';

  var maxMult = Math.max.apply(null, R.size_curve.map(function (b) { return b.median_multiple || 0; }));
  $('size-curve').innerHTML = R.size_curve.map(function (b) {
    var lab = fmt(b.lo) + (b.hi ? '–' + fmt(b.hi) : '+') + ' TVL';
    return '<div class="curve-row"><span class="lab">' + lab + '</span>' +
      '<span class="curve-bar" style="width:' + Math.max(1, (b.median_multiple / maxMult) * 420) +
      'px"></span><span>×' + b.median_multiple + ' <span class="mut">(n=' + b.n + ')</span></span></div>';
  }).join('');

  // ---- board ----
  var state = { view: 'board', q: '', category: '', chain: '', verdict: '',
    watchOnly: false, sortKey: 'rank', sortDir: 1 };
  var cats = {}, chains = {};
  R.rows.forEach(function (r) {
    if (r.category) cats[r.category] = 1;
    r.chains.forEach(function (c) { chains[c] = 1; });
  });
  $('category').innerHTML = '<option value="">All categories</option>' +
    Object.keys(cats).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');
  $('chain').innerHTML = '<option value="">All chains</option>' +
    Object.keys(chains).sort().map(function (c) { return '<option>' + esc(c) + '</option>'; }).join('');

  var COLUMNS = [
    ['rank', '#'], ['name', 'Protocol'], ['category', 'Category'],
    ['tvl_usd', 'TVL'], ['change_7d', '7d'], ['age_days', 'Age'],
    ['implied_value_usd', 'Implied value'], ['implied_multiple', '×TVL'],
    ['readiness', 'Readiness'], ['rank_lo', 'Rank range'],
    ['net', 'Net $/h'], ['verdict', 'Verdict']
  ];
  function renderHead() {
    if (state.view === 'live') {
      $('head-row').innerHTML = '<th>Protocol</th><th>Category</th><th class="num">TVL</th>' +
        '<th class="num">Market cap</th><th class="num">×TVL</th><th>Symbol</th>';
      return;
    }
    $('head-row').innerHTML = COLUMNS.map(function (c) {
      var arrow = state.sortKey === c[0] ? (state.sortDir === 1 ? ' ↑' : ' ↓') : '';
      var num = ['tvl_usd', 'change_7d', 'age_days', 'implied_value_usd',
        'implied_multiple', 'readiness', 'net'].indexOf(c[0]) >= 0 ? ' class="num"' : '';
      return '<th' + num + '><button type="button" data-sort="' + c[0] + '">' +
        c[1] + arrow + '</button></th>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('[data-sort]'), function (b) {
      b.addEventListener('click', function () {
        var k = b.getAttribute('data-sort');
        if (state.sortKey === k) state.sortDir *= -1;
        else { state.sortKey = k; state.sortDir = k === 'rank' || k === 'name' ? 1 : -1; }
        render();
      });
    });
  }

  function filtered() {
    return R.rows.filter(function (r) {
      if (state.watchOnly && !r.watchlist) return false;
      if (state.category && r.category !== state.category) return false;
      if (state.chain && r.chains.indexOf(state.chain) < 0) return false;
      if (state.verdict && r.economics.verdict !== state.verdict) return false;
      if (state.q && (r.name + ' ' + r.slug).toLowerCase().indexOf(state.q) < 0) return false;
      return true;
    });
  }
  function sortRows(rows) {
    var k = state.sortKey, d = state.sortDir;
    var val = function (r) {
      if (k === 'net') return r.economics.net_per_hour_usd;
      if (k === 'verdict') return r.economics.verdict;
      var x = r[k];
      return x === null || x === undefined ? -Infinity : x;
    };
    return rows.sort(function (x, y) {
      var vx = val(x), vy = val(y);
      return (vx < vy ? -1 : vx > vy ? 1 : x.rank - y.rank) * d;
    });
  }

  function render() {
    renderHead();
    if (state.view === 'live') {
      $('rows').innerHTML = R.live.map(function (p) {
        return '<tr><td><span class="name">' + esc(p.name) + '</span> ' +
          '<span class="slug">' + esc(p.slug) + '</span></td><td>' + esc(p.category || '—') +
          '</td><td class="num">' + fmt(p.tvl_usd) + '</td><td class="num">' + fmt(p.mcap_usd) +
          '</td><td class="num">' + (p.multiple === null ? '—' : '×' + p.multiple) +
          '</td><td>' + esc(p.symbol || '—') + '</td></tr>';
      }).join('');
      $('count').textContent = R.live.length + ' largest live-token protocols (kept off the ranking)';
      $('empty').hidden = true;
      return;
    }
    var rows = sortRows(filtered());
    $('rows').innerHTML = rows.map(function (r) {
      var chg = r.change_7d === null ? '<span class="mut">—</span>'
        : '<span class="' + (r.change_7d >= 0 ? 'pos' : 'neg') + '">' +
          (r.change_7d >= 0 ? '+' : '') + r.change_7d.toFixed(1) + '%</span>';
      var age = r.age_days === null ? '—'
        : r.age_days >= 365 ? (r.age_days / 365).toFixed(1) + 'y' : r.age_days + 'd';
      return '<tr data-slug="' + esc(r.slug) + '"><td class="rank">' + r.rank + '</td>' +
        '<td><span class="name">' + esc(r.name) + '</span> ' +
        (r.watchlist ? '<span class="badge b-watch">watchlist</span>' : '') +
        '<br><span class="slug">' + esc(r.slug) + ' · ' + esc(r.chains.slice(0, 3).join(', ')) +
        '</span></td><td>' + esc(r.category || '—') + '</td>' +
        '<td class="num">' + fmt(r.tvl_usd) + '</td><td class="num">' + chg + '</td>' +
        '<td class="num">' + age + '</td>' +
        '<td class="num"><b>' + fmt(r.implied_value_usd) + '</b></td>' +
        '<td class="num">×' + r.implied_multiple + '</td>' +
        '<td class="num"><span class="bar"><i style="width:' + Math.round(r.readiness * 100) +
        '%"></i></span> ' + Math.round(r.readiness * 100) + '%</td>' +
        '<td class="mut">' + r.rank_lo + '–' + r.rank_hi + '</td>' +
        '<td class="num">$' + r.economics.net_per_hour_usd + '</td>' +
        '<td><span class="badge b-' + r.economics.verdict.toLowerCase() + '">' +
        r.economics.verdict + '</span></td></tr>';
    }).join('');
    $('count').textContent = rows.length + ' of ' + R.rows.length + ' pre-token protocols';
    $('empty').hidden = rows.length > 0;
    Array.prototype.forEach.call(document.querySelectorAll('#rows tr[data-slug]'), function (tr) {
      tr.addEventListener('click', function () { openDetail(tr.getAttribute('data-slug')); });
    });
  }

  function openDetail(slug) {
    var r = R.rows.filter(function (x) { return x.slug === slug; })[0];
    if (!r) return;
    var e = r.economics;
    $('detail-sub').textContent = 'Rank #' + r.rank + ' · rank range ' + r.rank_lo + '–' + r.rank_hi +
      (r.watchlist ? ' · watchlist' : ' · early, below the floor');
    $('detail-title').textContent = r.name;
    $('detail-meta').textContent = (r.category || 'Uncategorised') + ' · ' + r.chains.join(', ') +
      ' · records no token';
    $('detail-model').innerHTML = '<div class="kv">' +
      '<div><span>TVL</span><b>' + fmt(r.tvl_usd) + '</b></div>' +
      '<div><span>Conditional value</span><b>' + fmt(r.conditional_value_usd) + '</b></div>' +
      '<div><span>Readiness</span><b>' + Math.round(r.readiness * 100) + '%</b></div>' +
      '<div><span>Implied value</span><b>' + fmt(r.implied_value_usd) + '</b></div>' +
      '<div><span>Implied ×TVL</span><b>×' + r.implied_multiple + '</b></div>' +
      '<div><span>Ticket</span><b>' + fmt(e.ticket_usd) + '</b></div>' +
      '<div><span>Expected gross (scenario)</span><b>' + fmt(e.expected_gross_usd) + '</b></div>' +
      '<div><span>Net $/hour · verdict</span><b>$' + e.net_per_hour_usd + ' · ' + e.verdict + '</b></div>' +
      '</div><p class="note">Conditional value is the ridge model\'s market-cap estimate if a token ' +
      'launched at today\'s record; implied value applies the bounded readiness factor ×' +
      r.model.readiness_factor + '. Costs: setup $' + e.setup_cost_usd + ', then $' +
      e.weekly_cost_usd + '/week, ' + e.hours_total + ' hours over 26 weeks.</p>';
    $('detail-steps').innerHTML = r.farm_steps.map(function (s) {
      return '<li>' + esc(s) + '</li>';
    }).join('');
    $('detail').showModal();
  }
  $('detail-close').addEventListener('click', function () { $('detail').close(); });

  $('q').addEventListener('input', function () { state.q = this.value.trim().toLowerCase(); render(); });
  $('category').addEventListener('change', function () { state.category = this.value; render(); });
  $('chain').addEventListener('change', function () { state.chain = this.value; render(); });
  $('verdict').addEventListener('change', function () { state.verdict = this.value; render(); });
  $('watch-only').addEventListener('change', function () { state.watchOnly = this.checked; render(); });
  $('clear').addEventListener('click', function () {
    state.q = state.category = state.chain = state.verdict = ''; state.watchOnly = false;
    $('q').value = ''; $('category').value = ''; $('chain').value = '';
    $('verdict').value = ''; $('watch-only').checked = false; render();
  });
  function setView(view) {
    state.view = view;
    $('tab-board').setAttribute('aria-pressed', view === 'board');
    $('tab-live').setAttribute('aria-pressed', view === 'live');
    render();
  }
  $('tab-board').addEventListener('click', function () { setView('board'); });
  $('tab-live').addEventListener('click', function () { setView('live'); });

  // Deep links for screenshots: #detail=<slug>, #filter=<category>, #live
  var hash = location.hash.slice(1);
  if (hash === 'live') setView('live');
  else if (hash.indexOf('detail=') === 0) { render(); openDetail(decodeURIComponent(hash.slice(7))); }
  else if (hash.indexOf('filter=') === 0) {
    state.category = decodeURIComponent(hash.slice(7));
    $('category').value = state.category; render();
  } else render();
})();
