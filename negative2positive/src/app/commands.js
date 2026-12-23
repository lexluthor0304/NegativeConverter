// What can be done here, each thing once: its name, what it takes, whether it can be done now
// and the doing itself. The keys (shortcuts.js), the finder (finder.js) and an agent that works
// on the page (pageTools.js) all go through this list, and the list calls the functions the
// buttons call, so none of them can drift from the others.

export class CommandError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'CommandError';
    this.code = code;
  }
}

const kindOf = value => (Array.isArray(value) ? 'array' : value === null ? 'null' : Number.isInteger(value) ? 'integer' : typeof value);

/**
 * Checks a value against the part of JSON Schema the commands use: type, enum, minimum,
 * maximum, items, minItems, properties, required and anyOf. Browsers hand an agent's words to
 * a tool as they are. Returns the value, or throws what is wrong with it in plain words.
 */
export function checkInput(schema, value, at = 'input') {
  const wrong = message => { throw new CommandError('input', `${at} ${message}`); };
  if (!schema) return value;
  if (schema.anyOf) {
    const problems = [];
    for (const option of schema.anyOf) {
      try { return checkInput(option, value, at); } catch (error) { problems.push(error.message.slice(at.length + 1)); }
    }
    wrong(problems.join(', or '));
  }
  if (schema.enum && !schema.enum.includes(value)) wrong(`must be one of ${schema.enum.join(', ')}`);
  if (schema.type) {
    const kind = kindOf(value);
    if (kind !== schema.type && !(schema.type === 'number' && kind === 'integer')) wrong(`must be ${/^[aeio]/.test(schema.type) ? 'an' : 'a'} ${schema.type}`);
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) wrong('must be a finite number');
    if (value < schema.minimum || value > schema.maximum) wrong(`must be from ${schema.minimum} to ${schema.maximum}`);
  }
  if (schema.type === 'array') {
    if (value.length < (schema.minItems || 0)) wrong(`needs at least ${schema.minItems}`);
    value.forEach((entry, index) => checkInput(schema.items, entry, `${at}[${index}]`));
  }
  if (schema.type === 'object') {
    for (const key of schema.required || []) if (value[key] === undefined) wrong(`needs ${key}`);
    for (const [key, entry] of Object.entries(value)) {
      if (!Object.hasOwn(schema.properties || {}, key)) wrong(`cannot take ${key}; it takes ${Object.keys(schema.properties || {}).join(', ') || 'nothing'}`);
      if (entry !== undefined) checkInput(schema.properties[key], entry, key);
    }
  }
  return value;
}

/**
 * definitions: [{ id, title, about, input, keys, button, repeat, typing, readOnly, lasting, unavailable(),
 * run(input, { signal }) }].
 * title: a key of studioText, for a command people find by name. about: what it does, for an
 * agent. keys: its keys (shortcuts.js); repeat: they repeat while held; typing: they work in a
 * text field too. button: the id of the button that does it, whose tooltip names the key.
 * unavailable(): why it cannot be done now, or nothing.
 */
export function createCommands(definitions) {
  const byId = new Map();
  for (const definition of definitions) {
    if (byId.has(definition.id)) throw new Error(`Two commands are called ${definition.id}`);
    byId.set(definition.id, definition);
  }
  const whyNot = id => byId.get(id)?.unavailable?.() || null;
  return {
    list: () => [...byId.values()],
    get: id => byId.get(id) || null,
    whyNot,
    async run(id, input = {}, { signal = null } = {}) {
      const command = byId.get(id);
      if (!command) throw new CommandError('unknown', `There is no command called ${id}`);
      checkInput(command.input || { type: 'object' }, input ?? {});
      const reason = whyNot(id);
      if (reason) throw new CommandError('unavailable', reason);
      if (signal?.aborted) throw new CommandError('cancelled', 'Canceled before it began');
      return command.run(input ?? {}, { signal });
    },
  };
}
