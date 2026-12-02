import { describe, expect, it } from 'vitest';
import { encodeClientMessage, MAX_INPUTS_PER_MESSAGE, parseClientMessage } from './messages.ts';

const input = { s: 1, mx: 0, my: 1, yaw: 0.5, pitch: 0, sprint: false, jump: false };

describe('parseClientMessage', () => {
  it('round-trips valid messages', () => {
    const hello = { t: 'hello', protocol: 2, contentHash: 'abc', clientId: 'abcdef0123', name: '  Ann  ' } as const;
    expect(parseClientMessage(encodeClientMessage(hello))).toEqual({ ...hello, name: 'Ann' });
    expect(parseClientMessage(encodeClientMessage({ t: 'input', inputs: [input] }))).toEqual({ t: 'input', inputs: [input] });
    expect(parseClientMessage(encodeClientMessage({ t: 'ping', id: 3, clientTime: 9 }))).toEqual({ t: 'ping', id: 3, clientTime: 9 });
  });

  it('rejects junk', () => {
    expect(parseClientMessage('nope')).toBeNull();
    expect(parseClientMessage('[]')).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'teleport', x: 1 }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'input', inputs: [{ ...input, mx: 'fast' }] }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'input', inputs: [{ ...input, s: -1 }] }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'input', inputs: Array(MAX_INPUTS_PER_MESSAGE + 1).fill(input) }))).toBeNull();
    expect(parseClientMessage(JSON.stringify({ t: 'hello', protocol: 2, contentHash: 'x', clientId: 'bad id!', name: 'a' }))).toBeNull();
    expect(parseClientMessage('x'.repeat(10_000))).toBeNull();
    expect(parseClientMessage(new ArrayBuffer(4))).toBeNull();
  });
});
