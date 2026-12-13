// Token launch radar v2 entrypoint: sealed snapshot in, dashboard out.
// Reads /input/snapshot.json (or --input), builds the ranked board with
// lib/model.ts, writes board.json + data.js, copies dashboard/ and
// screenshots/ into the output dir, and writes dossier.json with the
// vendor builder. Deterministic: two runs write identical bytes.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot, boardIssue, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const ROOT = dirname(fileURLToPath(import.meta.url));

function parseArgs(): { input: string; output: string } {
  const args = process.argv.slice(2);
  let input: string | undefined;
  let output: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--help') {
      console.log('usage: node main.ts [--input <snapshot.json>] [--out <dir>]');
      process.exit(0);
    } else if (a === '--input' && i + 1 < args.length) input = args[++i];
    else if (a === '--in-dir' && i + 1 < args.length) input = join(args[++i]!, 'snapshot.json');
    else if (a === '--out' && i + 1 < args.length) output = args[++i];
    else if (a === '--out-dir' && i + 1 < args.length) output = args[++i];
    else { console.error('unknown argument: ' + a); process.exit(1); }
  }
  return {
    input: input !== undefined ? resolve(input) : '/input/snapshot.json',
    output: output !== undefined ? resolve(output)
      : resolve(process.env.MAKEFUN_OUTPUT_DIR ?? '/output'),
  };
}

function main(): void {
  const { input, output } = parseArgs();
  const snapshot = parseSnapshot(readFileSync(input, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error('board invalid: ' + issue);

  mkdirSync(output, { recursive: true });
  // Clear contents, never the directory itself (/output is a mount point
  // in the grader; removing it fails and the run exits 1).
  for (const entry of readdirSync(output)) {
    try { rmSync(join(output, entry), { recursive: true, force: true }); }
    catch (e) { console.error('warning: could not remove stale ' + entry); }
  }
  const dashboardOut = join(output, 'dashboard');
  const screenshotsOut = join(output, 'screenshots');
  mkdirSync(dashboardOut, { recursive: true });
  mkdirSync(screenshotsOut, { recursive: true });
  chmodSync(dashboardOut, 0o755);
  chmodSync(screenshotsOut, 0o755);

  const write = (path: string, text: string) => {
    writeFileSync(path, text, 'utf8');
    chmodSync(path, 0o644);
  };
  write(join(output, 'board.json'), JSON.stringify(board, null, 2));
  write(join(output, 'data.js'), dataScript(radar));
  for (const name of readdirSync(join(ROOT, 'dashboard')).sort()) {
    const dest = join(dashboardOut, name);
    copyFileSync(join(ROOT, 'dashboard', name), dest);
    chmodSync(dest, 0o644);
  }
  const shots = readdirSync(join(ROOT, 'screenshots'))
    .filter((f) => /\.(png|jpe?g)$/i.test(f)).sort();
  for (const name of shots) {
    const dest = join(screenshotsOut, name);
    copyFileSync(join(ROOT, 'screenshots', name), dest);
    chmodSync(dest, 0o644);
  }
  write(join(output, 'dossier.json'), buildDossier(output, {
    text_max_bytes: 65_536,
    screenshots: { max: 4, max_bytes: 524_288 },
    dashboard: { max_files: 400, max_bytes: 4_194_304 },
  }));

  const a = radar.accounting;
  console.log(`snapshot ${snapshot.as_of}: ${a.snapshot_protocols} protocols, ` +
    `${a.token_recorded} token recorded, ${a.eligible_pre_token} eligible pre-token, ` +
    `watchlist ${a.watchlist_on_board}/${a.watchlist} on board`);
  console.log(`value model CV MAE log10 ${radar.validation.cv_mae_log10} ` +
    `(peer-median baseline ${radar.validation.peer_cv_mae_log10}); ` +
    `readiness AUC ${radar.readiness_validation.cv_auc}`);
  console.log(`board: ${board.length} rows, screenshots: ${shots.length}`);
  for (const row of radar.rows.slice(0, 5)) {
    console.log(`#${row.rank} ${row.name}: implied $${row.implied_value_usd.toLocaleString('en-US')} ` +
      `readiness ${(row.readiness * 100).toFixed(0)}% ${row.economics.verdict} ` +
      `$${row.economics.net_per_hour_usd}/h rank range ${row.rank_lo}-${row.rank_hi}`);
  }
}

try { main(); } catch (e) {
  console.error(e instanceof Error ? e.message : String(e));
  process.exit(1);
}
