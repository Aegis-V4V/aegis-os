import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const BANNED = [
  'leverage',
  'seamless',
  'robust',
  'delve',
  'synergy',
  'game-changer',
  'game changer',
  'cutting-edge',
  'cutting edge',
  'next-gen',
  'world-class',
  'best-in-class',
  'holistic',
  'streamline',
  'revolutionary',
  'paradigm',
  'empower',
  'ecosystem',
  'foster',
  'turnkey',
  'unleash',
];

function bannedHits(text: string): string[] {
  const lower = text.toLowerCase();
  return BANNED.filter((term) => {
    const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`\\b${escaped}`, 'i').test(lower);
  });
}

describe('public site', () => {
  it('builds a 1200x630 card with Open Graph, Twitter, and Alan Woodyard attribution', () => {
    execFileSync(process.execPath, ['scripts/build-site.mjs'], {
      cwd: root,
      stdio: 'pipe',
    });

    const html = readFileSync(join(root, 'site/index.html'), 'utf8');
    const png = readFileSync(join(root, 'site/og-image.png'));
    const readme = readFileSync(join(root, 'README.md'), 'utf8');
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    const site = JSON.parse(readFileSync(join(root, 'site/site.json'), 'utf8'));

    assert.equal(png[0], 0x89);
    assert.equal(png.subarray(1, 4).toString('ascii'), 'PNG');
    assert.equal(png.readUInt32BE(16), 1200);
    assert.equal(png.readUInt32BE(20), 630);
    assert.equal(png[24], 8);
    assert.equal(png[25], 2);

    const idatLength = png.readUInt32BE(33);
    const inflated = inflateSync(png.subarray(41, 41 + idatLength));
    assert.equal(inflated.length, (1200 * 3 + 1) * 630);

    for (const tag of [
      'property="og:title"',
      'property="og:description"',
      'property="og:type" content="website"',
      'property="og:url" content="https://aegis-os.space/"',
      'property="og:image" content="https://aegis-os-site.pages.dev/og-image.png"',
      'property="og:image:width" content="1200"',
      'property="og:image:height" content="630"',
      'property="og:image:alt"',
      'name="twitter:card" content="summary_large_image"',
      'name="twitter:title"',
      'name="twitter:description"',
      'name="twitter:image" content="https://aegis-os-site.pages.dev/og-image.png"',
      'name="author" content="Alan Woodyard"',
      'https://alanwoodyard.com',
    ]) {
      assert.equal(html.includes(tag), true, tag);
    }

    assert.equal(site.owner, 'Alan Woodyard');
    assert.equal(pkg.author, 'Alan Woodyard');
    assert.equal(html.split('Alan Woodyard').length > 2, true);

    for (const [label, text] of [
      ['site/index.html', html],
      ['README.md', readme],
      ['package.json', JSON.stringify(pkg)],
      ['site/site.json', JSON.stringify(site)],
    ] as const) {
      assert.equal(text.includes('\u2014'), false, `${label} em dash`);
      assert.equal(text.includes('\u2013'), false, `${label} en dash`);
      assert.deepEqual(bannedHits(text), [], label);
    }
  });
});
