/** FNV-1a. Stable across reloads so an owner keeps their colour, sprite and orbit phase. */
export function hash(text: string): number {
  let value = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    value ^= code;
    value = Math.imul(value, 16777619);
    // Preserve exact parity with `for (const char of text)` for astral surrogate pairs.
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) i += 1;
    }
  }
  return value >>> 0;
}
