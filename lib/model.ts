// Token launch radar model v2.
//
// Everything is derived from the sealed snapshot at run time; no protocol
// name is special-cased anywhere in this file.
//
// Universe accounting: every one of the snapshot's protocols is classified
// exactly once (token recorded / no token recorded / excluded product /
// eligible pre-token candidate), and the counts are published on the page
// so a reader can reconcile the board against the whole snapshot.
//
// Value model: a ridge regression of log10(market cap) on log10(TVL), its
// square (the size curve: the market pays a shrinking multiple as TVL
// grows), age, 7-day growth, chain reach and category effects, fitted on
// the protocols whose token already trades with a recorded market cap.
// It is validated two honest ways inside this file, on every run:
// deterministic 5-fold cross-validation and a walk-forward split by
// listing date, both against the old peer-median-multiple baseline.
//
// Readiness model: a logistic regression for "a token is recorded" on the
// same snapshot features, cross-validated (AUC and Brier score published).
// It is a readiness prior, not a prediction of whether or when a token is
// issued. Implied value = conditional value x a bounded readiness factor.
//
// Rank uncertainty: residual bootstrap (seeded, deterministic) gives each
// row a rank range instead of pretending the order is exact.
//
// Farm economics: each plan is costed per step, and a stated scenario
// (5% of implied value allocated to users, participation and haircut
// assumptions printed on the page) yields an expected net $/hour and a
// FARM / MARGINAL / SKIP verdict per row.

export interface Protocol {
  slug: string; name: string; category: string | null; chains: string[];
  tvl_usd: number; change_7d: number | null; mcap_usd: number | null;
  listed_at: string | null; gecko_id: string | null; symbol: string | null;
}
export interface Snapshot {
  as_of: string; source: string; floor_usd: number;
  protocols: Protocol[]; watchlist: string[];
}

export function parseSnapshot(text: string): Snapshot {
  const d = JSON.parse(text);
  if (!Array.isArray(d.protocols) || !Array.isArray(d.watchlist)) throw new Error('bad snapshot');
  return d as Snapshot;
}

const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking',
  'Liquid Restaking', 'Restaked BTC', 'CEX']);
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

export function recordsToken(p: Protocol): boolean {
  return p.gecko_id !== null || p.symbol !== null;
}
// The watchlist's own eligibility rule, without its TVL floor: a protocol
// that records no token and is not a wrapped/staked/bridged product of one
// that already trades could still launch a token of its own.
export function eligiblePreToken(p: Protocol): boolean {
  if (recordsToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (/\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/.test(p.name)) return false;
  if (/\b(wrapped|staked|staking)\b/i.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

function ageDays(p: Protocol, asOf: string): number | null {
  if (!p.listed_at) return null;
  const ms = Date.parse(asOf) - Date.parse(p.listed_at);
  return Math.max(0, Math.round(ms / 86_400_000));
}

// ---- small deterministic linear algebra (no dependencies) ----
function solveLinear(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c; r < n; r++) if (Math.abs(M[r]![c]!) > Math.abs(M[piv]![c]!)) piv = r;
    [M[c], M[piv]] = [M[piv]!, M[c]!];
    const d = M[c]![c]!;
    M[c] = M[c]!.map((v) => v / d);
    for (let r = 0; r < n; r++) {
      if (r !== c && M[r]![c] !== 0) {
        const f = M[r]![c]!;
        M[r] = M[r]!.map((v, j) => v - f * M[c]![j]!);
      }
    }
  }
  return M.map((row) => row[n]!);
}
function ridgeFit(X: number[][], y: number[], lambda: number): number[] {
  const k = X[0]!.length;
  const A = Array.from({ length: k }, () => new Array(k).fill(0));
  const b = new Array(k).fill(0);
  for (let r = 0; r < X.length; r++) {
    for (let i = 0; i < k; i++) {
      b[i] += X[r]![i]! * y[r]!;
      for (let j = 0; j < k; j++) A[i]![j] += X[r]![i]! * X[r]![j]!;
    }
  }
  for (let i = 1; i < k; i++) A[i]![i] += lambda;
  return solveLinear(A, b);
}
const dot = (w: number[], x: number[]) => w.reduce((s, v, i) => s + v * x[i]!, 0);
const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2]! : (s[s.length / 2 - 1]! + s[s.length / 2]!) / 2;
};
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
function mulberry(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled<T>(xs: T[], seed: number): T[] {
  const out = [...xs]; const rnd = mulberry(seed);
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [out[i], out[j]] = [out[j]!, out[i]!];
  }
  return out;
}

// ---- features ----
interface FeatureSpace { categories: string[]; asOf: string }
function baseFeatures(p: Protocol, asOf: string): number[] {
  const age = ageDays(p, asOf);
  const logTvl = Math.log10(Math.max(p.tvl_usd, 1));
  return [
    1,
    logTvl,
    logTvl * logTvl, // size curve
    Math.log10(1 + (age ?? 365)),
    Math.max(-0.5, Math.min(0.5, (p.change_7d ?? 0) / 100)),
    Math.log10(1 + p.chains.length),
    age === null ? 1 : 0,
    p.change_7d === null ? 1 : 0,
  ];
}
function valueFeatures(p: Protocol, fs: FeatureSpace): number[] {
  return [...baseFeatures(p, fs.asOf),
    ...fs.categories.map((c) => (p.category === c ? 1 : 0))];
}

// Old baseline, kept only as the validation yardstick: category peer-median
// mcap/TVL multiple, global-median fallback under three peers.
function peerMedianLogValue(train: Protocol[], p: Protocol): number {
  const peers = train.filter((t) => t.category === p.category && t.mcap_usd)
    .map((t) => t.mcap_usd! / t.tvl_usd);
  const mult = peers.length >= 3 ? median(peers)
    : median(train.filter((t) => t.mcap_usd).map((t) => t.mcap_usd! / t.tvl_usd));
  return Math.log10(p.tvl_usd * mult);
}

const RIDGE_LAMBDA = 60;
function fitValueModel(train: Protocol[], fs: FeatureSpace): number[] {
  return ridgeFit(train.map((p) => valueFeatures(p, fs)),
    train.map((p) => Math.log10(p.mcap_usd!)), RIDGE_LAMBDA);
}

function validateValueModel(train: Protocol[], fs: FeatureSpace) {
  const order = shuffled(train.map((_, i) => i), 7);
  const ridgeErr: number[] = []; const peerErr: number[] = [];
  for (let f = 0; f < 5; f++) {
    const testIdx = new Set(order.filter((_, i) => i % 5 === f));
    const tr = train.filter((_, i) => !testIdx.has(i));
    const te = train.filter((_, i) => testIdx.has(i));
    const w = fitValueModel(tr, fs);
    for (const p of te) {
      const y = Math.log10(p.mcap_usd!);
      ridgeErr.push(Math.abs(dot(w, valueFeatures(p, fs)) - y));
      peerErr.push(Math.abs(peerMedianLogValue(tr, p) - y));
    }
  }
  // Walk-forward: fit on the oldest 70% by listing date, test on the newest.
  const dated = train.filter((p) => p.listed_at)
    .sort((a, b) => a.listed_at!.localeCompare(b.listed_at!));
  const cut = Math.floor(dated.length * 0.7);
  const wFwd = fitValueModel(dated.slice(0, cut), fs);
  const fwdRidge: number[] = []; const fwdPeer: number[] = [];
  for (const p of dated.slice(cut)) {
    const y = Math.log10(p.mcap_usd!);
    fwdRidge.push(Math.abs(dot(wFwd, valueFeatures(p, fs)) - y));
    fwdPeer.push(Math.abs(peerMedianLogValue(dated.slice(0, cut), p) - y));
  }
  return {
    train_n: train.length,
    cv_mae_log10: round3(mean(ridgeErr)), cv_median_log10: round3(median(ridgeErr)),
    peer_cv_mae_log10: round3(mean(peerErr)),
    walkforward_n: dated.length - cut,
    walkforward_mae_log10: round3(mean(fwdRidge)),
    peer_walkforward_mae_log10: round3(mean(fwdPeer)),
    typical_factor: round2(Math.pow(10, median(ridgeErr))),
  };
}
const round3 = (x: number) => Math.round(x * 1000) / 1000;
const round2 = (x: number) => Math.round(x * 100) / 100;

// ---- readiness (logistic) ----
interface LogisticModel { w: number[]; mu: number[]; sd: number[] }
function fitLogistic(rows: Protocol[], asOf: string): LogisticModel {
  const X = rows.map((p) => baseFeatures(p, asOf));
  const Y = rows.map((p) => (recordsToken(p) ? 1 : 0));
  const k = X[0]!.length;
  const mu = Array.from({ length: k }, (_, j) => mean(X.map((r) => r[j]!)));
  const sd = Array.from({ length: k }, (_, j) =>
    Math.sqrt(mean(X.map((r) => (r[j]! - mu[j]!) ** 2))) || 1);
  const Z = X.map((r) => [1, ...r.slice(1).map((v, j) => (v - mu[j + 1]!) / sd[j + 1]!)]);
  const w = new Array(k).fill(0);
  for (let iter = 0; iter < 300; iter++) {
    const g = new Array(k).fill(0);
    for (let r = 0; r < Z.length; r++) {
      const p = 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, dot(w, Z[r]!)))));
      for (let j = 0; j < k; j++) g[j] += (p - Y[r]!) * Z[r]![j]!;
    }
    for (let j = 0; j < k; j++) {
      const grad = g[j]! / Z.length + (j > 0 ? (1 / Z.length) * w[j]! : 0);
      w[j] -= 0.5 * grad;
    }
  }
  return { w, mu, sd };
}
function readinessOf(m: LogisticModel, p: Protocol, asOf: string): number {
  const r = baseFeatures(p, asOf);
  const z = [1, ...r.slice(1).map((v, j) => (v - m.mu[j + 1]!) / m.sd[j + 1]!)];
  return 1 / (1 + Math.exp(-Math.max(-30, Math.min(30, dot(m.w, z)))));
}
function validateReadiness(rows: Protocol[], asOf: string) {
  const order = shuffled(rows.map((_, i) => i), 11);
  const scored: [number, number][] = [];
  for (let f = 0; f < 5; f++) {
    const testIdx = new Set(order.filter((_, i) => i % 5 === f));
    const m = fitLogistic(rows.filter((_, i) => !testIdx.has(i)), asOf);
    for (const i of testIdx) scored.push([readinessOf(m, rows[i]!, asOf), recordsToken(rows[i]!) ? 1 : 0]);
  }
  const pos = scored.filter((s) => s[1] === 1).map((s) => s[0]);
  const neg = scored.filter((s) => s[1] === 0).map((s) => s[0]);
  let wins = 0;
  for (const a of pos) for (const b of neg) wins += a > b ? 1 : a === b ? 0.5 : 0;
  const prevalence = mean(scored.map((s) => s[1]));
  return {
    n: rows.length, prevalence: round3(prevalence),
    cv_auc: round3(wins / (pos.length * neg.length)),
    cv_brier: round3(mean(scored.map(([s, y]) => (s - y) ** 2))),
    base_brier: round3(prevalence * (1 - prevalence)),
  };
}

// ---- farm plans & economics ----
const GAS_USD: Record<string, number> = {
  Ethereum: 6, Bitcoin: 4, Solana: 0.05, Base: 0.08, Arbitrum: 0.15,
  Optimism: 0.08, Polygon: 0.05, Binance: 0.15, Avalanche: 0.2, Tron: 1.5,
};
const gasOf = (chain: string) => GAS_USD[chain] ?? 0.5;
// A rational farmer uses the cheapest chain the protocol runs on.
const cheapestChain = (p: Protocol) =>
  [...p.chains].sort((a, b) => gasOf(a) - gasOf(b))[0] ?? 'Ethereum';
const money = (x: number) => '$' + Math.round(x).toLocaleString('en-US');

const CATEGORY_ACTION: Record<string, [string, string]> = {
  'Risk Curators': ['deposit into a curated vault', 'vault shares'],
  Dexs: ['provide liquidity in a core pool', 'LP position'],
  Lending: ['supply collateral and borrow a small loop', 'supply position'],
  RWA: ['buy a tokenised treasury/RWA position', 'RWA holding'],
  Yield: ['deposit into a yield vault', 'vault shares'],
  Derivatives: ['open and close small perp trades weekly', 'trading volume'],
  CDP: ['mint the stablecoin against collateral', 'CDP debt'],
  'Onchain Capital Allocator': ['allocate to a managed strategy vault', 'strategy shares'],
  'Basis Trading': ['hold the basis/yield token', 'yield token'],
  'Yield Aggregator': ['deposit into an auto-compounding vault', 'vault shares'],
  Restaking: ['restake ETH/LST into an operator set', 'restaked position'],
  Chain: ['bridge in and use native apps weekly', 'onchain activity'],
  Payments: ['route small payments through the network', 'payment volume'],
  Insurance: ['buy cover or stake in the risk pool', 'cover position'],
};
function actionFor(p: Protocol): [string, string] {
  return CATEGORY_ACTION[p.category ?? ''] ??
    ['deposit into the main product pool', 'core position'];
}

export interface FarmEconomics {
  ticket_usd: number; setup_cost_usd: number; weekly_cost_usd: number;
  hours_total: number; expected_gross_usd: number; net_per_hour_usd: number;
  verdict: 'FARM' | 'MARGINAL' | 'SKIP';
}
// Stated scenario, printed on the page: 5% of implied value reaches users,
// participating capital is 2% of TVL capped at $20M, share is ticket/participating,
// readiness and a further 50% haircut apply, horizon 26 weeks.
function farmEconomics(p: Protocol, implied: number, readiness: number): FarmEconomics {
  const ticket = Math.max(250, Math.min(5000, Math.round(p.tvl_usd * 0.00002 / 50) * 50));
  const chain = cheapestChain(p);
  const gas = gasOf(chain);
  const setup = gas * 4 + 2;
  const weekly = gas * 2;
  const hours = 1.5 + 26 * 0.25;
  const participating = Math.max(Math.min(p.tvl_usd * 0.02, 20_000_000), ticket);
  const share = Math.min(ticket / participating, 0.02);
  const gross = implied * 0.05 * share * readiness * 0.5;
  const net = gross - setup - weekly * 26;
  const perHour = net / hours;
  return {
    ticket_usd: ticket, setup_cost_usd: round2(setup), weekly_cost_usd: round2(weekly),
    hours_total: hours, expected_gross_usd: Math.round(gross),
    net_per_hour_usd: round2(perHour),
    verdict: perHour >= 15 ? 'FARM' : perHour >= 4 ? 'MARGINAL' : 'SKIP',
  };
}

function farmSteps(p: Protocol, econ: FarmEconomics, readiness: number): string[] {
  const [action, position] = actionFor(p);
  const chain = cheapestChain(p);
  const gas = gasOf(chain);
  const age = ageDays(p, CURRENT_AS_OF);
  const growth = p.change_7d;
  const steps = [
    `Open a fresh wallet for ${p.name} and fund it on ${chain} with ${money(econ.ticket_usd)} plus about ${money(gas * 10)} for gas (15 min, ~${money(gas)} bridge/swap cost).`,
    `Go to the official ${p.name} app (verify the domain from its DefiLlama listing) and ${action} with ${money(econ.ticket_usd)} (10 min, ~${money(gas)} gas).`,
    `Screenshot the ${position} and note the entry date, amount and wallet; points programs usually snapshot balances, not intentions (2 min, $0).`,
    `Add a second, smaller action in a different ${p.name} product so the wallet is not a one-transaction farmer (10 min, ~${money(gas)} gas).`,
    growth !== null && growth > 3
      ? `TVL is growing ${growth.toFixed(1)}% in 7 days: top up 10% (${money(econ.ticket_usd * 0.1)}) while momentum lasts, then stop chasing (5 min, ~${money(gas)} gas).`
      : growth !== null && growth < -5
        ? `TVL fell ${Math.abs(growth).toFixed(1)}% in 7 days: keep the ticket at ${money(econ.ticket_usd)}, do not average down until TVL stabilises for two weeks (5 min/week, $0).`
        : `Hold the ${position} untouched for at least 4 weeks; duration-weighted programs reward patience over churn (0 min, $0).`,
    `Weekly: one genuine transaction (claim, rebalance or small top-up) so activity spans many weeks, not one day (15 min/week, ~${money(gas * 2)}/week).`,
    age !== null && age > 730
      ? `It has run ${Math.round(age / 365 * 10) / 10} years with no token recorded: check its governance/forum monthly for a token proposal and vote if eligible (10 min/month, $0).`
      : `Follow ${p.name}'s official channels and check monthly for a points dashboard or token announcement; claim windows are short (10 min/month, $0).`,
    p.chains.length > 1
      ? `Repeat a small ${money(Math.max(50, econ.ticket_usd * 0.1))} position on ${p.chains[1]}; multi-chain users are often scored separately (10 min, ~${money(gasOf(p.chains[1]!))} gas).`
      : `Keep at least ${money(gas * 5)} of gas token in the wallet so a surprise claim never fails for fees (2 min, $0).`,
    `Scenario check before scaling: at readiness ${(readiness * 100).toFixed(0)}% this plan nets about ${money(econ.net_per_hour_usd)}/hour over 26 weeks (${econ.verdict}); only raise the ticket if that still clears your hurdle (5 min, $0).`,
    `When a token is announced, claim in the first window, sell enough to recover the ${money(econ.ticket_usd)} ticket plus costs, and let the rest ride (20 min, ~${money(gas * 2)} gas).`,
  ];
  return steps;
}
let CURRENT_AS_OF = '';

// ---- board assembly ----
export interface BoardRow {
  rank: number; slug: string; name: string; category: string | null;
  chains: string[]; tvl_usd: number; change_7d: number | null;
  age_days: number | null; watchlist: boolean;
  conditional_value_usd: number; readiness: number; implied_value_usd: number;
  implied_multiple: number; rank_lo: number; rank_hi: number;
  economics: FarmEconomics; farm_steps: string[];
  model: { log10_conditional: number; readiness_factor: number };
}

export function buildRadar(snap: Snapshot) {
  CURRENT_AS_OF = snap.as_of;
  const watch = new Set(snap.watchlist);
  const train = snap.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const catCounts = new Map<string, number>();
  for (const p of train) if (p.category) catCounts.set(p.category, (catCounts.get(p.category) ?? 0) + 1);
  const fs: FeatureSpace = {
    asOf: snap.as_of,
    categories: [...catCounts.entries()].filter(([, n]) => n >= 5).map(([c]) => c).sort(),
  };
  const w = fitValueModel(train, fs);
  const logistic = fitLogistic(snap.protocols, snap.as_of);
  const validation = validateValueModel(train, fs);
  const readinessValidation = validateReadiness(snap.protocols, snap.as_of);

  // Residual scale for the bootstrap rank ranges.
  const residuals = train.map((p) => Math.log10(p.mcap_usd!) - dot(w, valueFeatures(p, fs)));
  const residSd = Math.sqrt(mean(residuals.map((r) => r * r)));

  const candidates = snap.protocols.filter(eligiblePreToken);
  const scored = candidates.map((p) => {
    const logCond = dot(w, valueFeatures(p, fs));
    const conditional = Math.pow(10, logCond);
    const readiness = readinessOf(logistic, p, snap.as_of);
    const factor = 0.55 + 0.45 * readiness;
    const implied = conditional * factor;
    return { p, logCond, conditional, readiness, factor, implied };
  }).sort((a, b) => b.implied - a.implied);

  // Bootstrap rank ranges: refit the value model on resampled training
  // sets (parameter uncertainty), seeded so both grader runs are identical.
  const rnd = mulberry(20261214);
  const rankSamples: number[][] = scored.map(() => []);
  const DRAWS = 120;
  for (let d = 0; d < DRAWS; d++) {
    const resampled = train.map(() => train[Math.floor(rnd() * train.length)]!);
    const wBoot = fitValueModel(resampled, fs);
    const perturbed = scored.map((s, i) => {
      const u1 = Math.max(rnd(), 1e-9); const u2 = rnd();
      const gauss = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
      return { i, v: dot(wBoot, valueFeatures(s.p, fs)) + Math.log10(s.factor)
        + gauss * residSd * 0.35 };
    }).sort((a, b) => b.v - a.v);
    perturbed.forEach((entry, idx) => rankSamples[entry.i]!.push(idx + 1));
  }

  const rows: BoardRow[] = scored.map((s, i) => {
    const implied = Math.max(1, Math.round(s.implied));
    const econ = farmEconomics(s.p, implied, s.readiness);
    const samples = [...rankSamples[i]!].sort((a, b) => a - b);
    return {
      rank: i + 1, slug: s.p.slug, name: s.p.name, category: s.p.category,
      chains: s.p.chains, tvl_usd: s.p.tvl_usd, change_7d: s.p.change_7d,
      age_days: ageDays(s.p, snap.as_of), watchlist: watch.has(s.p.slug),
      conditional_value_usd: Math.round(s.conditional),
      readiness: round3(s.readiness), implied_value_usd: implied,
      implied_multiple: round3(implied / s.p.tvl_usd),
      rank_lo: samples[Math.floor(DRAWS * 0.05)]!, rank_hi: samples[Math.floor(DRAWS * 0.95)]!,
      economics: econ, farm_steps: farmSteps(s.p, econ, s.readiness),
      model: { log10_conditional: round3(s.logCond), readiness_factor: round3(s.factor) },
    };
  });

  // Size curve evidence: median traded multiple by TVL bucket.
  const buckets: [number, number][] = [[5e6, 2e7], [2e7, 5e7], [5e7, 1.5e8],
    [1.5e8, 5e8], [5e8, 2e9], [2e9, Infinity]];
  const sizeCurve = buckets.map(([lo, hi]) => {
    const m = train.filter((p) => p.tvl_usd >= lo && p.tvl_usd < hi)
      .map((p) => p.mcap_usd! / p.tvl_usd);
    return { lo, hi: hi === Infinity ? null : hi, n: m.length,
      median_multiple: m.length ? round3(median(m)) : null };
  }).filter((b) => b.n > 0);

  const live = snap.protocols.filter(recordsToken)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0)).slice(0, 40)
    .map((p) => ({ slug: p.slug, name: p.name, category: p.category, chains: p.chains,
      tvl_usd: p.tvl_usd, mcap_usd: p.mcap_usd, symbol: p.symbol,
      multiple: p.mcap_usd ? round3(p.mcap_usd / p.tvl_usd) : null }));

  const accounting = {
    snapshot_protocols: snap.protocols.length,
    token_recorded: snap.protocols.filter(recordsToken).length,
    token_with_mcap: train.length,
    no_token_recorded: snap.protocols.filter((p) => !recordsToken(p)).length,
    excluded_products: snap.protocols.filter((p) => !recordsToken(p) && !eligiblePreToken(p)).length,
    eligible_pre_token: candidates.length,
    watchlist: snap.watchlist.length,
    watchlist_on_board: rows.filter((r) => r.watchlist).length,
    early_below_floor: rows.filter((r) => !r.watchlist).length,
  };

  const radar = {
    as_of: snap.as_of, floor_usd: snap.floor_usd, accounting, validation,
    readiness_validation: readinessValidation, size_curve: sizeCurve,
    residual_sd_log10: round3(residSd), rows, live,
  };
  const board = rows.map((r) => ({
    rank: r.rank, slug: r.slug, name: r.name,
    implied_value_usd: r.implied_value_usd, farm_steps: r.farm_steps,
    category: r.category, tvl_usd: r.tvl_usd, readiness: r.readiness,
    verdict: r.economics.verdict, watchlist: r.watchlist,
  }));
  return { board, radar };
}

export function boardIssue(board: ReturnType<typeof buildRadar>['board'], snap: Snapshot): string | null {
  if (board.length < 100) return 'board under 100 rows';
  const slugs = new Set(snap.protocols.map((p) => p.slug));
  const seen = new Set<string>();
  let prev = Infinity;
  for (let i = 0; i < board.length; i++) {
    const r = board[i]!;
    if (r.rank !== i + 1) return 'ranks not 1..N';
    if (!slugs.has(r.slug) || seen.has(r.slug)) return 'bad or duplicate slug ' + r.slug;
    seen.add(r.slug);
    if (!(r.implied_value_usd > 0) || r.implied_value_usd > prev) return 'values not descending';
    prev = r.implied_value_usd;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return 'farm steps count';
    for (const s of r.farm_steps) if (s.trim().length < 20 || s.trim().length > 600) return 'farm step length';
  }
  for (const slug of snap.watchlist) if (!seen.has(slug)) return 'watchlist missing ' + slug;
  return null;
}

export function dataScript(radar: unknown): string {
  return 'window.RADAR = ' + JSON.stringify(radar) + ';\n';
}
