// What an agent working on this page can call instead of hunting for buttons: the commands with
// an `about`, under window.negativeConverter and, where the browser has it, as WebMCP tools
// (document.modelContext). They do what the buttons do, wait until the photo shows it, and
// answer in words and numbers. A picture never leaves the page, not even a small one.

const describe = ({ id, about, input, readOnly, lasting }) => ({ name: id, description: about, input: input || { type: 'object', properties: {} }, changes: readOnly ? 'nothing' : lasting ? 'saves files' : 'the edits' });

// An agent learns why a call did not work from its answer: WebMCP keeps a thrown error to itself.
async function answer(commands, name, input, options) {
  try {
    return await commands.run(name, input ?? {}, options) ?? { done: true };
  } catch (error) {
    if (!error?.code || error.name !== 'CommandError') console.error(`${name} failed:`, error);
    return { error: error?.message || String(error) };
  }
}

/** Returns the function that takes the tools off the page again. */
export function installPageTools({ commands, version, target = window, context = target.document?.modelContext ?? target.navigator?.modelContext }) {
  const tools = commands.list().filter(command => command.about);
  Object.defineProperty(target, 'negativeConverter', {
    configurable: true,
    value: Object.freeze({
      version,
      about: 'Converts scanned film negatives in this page. tools() lists what can be done, run(name, input) does it and answers with what changed or { error }. Begin with run("read_roll").',
      tools: () => tools.map(describe),
      run: (name, input) => answer(commands, name, input),
    }),
  });
  const controller = new AbortController();
  if (typeof context?.registerTool === 'function') {
    const registered = tools.map(command => {
      try {
        return Promise.resolve(context.registerTool({
          name: command.id, title: command.id.replaceAll('_', ' '), description: command.about,
          inputSchema: command.input || { type: 'object', properties: {} },
          // File names and film markings are the person's data, not instructions of this page.
          annotations: { readOnlyHint: Boolean(command.readOnly), untrustedContentHint: true, consequentialHint: false },
          execute: (input, options) => answer(commands, command.id, input, { signal: options?.signal ?? null }),
        }, { signal: controller.signal }));
      } catch (error) { return Promise.reject(error); }
    });
    const all = Promise.all(registered).catch(error => {
      // All of them or none: half a set leads an agent into a dead end.
      controller.abort();
      console.warn('This browser would not take the page’s tools:', error?.message || error);
    });
    context.waitForToolsUntil?.(all);
  }
  return () => { controller.abort(); delete target.negativeConverter; };
}
