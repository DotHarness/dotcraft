const INSTANCE_ID_KEY = 'extensionInstanceId';

const FAMILIES = [
  { family: 'edge', name: 'Edge', matches: (userAgent) => userAgent.includes('Edg/') },
  { family: 'chrome', name: 'Chrome', matches: (userAgent) => userAgent.includes('Chrome/') }
];

export function browserFamily(userAgent) {
  return FAMILIES.find((entry) => entry.matches(userAgent)) ?? FAMILIES[FAMILIES.length - 1];
}

export async function loadExtensionInstanceId(storage) {
  const stored = (await storage.get(INSTANCE_ID_KEY))?.[INSTANCE_ID_KEY];
  if (typeof stored === 'string' && stored) return stored;
  const id = crypto.randomUUID();
  await storage.set({ [INSTANCE_ID_KEY]: id });
  return id;
}
