#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { BROWSERS, chooseProfile, extensionIdsForFamily, readJson, selectedFamily, setupContext, userDataDir } = require('./browser-setup.js');

const asJson = process.argv.includes('--json');
const metadata = JSON.parse(fs.readFileSync(path.join(__dirname, 'extension-id.json'), 'utf8'));
const family = selectedFamily(process.argv);
const context = setupContext();
const browser = BROWSERS[family];

function extensionVersionDirs(profileDir, extensionId) {
  const extensionDir = path.join(profileDir, 'Extensions', extensionId);
  if (!fs.existsSync(extensionDir)) return [];
  return fs.readdirSync(extensionDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

function extensionSetting(profileDir, extensionId) {
  for (const file of ['Secure Preferences', 'Preferences']) {
    const preferences = readJson(path.join(profileDir, file));
    const setting = preferences?.extensions?.settings?.[extensionId];
    if (setting) return setting;
  }
  return null;
}

function inspectCandidate(profileDir, extensionId) {
  const versions = extensionVersionDirs(profileDir, extensionId);
  const setting = extensionSetting(profileDir, extensionId);
  const installed = versions.length > 0 || setting != null;
  const disableReasons = Array.isArray(setting?.disable_reasons)
    ? setting.disable_reasons
    : setting?.disable_reasons ? [setting.disable_reasons] : [];
  const enabled = installed && setting?.state !== 0 && disableReasons.length === 0;
  return { extensionId, installed, enabled, versions };
}

const root = userDataDir(family, context);
const profile = chooseProfile(family, root, context);
const profileDir = path.join(root, profile);
const candidateIds = extensionIdsForFamily(metadata, family);
const inspections = candidateIds.map((id) => inspectCandidate(profileDir, id));
const matched = inspections.find((item) => item.installed && item.enabled)
  ?? inspections.find((item) => item.installed)
  ?? inspections[0]
  ?? { extensionId: metadata.extensionId, installed: false, enabled: false, versions: [] };
const { installed, enabled, versions } = matched;
const result = {
  ok: installed && enabled,
  browser: family,
  installed,
  enabled,
  extensionId: matched.extensionId,
  profile,
  profileDir,
  userDataDir: root,
  versions
};

if (asJson) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else if (result.ok) {
  console.log(`DotCraft extension is installed and enabled in ${browser.displayName} (${profile}).`);
} else if (installed) {
  console.log(`DotCraft extension is installed but disabled in ${browser.displayName} (${profile}).`);
} else {
  console.log(`DotCraft extension ${result.extensionId} was not found in ${browser.displayName} (${profile}).`);
}

process.exit(result.ok ? 0 : installed ? 1 : 2);
