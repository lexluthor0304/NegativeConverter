// Each decoder supplies a statically named URL so Vite can fingerprint it.
// A compiled module is reusable. Image memory stays local to each instance.
export async function compileWasm(url, name) {
  if (url.protocol === 'file:') {
    const fs = 'node:fs/promises';
    const { readFile } = await import(/* @vite-ignore */ fs);
    return WebAssembly.compile(await readFile(url));
  }
  const response = await fetch(url);
  if (!response.ok) throw new Error(name + ' unavailable (' + response.status + ')');
  return WebAssembly.compile(await response.arrayBuffer());
}
