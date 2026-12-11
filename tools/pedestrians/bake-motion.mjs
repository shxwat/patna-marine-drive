import { spawnSync } from 'node:child_process';
import { mkdtemp, rename, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { ROOT, launch, openPage } from '../headless.mjs';

const mode = process.argv.includes('--scans') ? 'scans' : process.argv.includes('--adults') ? 'adults' : '';
const folder = mode ? 'assets/pedestrians/' + mode : 'assets/pedestrians';
const scratch = await mkdtemp(path.join(os.tmpdir(), 'patna-npc-motion-'));
const { browser, context } = await launch();
try {
  const { page, errors } = await openPage(context, 'tools/bake-crowd-motion.html?npc=' + mode);
  const download = page.waitForEvent('download', { timeout: 180_000 });
  await page.getByRole('button', { name: 'Bake crowd motion' }).click();
  const file = path.join(scratch, 'motion.bin.gz');
  const failed = page.waitForEvent('pageerror', { timeout: 180_000 }).then(error => { throw error; });
  await (await Promise.race([download, failed])).saveAs(file);
  if (errors.length) throw new Error(errors.join('\n'));
  const pack = spawnSync(process.execPath, [path.join(ROOT, 'tools/assets/pack-motion.mjs'), file], { stdio: 'inherit' });
  if (pack.status !== 0) throw new Error('Motion pack compression failed.');
  await rename(file, path.join(ROOT, folder + '/motion.bin.gz'));
} finally {
  await browser.close();
  await rm(scratch, { recursive: true, force: true });
}
