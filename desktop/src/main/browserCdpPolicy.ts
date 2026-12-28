const REFUSED_COMMANDS = new Set([
  'Network.getCookies', 'Network.getAllCookies', 'Storage.getCookies', 'Page.getCookies',
  'Fetch.enable', 'Target.sendMessageToTarget', 'Target.exposeDevToolsProtocol'
])
const RAW_HEADER_EVENTS = new Set([
  'Network.requestWillBeSentExtraInfo', 'Network.responseReceivedExtraInfo', 'Network.responseReceivedEarlyHints',
  'Network.webSocketWillSendHandshakeRequest', 'Network.webSocketHandshakeResponseReceived'
])

export function refusesCdpCommand(method: string): boolean { return REFUSED_COMMANDS.has(method) }
export function carriesRawHeaders(event: string): boolean { return RAW_HEADER_EVENTS.has(event) }
