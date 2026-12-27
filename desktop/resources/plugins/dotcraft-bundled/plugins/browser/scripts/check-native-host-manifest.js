#!/usr/bin/env node
const fs = require('fs');
const path = require('path');
const { FAMILIES, extensionIdsForFamily, extensionOrigins, nativeMessagingDestinations, readJson, selectedFamilies, setupContext } = require('./browser-setup.js');

const metadata = JSON.parse(fs.readFileSync(path.join(__dirname, 'extension-id.json'), 'utf8'));
const nativeHostScript = path.join(__dirname, 'native-host.mjs');

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

function checkDestination(destination, context) {
  const registeredPath = destination.registryKey ? context.queryRegistry(destination.registryKey) : null;
  const manifestPath = destination.registryKey ? registeredPath : destination.manifestPath;
  const exists = Boolean(manifestPath) && fs.existsSync(manifestPath);
  const manifest = exists ? readJson(manifestPath) : null;
  const origins = Array.isArray(manifest?.allowed_origins) ? manifest.allowed_origins : [];
  const expectedOrigins = extensionOrigins(extensionIdsForFamily(metadata, destination.family));
  const nameMatches = manifest?.name === metadata.extensionHostName;
  const allowedOriginMatches = expectedOrigins.length > 0 && expectedOrigins.every((origin) => origins.includes(origin));
  const hostPath = typeof manifest?.path === 'string' ? manifest.path : '';
  const hostExists = hostPath ? fs.existsSync(hostPath) : false;
  const wrapperText = hostExists ? readText(hostPath) : '';
  const wrapperPointsToNativeHost = wrapperText.includes(`"${nativeHostScript}"`);
  const wrapperHasElectronRunAsNode = wrapperText.includes('ELECTRON_RUN_AS_NODE=1');
  const wrapperValid = hostExists && wrapperPointsToNativeHost && wrapperHasElectronRunAsNode;
  const ok = exists && nameMatches && allowedOriginMatches && wrapperValid;
  return {
    ok,
    code: ok ? 'nativeHostReady' : (exists ? 'nativeHostNeedsRepair' : 'nativeHostMissing'),
    ...(destination.registryKey ? { registered: Boolean(registeredPath) } : {}),
    exists,
    nameMatches,
    allowedOriginMatches,
    hostExists,
    wrapperValid,
    wrapperPointsToNativeHost,
    wrapperHasElectronRunAsNode
  };
}

function checkNativeHostManifest({ families = FAMILIES, context = setupContext() } = {}) {
  const browsers = Object.fromEntries(nativeMessagingDestinations(families, metadata.extensionHostName, context)
    .map((destination) => [destination.family, checkDestination(destination, context)]));
  const failing = Object.values(browsers).find((result) => !result.ok);
  return { ok: !failing, code: failing?.code ?? 'nativeHostReady', browsers };
}

module.exports = { checkNativeHostManifest };

if (require.main === module) {
  const result = checkNativeHostManifest({ families: selectedFamilies(process.argv) });
  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(result, null, 2) + '\n');
  } else {
    for (const [family, check] of Object.entries(result.browsers)) {
      console.log(`${family}: DotCraft native messaging host manifest is ${check.ok ? 'valid' : 'missing or invalid'}.`);
    }
  }
  process.exit(result.ok ? 0 : 1);
}
