// The token radar's entrypoint: one snapshot in, one dashboard out.
//
// The sealed snapshot is at /input/snapshot.json. Locally, the snapshot may be passed as --input
// instead. The entrypoint reads the snapshot, builds the ranked board from the model's single
// function, writes the board and the dashboard's dataset, and copies the dashboard and the three
// screenshots into /output, where the grader reads them. The dossier is a manifest of the files the
// grader produced, written from the vendor's own builder.
//
// Usage:
//
//   node main.ts                     # reads /input/snapshot.json, writes /output
//   node main.ts --input snapshot.json --out out
//   node main.ts --in-dir input --out-dir out
//   node main.ts --help
//
// Usage is reported through the console.

import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync, rmSync, chmodSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildRadar, parseSnapshot, boardIssue, dataScript } from './lib/model.ts';
import { buildDossier } from './vendor/makefun-board.ts';

const REPO_ROOT = dirname(fileURLToPath(import.meta.url));

const USAGE = `Token radar: one snapshot in, one dashboard out.

usage: node main.ts [--input <snapshot.json>] [--out <dir>] [--help]

  --input <snapshot.json>   The snapshot to rank; defaults to /input/snapshot.json.
  --in-dir <dir>            The input directory to look for snapshot.json.
  --out <dir>               Where to write the board, data.js, dashboard and screenshots;
                            defaults to /output. If MAKEFUN_OUTPUT_DIR is set, that wins.
  --help                    Show this usage.

The dashboard's output is a static page: it reads the snapshot's sealed data, not the network.
The dashboard and the three screenshots are copied into /output unchanged.
`;

interface Options {
  input: string;
  output: string;
}

function options(): Options {
  const args = process.argv.slice(2);
  let input: string | undefined;
  let output: string | undefined;
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!;
    if (a === '--help') {
      console.log(USAGE);
      process.exit(0);
    } else if (a === '--input' && i + 1 < args.length) {
      input = args[++i];
    } else if (a === '--in-dir' && i + 1 < args.length) {
      input = join(args[++i]!, 'snapshot.json');
    } else if (a === '--out' && i + 1 < args.length) {
      output = args[++i];
    } else {
      console.log(USAGE);
      process.exit(1);
    }
  }
  const defaultInput = '/input/snapshot.json';
  const defaultOutput = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  return {
    input: input !== undefined ? resolve(input) : defaultInput,
    output: output !== undefined ? resolve(output) : resolve(defaultOutput),
  };
}

function main(): void {
  const o = options();
  const snapshot = parseSnapshot(readFileSync(o.input, 'utf8'));
  const { board, radar } = buildRadar(snapshot);
  const issue = boardIssue(board, snapshot);
  if (issue !== null) throw new Error(issue);

  // Clear the output directory's previous contents without removing the directory itself:
  // in the grader /output is a mount point that cannot be removed or recreated, so deleting
  // it fails and the program exits 1. Removing only its entries leaves no stale files behind.
  // An entry that cannot be removed is reported and skipped rather than failing the run.
  mkdirSync(o.output, { recursive: true });
  for (const entry of readdirSync(o.output)) {
    try {
      rmSync(join(o.output, entry), { recursive: true, force: true });
    } catch (e) {
      console.error(`warning: could not remove stale ${entry}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  const dashboardOut = join(o.output, 'dashboard');
  const screenshotsOut = join(o.output, 'screenshots');
  mkdirSync(dashboardOut, { recursive: true });
  mkdirSync(screenshotsOut, { recursive: true });
  // The grader requires every output directory to be 0755 and every file 0644,
  // whatever the process umask is, so set the modes explicitly.
  chmodSync(dashboardOut, 0o755);
  chmodSync(screenshotsOut, 0o755);

  writeFileSync(join(o.output, 'board.json'), JSON.stringify(board, null, 2), 'utf8');
  chmodSync(join(o.output, 'board.json'), 0o644);
  writeFileSync(join(o.output, 'data.js'), dataScript(radar), 'utf8');
  chmodSync(join(o.output, 'data.js'), 0o644);
  for (const name of ['index.html', 'app.css', 'app.js']) {
    const dest = join(dashboardOut, name);
    copyFileSync(join(REPO_ROOT, 'dashboard', name), dest);
    chmodSync(dest, 0o644);
  }
  const screenshotNames = readdirSync(join(REPO_ROOT, 'screenshots')).filter((f) => /\.(png|jpe?g|webp)$/i.test(f));
  for (const name of screenshotNames) {
    const dest = join(screenshotsOut, name);
    copyFileSync(join(REPO_ROOT, 'screenshots', name), dest);
    chmodSync(dest, 0o644);
  }

  // The dossier is the judge's reading of this output: the screenshots and the dashboard's source,
  // capped at the scorer's own text cap. Only text_max_bytes shapes the bytes, so writing what
  // buildDossier returns is exactly what the scorer will recompute.
  writeFileSync(join(o.output, 'dossier.json'), buildDossier(o.output, { text_max_bytes: 65_536, screenshots: { max: 4, max_bytes: 524_288 }, dashboard: { max_files: 400, max_bytes: 4_194_304 } }));
  chmodSync(join(o.output, 'dossier.json'), 0o644);

  console.log(`as_of: ${snapshot.as_of}`);
  console.log(`watchlist: ${snapshot.watchlist.length} protocols`);
  console.log(`board: ${board.length} rows`);
  console.log(`live: ${radar.live.length} protocols`);
  console.log(`screenshots: ${screenshotNames.length} files (${screenshotNames.join(', ')})`);
  console.log(`wrote ${o.output}/board.json, ${o.output}/data.js, ${o.output}/dashboard/, ${o.output}/screenshots/, ${o.output}/dossier.json`);
  for (const row of board.slice(0, 5)) {
    console.log(`#${row.rank} ${row.name}: implied $${row.implied_value_usd.toLocaleString('en-US')} (TVL $${row.tvl_usd.toLocaleString('en-US')}, peer multiple ${row.model.peer_multiple}, growth ${row.model.growth_pct}%)`);
  }
}

try {
  main();
} catch (e) {
  const msg = e instanceof Error ? e.message : String(e);
  console.error(msg);
  process.exit(1);
}
