import assert from 'node:assert/strict';
import test from 'node:test';
import { checkInput, createCommands, CommandError } from './commands.js';
import { keyLabel, pressed } from './shortcuts.js';
import { findEntries, matchRank } from './finder.js';
import { finderWords } from './finderWords.js';
import { studioCommands } from './studioCommands.js';
import { studioText } from './studioText.js';
import { readFileSync } from 'node:fs';

const schema = { type: 'object', required: ['photo'], properties: {
  photo: { anyOf: [{ type: 'integer' }, { type: 'string' }] }, warmth: { type: 'number', minimum: -100, maximum: 100 },
  list: { type: 'array', minItems: 1, items: { type: 'integer' } }, on: { type: 'boolean' }, style: { type: 'string', enum: ['a', 'b'] } } };
const wrong = (value, message) => assert.throws(() => checkInput(schema, value), error => error instanceof CommandError && error.code === 'input' && message.test(error.message), JSON.stringify(value));

test('an agent’s input is checked, and it is told what is wrong with it', () => {
  assert.deepEqual(checkInput(schema, { photo: 'a.jpg', warmth: 5.5, list: [1], on: false, style: 'b' }).photo, 'a.jpg');
  wrong({}, /needs photo/);
  wrong({ photo: 1, warm: 1 }, /cannot take warm; it takes photo, warmth/);
  wrong({ photo: 1.5 }, /photo must be an integer, or must be a string/);
  wrong({ photo: 1, warmth: 200 }, /warmth must be from -100 to 100/);
  wrong({ photo: 1, warmth: Number.NaN }, /finite/);
  wrong({ photo: 1, list: [] }, /at least 1/);
  wrong({ photo: 1, list: [1, 'x'] }, /list\[1\] must be an integer/);
  wrong({ photo: 1, style: 'c' }, /one of a, b/);
  wrong([], /must be an object/);
});

test('a command runs once its input is right and it can be done', async () => {
  let ready = false, ran = [];
  const commands = createCommands([{ id: 'go', input: schema, unavailable: () => (ready ? null : 'Not yet.'), run: input => { ran.push(input); return 'done'; } }]);
  await assert.rejects(commands.run('stop'), error => error.code === 'unknown');
  await assert.rejects(commands.run('go', {}), error => error.code === 'input');
  await assert.rejects(commands.run('go', { photo: 1 }), error => error.code === 'unavailable' && error.message === 'Not yet.');
  ready = true;
  assert.equal(await commands.run('go', { photo: 1 }), 'done');
  await assert.rejects(commands.run('go', { photo: 1 }, { signal: AbortSignal.abort() }), error => error.code === 'cancelled');
  assert.equal(ran.length, 1);
  assert.throws(() => createCommands([{ id: 'a' }, { id: 'a' }]), /Two commands/);
});

const key = (value, more = {}) => ({ key: value, code: '', metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...more });
test('keys are read as on the keyboard they are pressed on', () => {
  assert.ok(pressed(key('e', { metaKey: true }), 'mod+e', { mac: true }));
  assert.ok(!pressed(key('e', { ctrlKey: true }), 'mod+e', { mac: true }));
  assert.ok(pressed(key('e', { ctrlKey: true }), 'mod+e', { mac: false }));
  assert.ok(!pressed(key('e', { metaKey: true }), 'mod+e', { mac: false }));
  assert.ok(pressed(key('G'), 'g', { mac: true }), 'Caps Lock');
  assert.ok(!pressed(key('G', { shiftKey: true }), 'g', { mac: true }));
  assert.ok(pressed(key('Z', { metaKey: true, shiftKey: true }), 'mod+shift+z', { mac: true }));
  assert.ok(!pressed(key('Z', { metaKey: true, shiftKey: true }), 'mod+z', { mac: true }));
  assert.ok(pressed(key('+', { shiftKey: true }), '+', { mac: true }) && pressed(key('+'), '+', { mac: true }));
  assert.ok(pressed(key(' ', { code: 'Space' }), 'Space', { mac: true }));
  assert.ok(pressed(key('ArrowLeft'), 'ArrowLeft', { mac: true }) && !pressed(key('ArrowLeft', { metaKey: true }), 'ArrowLeft', { mac: true }));
  assert.equal(keyLabel('mod+shift+z', { mac: true }), '⇧⌘Z');
  assert.equal(keyLabel('mod+shift+z', { mac: false }), 'Ctrl Shift Z');
  assert.equal(keyLabel('Space', { mac: true, language: 'zh' }), '空格');
  assert.equal(keyLabel('+', { mac: true }), '+');
});

test('the finder looks at names, English names and other words', () => {
  const entries = [{ title: '裁切', also: ['Crop'] }, { title: '亮度', also: ['Brightness'], words: '曝光 exposure lighter' }, { title: '曝光补偿说明' }, { title: '对焦修复', words: 'sharpen blurred' }, { title: 'S曲线', within: '印相 / 曲线' }];
  assert.deepEqual(findEntries(entries, 'crop').map(entry => entry.title), ['裁切']);
  assert.deepEqual(findEntries(entries, '曝光').map(entry => entry.title), ['曝光补偿说明', '亮度']);
  assert.deepEqual(findEntries(entries, 'red'), []);
  assert.deepEqual(findEntries(entries, '印相').map(entry => entry.title), ['S曲线']);
  assert.equal(matchRank('film type', 'Type of film'), 4);
  assert.equal(findEntries(entries, '').length, entries.length);
});

test('every command has its words, its own keys and a button that is there', () => {
  const list = studioCommands({ state: { fileQueue: [] }, scope: {}, current: () => null, order: () => [] });
  const html = readFileSync(new URL('../../index.html', import.meta.url), 'utf8');
  const keys = list.flatMap(command => command.keys || []);
  // Three keys are a tool's while one is out; those commands come first, or the key would never reach them.
  const tools = ['hand', 'brush_smaller', 'brush_larger'];
  const others = list.filter(command => !tools.includes(command.id)).flatMap(command => command.keys || []);
  assert.equal(new Set(others).size, others.length, `a key does two things: ${others}`);
  for (const id of tools) {
    const at = list.findIndex(command => command.id === id), [key] = list[at].keys;
    assert.ok(at < list.findIndex(command => command.id !== id && command.keys?.includes(key)), `${id} comes before what ${key} does without it`);
    assert.ok(!list[at].title, `${id} is of use only from the keyboard`);
  }
  for (const taken of ['c', 'm', 'y', 'd', 'n', 'Tab', 'Escape']) assert.ok(!keys.includes(taken), `${taken} has its own use`);
  for (const command of list) {
    if (command.title) for (const language of ['zh', 'en', 'ja']) assert.ok(studioText[language][command.title], `${command.id}: ${command.title} in ${language}`);
    if (command.button) assert.ok(html.includes(`id="${command.button}"`), `${command.button} is in index.html`);
    if (command.about) {
      assert.match(command.id, /^[a-z][a-z_]{1,62}$/);
      assert.ok(command.about.length > 40 && command.about.length < 420, command.id);
      assert.equal(command.input.type, 'object');
    } else assert.ok(command.title || command.keys, `${command.id} can be reached`);
  }
  // An agent gets few tools, each for one thing.
  assert.ok(list.filter(command => command.about).length <= 16);
  for (const id of Object.keys(finderWords)) assert.ok(list.some(command => command.id === id) || html.includes(`id="${id}"`), `${id} exists`);
});
