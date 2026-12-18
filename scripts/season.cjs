const fs = require('node:fs/promises');
const path = require('node:path');
const { spawn, execFileSync } = require('node:child_process');
const { ROOT } = require('./import-sr.cjs');
const { seasonOptions } = require('./season-options.cjs');
function run(command, args, cwd = ROOT) {
  console.log(`\n> ${command} ${args.join(' ')}`);
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, stdio: 'inherit', env: { ...process.env, SOMMARPRAT_DEFER_UI_EXPORT: '1' } });
    child.on('error', reject);
    child.on('exit', (code, signal) => code === 0 ? resolve() : reject(new Error(`${command} stopped (${signal ?? code}). Fix the reported problem and rerun the same season command to resume.`)));
  });
}
function git(ui, args) { return execFileSync('git', args, { cwd: ui, encoding: 'utf8' }).trim(); }
async function main() {
  const options = seasonOptions(process.argv.slice(2));
  const years = options.years.map(String);
  if (options.plan) {
    console.log(`Years: ${years.join(', ')}\nUI: ${options.ui}\nPortrait mode: ${options.episodeImages ? 'always use episode pages' : 'automatic floral fallback'}\nSteps: SR import → episode-page portraits → Spotify matching/creation + portrait uploads → year covers → all-year statistics/UI export → UI checks/build${options.publish ? ' → commit/push main to deploy on Vercel' : ''}\nSpotify login is required if no saved session exists. No work performed.`);
    return;
  }
  await fs.access(path.join(options.ui, 'package.json'));
  await fs.access(path.join(ROOT, '.env'));
  if (options.publish && (git(options.ui, ['branch', '--show-current']) !== 'main' || git(options.ui, ['status', '--porcelain']))) {
    throw new Error('--publish requires the UI repository on main with a clean working tree.');
  }
  const python = path.join(ROOT, '.venv/bin/python');
  try { await fs.access(python); }
  catch { await run('python3', ['-m', 'venv', '.venv']); }
  await run(python, ['-m', 'pip', 'install', '-r', 'python/requirements.txt']);
  await run(process.execPath, ['scripts/import-sr.cjs', ...years]);
  await run(process.execPath, ['scripts/refresh-portraits.cjs', ...years, ...(options.episodeImages ? ['--episode-images'] : [])]);
  await run(process.execPath, ['scripts/import-spotify.cjs', '--create', ...years]);
  await run(python, ['python/thumbnails.py', ...years]);
  await run(process.execPath, ['scripts/export-ui.cjs', options.ui, ...years]);
  await run('npm', ['ci', '--no-audit', '--no-fund'], options.ui);
  for (const script of ['typecheck', 'lint', 'test', 'build']) await run('npm', ['run', script], options.ui);
  if (options.publish) {
    await run('git', ['add', '--', 'public/data', 'public/hosts', ...years.map(year => `public/thumbnails/${year}.jpg`)], options.ui);
    if (git(options.ui, ['diff', '--cached', '--name-only'])) {
      await run('git', ['commit', '-m', `Update Sommarprat archive for ${years.join(', ')}`], options.ui);
      await run('git', ['push', 'origin', 'main'], options.ui);
    }
    console.log('UI data is pushed. Vercel will build the configured production branch; check its deployment status in the dashboard.');
  } else console.log('Season complete locally. Commit and push the UI changes to deploy, or use --publish on a clean main branch on the next run.');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
