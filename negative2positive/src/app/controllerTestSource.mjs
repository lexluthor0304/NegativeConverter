// Some VM tests run individual Studio functions with a simulated camera,
// worker or filesystem. Keep the actual function bodies, including their
// closures' indentation, available to these tests as controllers move out.
import { readFileSync } from 'node:fs';

export function studioSource(...controllers) {
  const main = readFileSync(new URL('./main.js', import.meta.url), 'utf8');
  const parts = controllers.map(name => {
    if (!main.includes("from './" + name + ".js'")) throw new Error('Missing Studio controller ' + name);
    const indent = name === 'recipeValues' ? '    ' : '  ';
    return readFileSync(new URL('./' + name + '.js', import.meta.url), 'utf8').replace(/^(?=.)/gm, indent);
  });
  return [main, ...parts].join('\n');
}
