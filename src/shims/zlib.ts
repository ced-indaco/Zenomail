import { inflate } from 'pako';
import { Buffer } from 'buffer';

export function unzipSync(input: Uint8Array | Buffer): Buffer {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const inflated = inflate(bytes);
  return Buffer.from(inflated);
}

export default {
  unzipSync,
};
