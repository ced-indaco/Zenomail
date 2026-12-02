export class StringDecoder {
  private encoding: string;
  constructor(encoding = 'utf8') {
    this.encoding = encoding;
  }
  write(buf: Uint8Array): string {
    return new TextDecoder(this.encoding === 'utf8' ? 'utf-8' : this.encoding).decode(buf);
  }
  end(buf?: Uint8Array): string {
    return buf ? this.write(buf) : '';
  }
}

export default { StringDecoder };
