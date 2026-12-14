import assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeEvent } from '../../src/DotCraft.Dashboard/Resources/dashboard/assets/js/panels/trace-describe.js';

function describe(metadata) {
  return describeEvent({
    type: 'ProviderResponseDiagnostic',
    metadataJson: JSON.stringify(metadata)
  });
}

test('only an observed HTTP send exposes its status alongside the handshake result', () => {
  for (const eventType of ['stream_attempt', 'compaction.v2']) {
    const response = { eventType, statusCode: 200 };
    for (const transport of [undefined, 'websocket']) {
      assert.deepEqual(describe({ ...response, transport }).detail, describe({ eventType, transport }).detail);
    }
    const resend = { ...response, transport: 'http', fallbackFrom: 'websocket', handshakeStatus: 426 };
    const { detail, facts } = describe(resend);
    for (const code of [426, 200]) {
      assert.ok(detail.some(value => value.includes(code)));
      assert.ok(facts.some(([, value]) => value.includes(code)));
    }
  }
});

test('HTTP resends and later direct sends preserve distinct routing and reasons', () => {
  const direct = { eventType: 'stream_attempt', transport: 'http' };
  const resend = describe({ ...direct, fallbackFrom: 'websocket' });
  const cooldown = describe({ ...direct, reason: 'cooldown' });
  const session = describe({ ...direct, reason: 'session_fallback' });
  for (const key of ['detail', 'facts']) {
    assert.notDeepEqual(resend[key], describe(direct)[key]);
    assert.notDeepEqual(cooldown[key], session[key]);
  }
});

test('WebSocket sends expose frame details and flag send failures', () => {
  const eventType = 'openai.responses.websocket';
  const frame = { eventType, outcome: 'succeeded', frameBytes: 843, connectionReused: true, continuation: 'incremental' };
  const sent = describe(frame);
  assert.equal(sent.status, undefined);
  assert.ok(sent.detail.includes(frame.continuation));
  assert.ok(sent.facts.some(([, value]) => value.includes(frame.frameBytes)));
  assert.equal(describe({ ...frame, outcome: 'failed' }).status, 'warning');
});
