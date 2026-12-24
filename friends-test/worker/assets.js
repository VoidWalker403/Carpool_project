// Loaded by the test harness and at build time. No filesystem access in production.
import { readFileSync } from 'node:fs';
import { buildSync } from 'esbuild';
const read = (name) => readFileSync(new URL(name, import.meta.url), 'utf8');
const rules = buildSync({
  stdin: { contents: read('rides.js'), sourcefile: 'rides.js' },
  bundle: true,
  format: 'iife',
  globalName: 'RideRules',
  target: 'es2022',
  write: false,
}).outputFiles[0].text;
export const client =
  "'use strict';\n" +
  rules +
  '\n' +
  read('client.js') +
  '\n' +
  read('safety-ui.js') +
  '\n' +
  read('planner.js');
export const layout = read('index.html');
export const styles = read('style.css') + '\n' + read('journeys.css');
export const sunset = readFileSync(new URL('jaipur.webp', import.meta.url)).toString('base64');
export const art = read('drive.svg');
export const mark = read('mark.svg');
