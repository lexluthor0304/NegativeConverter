// Small pure text helpers shared across the app runtime.

/**
 * Fills in a sentence. `{key}` takes its value, and `{photo|photos}` is the word for the number
 * written before it: "{count} {photo|photos} added".
 */
export function interpolateText(template, values = {}) {
  let number = null;
  return String(template || '').replace(/\{([^{}]*)\}/g, (part, name) => {
    const forms = name.split('|');
    if (forms.length === 2) return forms[number === 1 ? 0 : 1];
    if (!Object.hasOwn(values, name)) return part;
    const text = String(values[name] ?? '');
    if (text !== '' && Number.isFinite(Number(text))) number = Number(text);
    return text;
  });
}

/** Last path segment for compact UI display ("/a/b/c/" -> "c"). */
export function summarizePathForUi(path) {
  const normalized = String(path || '').replace(/[\\/]+$/, '');
  if (!normalized) return '';
  const parts = normalized.split(/[\\/]/).filter(Boolean);
  return parts.length ? parts[parts.length - 1] : normalized;
}

/**
 * A file's name in two parts: the beginning, which gives way where there is little room, and the
 * end, which tells the photos of a roll apart. "roll-7-012.tif" -> ["roll-7-", "012.tif"]
 */
export function splitName(name) {
  const text = String(name || ''), dot = text.lastIndexOf('.');
  let at = Math.max(0, (dot > 0 && text.length - dot <= 6 ? dot : text.length) - 3);
  while (at > 0 && /^[\p{M}\uDC00-\uDFFF]/u.test(text.slice(at))) at--; // not inside a letter
  return [text.slice(0, at), text.slice(at)];
}
