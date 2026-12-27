const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const BROWSERS = JSON.parse(fs.readFileSync(path.join(__dirname, 'browsers.json'), 'utf8'));
const FAMILIES = Object.keys(BROWSERS);
const DEFAULT_FAMILY = 'chrome';
const PLATFORM_KEYS = { win32: 'windows', darwin: 'macos' };
const APP_PATHS_KEYS = [
  'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKLM\\Software\\Microsoft\\Windows\\CurrentVersion\\App Paths',
  'HKLM\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\App Paths'
];

function queryRegistryDefault(key) {
  try {
    const output = execFileSync('reg.exe', ['query', key, '/ve'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const value = /\sREG_(?:SZ|EXPAND_SZ)\s+(.+?)\s*$/m.exec(output)?.[1];
    return value ? value.replace(/^"(.*)"$/, '$1') : null;
  } catch {
    return null;
  }
}

function writeRegistryDefault(key, value) {
  execFileSync('reg.exe', ['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f'], { stdio: 'ignore' });
}

function setupContext(overrides = {}) {
  const env = overrides.env ?? process.env;
  const homeDir = overrides.homeDir ?? os.homedir();
  return {
    platform: overrides.platform ?? process.platform,
    homeDir,
    localAppData: overrides.localAppData ?? env.LOCALAPPDATA ?? path.join(homeDir, 'AppData', 'Local'),
    env,
    queryRegistry: overrides.queryRegistry ?? queryRegistryDefault,
    writeRegistry: overrides.writeRegistry ?? writeRegistryDefault
  };
}

function platformDescriptor(family, context) {
  return BROWSERS[family][PLATFORM_KEYS[context.platform] ?? 'linux'];
}

function isFamily(value) {
  return typeof value === 'string' && Object.hasOwn(BROWSERS, value);
}

function browserArg(argv) {
  const inline = argv.find((arg) => arg.startsWith('--browser='));
  if (inline) return inline.slice('--browser='.length);
  const index = argv.indexOf('--browser');
  return index >= 0 ? argv[index + 1] ?? '' : null;
}

function exitUnsupportedBrowser(value) {
  const error = `Unsupported browser: ${value}. Use ${FAMILIES.join(' or ')}.`;
  if (process.argv.includes('--json')) process.stdout.write(JSON.stringify({ ok: false, error }, null, 2) + '\n');
  else console.log(error);
  process.exit(2);
}

function selectedFamily(argv) {
  const value = browserArg(argv) ?? DEFAULT_FAMILY;
  if (!isFamily(value)) exitUnsupportedBrowser(value);
  return value;
}

function selectedFamilies(argv) {
  const value = browserArg(argv);
  if (value == null) return FAMILIES;
  if (!isFamily(value)) exitUnsupportedBrowser(value);
  return [value];
}

function exists(file) {
  try {
    return fs.existsSync(file);
  } catch {
    return false;
  }
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function commandPath(command, context) {
  try {
    const tool = context.platform === 'win32' ? 'where.exe' : 'which';
    const output = execFileSync(tool, [command], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return output.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || null;
  } catch {
    return null;
  }
}

function installRoots(context) {
  if (context.platform === 'win32') {
    return [context.env.ProgramFiles, context.env['ProgramFiles(x86)'], context.localAppData].filter(Boolean);
  }
  if (context.platform === 'darwin') return ['/Applications', path.join(context.homeDir, 'Applications')];
  return ['/'];
}

function findExecutable(family, context) {
  const descriptor = platformDescriptor(family, context);
  const registered = context.platform === 'win32'
    ? descriptor.commands.flatMap((command) => APP_PATHS_KEYS.map((key) => context.queryRegistry(`${key}\\${command}`)))
    : [];
  const installed = installRoots(context).flatMap((root) => descriptor.installPaths.map((segments) => path.join(root, ...segments)));
  const candidates = [...registered, ...installed].filter(Boolean);
  return candidates.find(exists) ?? descriptor.commands.map((command) => commandPath(command, context)).find(Boolean) ?? null;
}

function envOverride(family, name, context) {
  return context.env[`DOTCRAFT_${family.toUpperCase()}_${name}`] || null;
}

function userDataDir(family, context) {
  const root = context.platform === 'win32' ? context.localAppData : context.homeDir;
  return envOverride(family, 'USER_DATA_DIR', context) ?? path.join(root, ...platformDescriptor(family, context).userDataDir);
}

function isUsableProfile(root, profile) {
  return typeof profile === 'string' && profile.length > 0 && exists(path.join(root, profile, 'Preferences'));
}

function profileSortKey(profile) {
  if (profile === 'Default') return 0;
  const match = /^Profile (\d+)$/.exec(profile);
  return match ? Number(match[1]) : -1;
}

function highestProfile(root, candidates) {
  return candidates
    .filter((profile) => isUsableProfile(root, profile))
    .sort((a, b) => profileSortKey(a) - profileSortKey(b))
    .at(-1) || null;
}

function chooseProfile(family, root, context) {
  const override = envOverride(family, 'PROFILE', context);
  if (override) return override;
  const localState = readJson(path.join(root, 'Local State'));
  const lastUsed = localState?.profile?.last_used;
  if (isUsableProfile(root, lastUsed)) return lastUsed;
  const active = localState?.profile?.last_active_profiles;
  if (Array.isArray(active)) {
    const selected = highestProfile(root, active);
    if (selected) return selected;
  }
  if (exists(root)) {
    const discovered = fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && (entry.name === 'Default' || /^Profile \d+$/.test(entry.name)))
      .map((entry) => entry.name);
    const selected = highestProfile(root, discovered);
    if (selected) return selected;
  }
  return 'Default';
}

function nativeHostFolder(context) {
  return context.platform === 'win32'
    ? path.join(context.localAppData, 'DotCraft', 'chrome-extension')
    : path.join(context.homeDir, '.local', 'share', 'dotcraft', 'chrome-extension');
}

function nativeHostWrapperPath(context) {
  return path.join(nativeHostFolder(context), context.platform === 'win32' ? 'dotcraft-native-host.cmd' : 'dotcraft-native-host.sh');
}

function normalizeExtensionId(value) {
  const id = typeof value === 'string' ? value.trim() : '';
  return /^[a-p]{32}$/i.test(id) ? id : null;
}

function extensionIdsForFamily(metadata, family) {
  const storeId = normalizeExtensionId(metadata?.stores?.[family]?.extensionId);
  const devId = normalizeExtensionId(metadata?.extensionId);
  return [...new Set([storeId, devId].filter(Boolean))];
}

function allExtensionIds(metadata) {
  const storeIds = Object.values(metadata?.stores ?? {})
    .map((entry) => normalizeExtensionId(entry?.extensionId))
    .filter(Boolean);
  const devId = normalizeExtensionId(metadata?.extensionId);
  return [...new Set([...storeIds, devId].filter(Boolean))];
}

function extensionOrigins(ids) {
  return ids.map((id) => `chrome-extension://${id}/`);
}

function nativeMessagingDestinations(families, hostName, context) {
  return families.map((family) => {
    const descriptor = platformDescriptor(family, context);
    if (context.platform === 'win32') {
      return {
        family,
        manifestPath: path.join(nativeHostFolder(context), `${hostName}.json`),
        registryKey: `${descriptor.nativeMessagingRegistryKey}\\${hostName}`
      };
    }
    return { family, manifestPath: path.join(context.homeDir, ...descriptor.nativeMessagingDir, `${hostName}.json`) };
  });
}

module.exports = {
  BROWSERS,
  FAMILIES,
  allExtensionIds,
  chooseProfile,
  extensionIdsForFamily,
  extensionOrigins,
  findExecutable,
  nativeHostWrapperPath,
  nativeMessagingDestinations,
  platformDescriptor,
  readJson,
  selectedFamilies,
  selectedFamily,
  setupContext,
  userDataDir
};
