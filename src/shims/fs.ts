export function openSync(): number {
  return -1;
}

export function readSync(): number {
  return 0;
}

export function closeSync(): void {}

export default {
  openSync,
  readSync,
  closeSync,
};
