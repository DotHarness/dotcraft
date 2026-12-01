#!/usr/bin/env node
const { BROWSERS, FAMILIES, findExecutable, setupContext } = require('./browser-setup.js');

const asJson = process.argv.includes('--json');
const context = setupContext();

const browsers = FAMILIES
  .map((family) => ({ family, name: BROWSERS[family].displayName, executablePath: findExecutable(family, context) }))
  .filter((browser) => browser.executablePath);

const result = {
  ok: browsers.length > 0,
  browsers
};

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else if (result.ok) {
  for (const browser of browsers) console.log(`${browser.name}: ${browser.executablePath}`);
} else {
  console.log('No supported browser was found in standard install locations.');
}

process.exit(result.ok ? 0 : 1);
