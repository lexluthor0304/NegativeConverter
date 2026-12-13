import { chromium } from 'playwright-core';
import { SCANS } from './scan-cells-smoke.mjs';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import assert from 'node:assert/strict';
const source = mkdtempSync(join(tmpdir(), 'nc-strips-'));
try {
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const page = await browser.newPage();
    const strips = await page.evaluate(
      '(async()=>Promise.all((await ' +
        SCANS +
        '.files()).map(file=>new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result.split(",")[1]);reader.readAsDataURL(file);}))))()'
    );
    strips.forEach((s, i) => writeFileSync(join(source, i + '.png'), Buffer.from(s, 'base64')));
  } finally {
    await browser.close();
  }
  const cmd = process.argv[2] ? resolve(process.argv[2]) : process.execPath;
  const args = process.argv[2] ? [] : [join(import.meta.dirname, 'agent.mjs')];
  const result = JSON.parse(
    execFileSync(
      cmd,
      [
        ...args,
        '--input',
        source,
        '--output',
        join(source, 'results'),
        '--film',
        'color',
        '--split',
        '--format',
        'jpeg',
        '--contact'
      ],
      { encoding: 'utf8', timeout: 240000 }
    )
  );
  assert.equal(result.files.length, 32);
  assert.ok(
    result.files.every((f) => f.cell && f.status === 'exported' && readFileSync(f.output).readUInt16BE() === 0xffd8)
  );
  assert.equal(JSON.parse(readFileSync(result.project)).files.filter((f) => f.scanCell?.parent.hash).length, 32);
  assert.equal(result.sheets.length, 1);
  console.log('Four multi-frame strips → 32 positives and project entries');
} finally {
  rmSync(source, { recursive: true, force: true });
}
