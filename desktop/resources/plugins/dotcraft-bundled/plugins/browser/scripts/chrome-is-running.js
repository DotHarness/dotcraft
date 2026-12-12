#!/usr/bin/env node
const { execFileSync } = require('child_process');
const { BROWSERS, platformDescriptor, selectedFamily, setupContext } = require('./browser-setup.js');

const asJson = process.argv.includes('--json');
const family = selectedFamily(process.argv);
const context = setupContext();
const browser = BROWSERS[family];

function processLines(command, args) {
  try {
    const output = execFileSync(command, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function runningProcesses() {
  return platformDescriptor(family, context).processNames.flatMap((name) => context.platform === 'win32'
    ? processLines('tasklist.exe', ['/FI', `IMAGENAME eq ${name}`, '/FO', 'CSV', '/NH'])
      .filter((line) => line.toLowerCase().startsWith(`"${name.toLowerCase()}"`))
    : processLines('pgrep', ['-x', name]));
}

const processes = runningProcesses();
const result = {
  ok: processes.length > 0,
  browser: family,
  running: processes.length > 0,
  processCount: processes.length
};

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else if (result.running) {
  console.log(`${browser.displayName} is running (${result.processCount} process${result.processCount === 1 ? '' : 'es'} found).`);
} else {
  console.log(`${browser.displayName} does not appear to be running.`);
}

process.exit(result.ok ? 0 : 1);
