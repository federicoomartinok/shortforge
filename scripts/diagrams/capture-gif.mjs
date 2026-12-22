#!/usr/bin/env node
// Makes one looping GIF per diagram and language, for places that cannot show
// an animated SVG. Plays nothing: it seeks the animation and takes stills.
//
//   npm ci                               # playwright is a pinned devDependency
//   npx playwright install chromium      # or pass --channel msedge|chrome
//   npm run diagrams:gif -- --channel msedge
//   npm run diagrams:gif -- --only roles-cards --out <dir>   # a preview
//
// Needs FFmpeg. Uses gifski instead of the FFmpeg palette when it is installed.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ffmpegPipe } from '../../cli/lib/engine.mjs';
import { fileName, LANGUAGES, specs } from './build.mjs';

const WIDTH = 800;
const FPS = 12;
const { values } = parseArgs({
  options: { channel: { type: 'string' }, only: { type: 'string' }, out: { type: 'string' } },
});
const { chromium } = await import('playwright').catch(() => {
  throw new Error('playwright is not installed: run npm ci (with dev dependencies)');
});
const dir = fileURLToPath(new URL('../../assets/diagrams/', import.meta.url));
const out = values.out ?? join(dir, 'gif');
mkdirSync(out, { recursive: true });
const gifski = spawnSync('gifski', ['--version']).status === 0;
const browser = await chromium.launch({ channel: values.channel });

for (const spec of specs().filter((s) => !values.only || s.name === values.only)) {
  const width = spec.gifWidth ?? WIDTH;
  for (const language of spec.languages ?? LANGUAGES) {
    const frames = mkdtempSync(join(tmpdir(), 'sf-gif-'));
    const page = await browser.newPage({
      viewport: { width, height: Math.round((spec.height * width) / spec.width) },
      reducedMotion: 'no-preference',
    });
    await page.goto(new URL(`../../assets/diagrams/${fileName(spec.name, language)}`, import.meta.url).href);
    // Fit the SVG to the viewport.
    await page.evaluate(() => {
      document.documentElement.setAttribute('width', '100%');
      document.documentElement.setAttribute('height', '100%');
    });
    for (let frame = 0; frame < spec.seconds * FPS; frame += 1) {
      await page.evaluate((time) => {
        document.documentElement.pauseAnimations();
        document.documentElement.setCurrentTime(time);
        for (const animation of document.getAnimations()) {
          animation.pause();
          animation.currentTime = time * 1000;
        }
      }, frame / FPS);
      await page.screenshot({ path: join(frames, `${String(frame).padStart(3, '0')}.png`) });
    }
    await page.close();

    const gif = join(out, `${spec.name}${language === 'en' ? '' : `.${language}`}.gif`);
    if (gifski) {
      const pngs = readdirSync(frames).map((f) => join(frames, f));
      const run = spawnSync('gifski', ['--fps', String(FPS), '--width', String(width), '-o', gif, ...pngs]);
      if (run.status !== 0) throw new Error(`gifski failed: ${run.stderr}`);
    } else {
      const encoder = ffmpegPipe([
        '-y', '-filter_threads', '2', '-threads', '2', '-framerate', String(FPS), '-i', join(frames, '%03d.png'),
        '-vf', 'split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
        '-threads', '2', '-loop', '0', gif,
      ]);
      encoder.stdin.end();
      await encoder.done;
    }
    rmSync(frames, { recursive: true, force: true });
    console.log(`wrote ${gif} (${Math.round(statSync(gif).size / 1024)} KB, ${gifski ? 'gifski' : 'ffmpeg'})`);
  }
}
await browser.close();
