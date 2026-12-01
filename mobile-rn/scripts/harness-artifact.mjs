/** ELF-only inspection. Never execute downloaded binaries on the development machine. */
export function inspectAndroidElf(data) {
  if (data.length < 64 || !data.subarray(0, 4).equals(Buffer.from([127, 69, 76, 70])) || data[4] !== 2 || data[5] !== 1) throw new Error('Expected little-endian ELF64');
  if (data.readUInt16LE(18) !== 183 || data.readUInt16LE(16) !== 3) throw new Error('Expected AArch64 Android PIE');
  const offset = Number(data.readBigUInt64LE(32)), entrySize = data.readUInt16LE(54), count = data.readUInt16LE(56);
  if (!Number.isSafeInteger(offset) || entrySize < 56 || count < 1 || offset + entrySize * count > data.length) throw new Error('Invalid ELF headers');
  let interpreter = '', minimumLoadAlignment = Infinity;
  for (let i = 0; i < count; i++) {
    const header = offset + i * entrySize, type = data.readUInt32LE(header);
    const start = Number(data.readBigUInt64LE(header + 8)), size = Number(data.readBigUInt64LE(header + 32));
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(size) || start + size > data.length) throw new Error('Invalid ELF segment');
    if (type === 3) interpreter = data.subarray(start, start + size).toString('utf8').split('\0')[0];
    if (type === 1) minimumLoadAlignment = Math.min(minimumLoadAlignment, Number(data.readBigUInt64LE(header + 48)));
  }
  if (interpreter !== '/system/bin/linker64') throw new Error('Not an Android Bionic build; Linux glibc/musl artifacts are not accepted');
  if (!Number.isFinite(minimumLoadAlignment) || minimumLoadAlignment < 16_384) throw new Error('Runtime does not satisfy the 16 KiB load-alignment requirement');
  return { abi: 'arm64-v8a', interpreter, minimumLoadAlignment };
}
