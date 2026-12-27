#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { FAMILIES, allExtensionIds, extensionOrigins, nativeHostWrapperPath, nativeMessagingDestinations, selectedFamilies, setupContext } = require('./browser-setup.js');
const metadata = require('./extension-id.json');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const scriptPath = path.join(__dirname, 'native-host.mjs');

export function windowsWrapperContent(runtimePath = process.execPath, nativeHostPath = scriptPath) {
  return `@echo off\r\nset ELECTRON_RUN_AS_NODE=1\r\n"${runtimePath}" "${nativeHostPath}"\r\n`;
}

export function shellWrapperContent(runtimePath = process.execPath, nativeHostPath = scriptPath) {
  return `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec "${runtimePath}" "${nativeHostPath}"\n`;
}

function writeWrapper(target, context) {
  fs.mkdirSync(path.dirname(target), { recursive: true });
  if (context.platform === 'win32') {
    fs.writeFileSync(target, windowsWrapperContent());
    return;
  }
  fs.writeFileSync(target, shellWrapperContent());
  fs.chmodSync(target, 0o755);
}

export function buildManifest(hostPath) {
  return {
    name: metadata.extensionHostName,
    description: 'DotCraft browser extension native messaging host',
    type: 'stdio',
    path: hostPath,
    allowed_origins: extensionOrigins(allExtensionIds(metadata))
  };
}

export function installNativeHostManifest({ families = FAMILIES, context = setupContext() } = {}) {
  const hostPath = nativeHostWrapperPath(context);
  writeWrapper(hostPath, context);
  const manifest = `${JSON.stringify(buildManifest(hostPath), null, 2)}\n`;
  for (const destination of nativeMessagingDestinations(families, metadata.extensionHostName, context)) {
    fs.mkdirSync(path.dirname(destination.manifestPath), { recursive: true });
    fs.writeFileSync(destination.manifestPath, manifest);
    if (destination.registryKey) context.writeRegistry(destination.registryKey, destination.manifestPath);
  }
  return { ok: true, browsers: families };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = installNativeHostManifest({ families: selectedFamilies(process.argv) });
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
}
