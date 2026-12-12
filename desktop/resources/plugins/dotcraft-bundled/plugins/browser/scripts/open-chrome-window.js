#!/usr/bin/env node
const { spawn } = require('child_process');
const { BROWSERS, chooseProfile, findExecutable, selectedFamily, setupContext, userDataDir } = require('./browser-setup.js');

const asJson = process.argv.includes('--json');
const dryRun = process.argv.includes('--dry-run') || process.argv.includes('--check');
const family = selectedFamily(process.argv);
const context = setupContext();
const browser = BROWSERS[family];

function isExtensionsUrl(arg) {
  const lower = arg.toLowerCase();
  return lower === browser.extensionsUrl || lower.startsWith(`${browser.extensionsUrl}/`) || lower.startsWith(`${browser.extensionsUrl}?`);
}

const urlArg = process.argv.find((arg) => /^https?:\/\//i.test(arg) || isExtensionsUrl(arg) || arg === 'about:blank');
const targetUrl = urlArg || 'about:blank';
const executablePath = findExecutable(family, context);
const root = userDataDir(family, context);
const profile = chooseProfile(family, root, context);
const launchArgs = [`--profile-directory=${profile}`, targetUrl];
const result = { ok: Boolean(executablePath), browser: family, executablePath, url: targetUrl, profile, userDataDir: root, launchArgs, opened: false };

if (result.ok && !dryRun) {
  const child = spawn(executablePath, launchArgs, { detached: true, stdio: 'ignore' });
  child.unref();
  result.opened = true;
}

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else if (!result.ok) {
  console.log(`${browser.displayName} was not found in standard install locations.`);
} else if (dryRun) {
  console.log(`${browser.displayName} is available at ${executablePath}.`);
} else {
  console.log(`Opened ${targetUrl} in ${browser.displayName}.`);
}

process.exit(result.ok ? 0 : 1);
