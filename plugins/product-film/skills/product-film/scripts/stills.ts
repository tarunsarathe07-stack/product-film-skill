import { mkdirSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join, resolve } from "node:path";

import { bundle } from "@remotion/bundler";
import { openBrowser, renderStill, selectComposition } from "@remotion/renderer";

/**
 * Review stills: bundles once, then renders each frame as a PNG (at the
 * composition's preview fps, 60 by default). Much faster than one
 * `npx remotion still` per frame, which re-bundles every time. All frames share
 * one browser and render several at a time.
 *
 *   bun scripts/stills.ts <out dir> <frame>... --composition MyFilm [--debug] [--props '{"fps":60}'] [--concurrency 6]
 *
 * `--debug` passes `debug: true`, so a TargetLog prints every [data-target] box into the frame.
 * `--concurrency` defaults to half the CPU cores, at most 8. Use 1 for scenes that need the whole GPU.
 * Uses ../webpack-override.ts when the project has one (Tailwind, path aliases).
 */
const args = process.argv.slice(2);
const flag = (name: string) => {
  const index = args.indexOf(name);
  if (index === -1) return undefined;
  const value = args[index + 1];
  args.splice(index, 2);
  return value;
};
const composition = flag("--composition");
const extraProps = JSON.parse(flag("--props") ?? "{}");
const concurrency = Number(flag("--concurrency") ?? Math.min(8, Math.max(1, Math.floor(availableParallelism() / 2))));
if (!Number.isInteger(concurrency) || concurrency < 1) throw new Error("--concurrency must be a whole number, 1 or more");
const debug = args.includes("--debug");
const [dir, ...frames] = args.filter((arg) => arg !== "--debug");
if (!dir || frames.length === 0 || !composition) throw new Error("Usage: bun scripts/stills.ts <out dir> <frame>... --composition <Id> [--debug] [--props '{}'] [--concurrency <n>]");

const root = resolve(import.meta.dirname, "..");
const out = resolve(dir);
mkdirSync(out, { recursive: true });
const webpackOverride = await import(join(root, "webpack-override.ts")).then((module) => module.webpackOverride).catch(() => undefined);
const serveUrl = await bundle({ entryPoint: join(root, "src/index.ts"), webpackOverride, publicDir: join(root, "public"), symlinkPublicDir: true });
const inputProps = { fps: 60, ...extraProps, debug };
const browser = await openBrowser("chrome");
try {
  const selected = await selectComposition({ serveUrl, id: composition, inputProps, puppeteerInstance: browser });
  const queue = [...frames];
  const worker = async () => {
    for (let frame = queue.shift(); frame !== undefined; frame = queue.shift()) {
      const output = join(out, `f${frame}.png`);
      await renderStill({ serveUrl, composition: selected, inputProps, frame: Number(frame), output, overwrite: true, puppeteerInstance: browser });
      console.log(output);
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, frames.length) }, worker));
} finally {
  await browser.close({ silent: true });
}
