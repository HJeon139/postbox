// #2096: a partial stored step must be visible to the same check that covers the client.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cpSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { tempDir } from '../temp-dirs.mjs';

test('the project type check includes the client activity reader', () => {
  const config = JSON.parse(readFileSync('jsconfig.json', 'utf8'));
  assert.ok(config.include.includes('app/js/**/*.mjs'));
});

test('a stored step without a label makes an unchecked read a type error', () => {
  const dir = tempDir('stored-types-');
  const probe = join(dir, 'probe.mjs');
  const source = `/** @param {import(${JSON.stringify(resolve('shared/stored-types.mjs'))}).Step} step */\nfunction bad(step) { return step.label.startsWith('grep'); }\n`;
  writeFileSync(probe, source);
  let output = '';
  try {
    execFileSync(
      resolve('node_modules/.bin/tsc'),
      ['--allowJs', '--checkJs', '--noEmit', '--strictNullChecks', '--skipLibCheck', '--module', 'nodenext', '--moduleResolution', 'nodenext', probe],
      { encoding: 'utf8', timeout: 30000 },
    );
  } catch (error) {
    output = String(error.stdout ?? '');
  }
  assert.match(output, /error TS18048: 'step\.label' is possibly 'undefined'/);
});

function copiedProject() {
  const dir = tempDir('stored-reader-');
  for (const name of ['app', 'shared', 'server', 'bin', 'tools']) cpSync(name, join(dir, name), { recursive: true });
  cpSync('jsconfig.json', join(dir, 'jsconfig.json'));
  symlinkSync(resolve('node_modules'), join(dir, 'node_modules'));
  return dir;
}

function typeErrors(dir) {
  try {
    execFileSync(resolve('node_modules/.bin/tsc'), ['-p', join(dir, 'jsconfig.json')], { encoding: 'utf8', timeout: 30000 });
    return '';
  } catch (error) {
    return String(error.stdout ?? '');
  }
}

test('the real activity reader rejects an unchecked stored label', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/activity-steps.mjs');
  const source = readFileSync(file, 'utf8');
  const mutated = source.replace('steps.filter(hasLabel)', 'steps.filter(() => true)');
  assert.notEqual(mutated, source, 'the unchecked-reader mutant was applied');
  writeFileSync(file, mutated);
  assert.match(typeErrors(dir), /activity-steps\.mjs.*error TS18048: 's\.label' is possibly 'undefined'/);
});

test('the activity reader rejects a caller passing a non-string label', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/activity-steps.mjs');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\nactivityLabel([{ id: 'step', label: 42 }]);\n`);
  assert.match(typeErrors(dir), /activity-steps\.mjs.*error TS2322: Type 'number' is not assignable to type 'string'/);
});

test('the indexed transcript lookup keeps a partial item typed', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/client.mjs');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\nitemIn('thread', 'item')?.text.toUpperCase();\n`);
  assert.match(typeErrors(dir), /client\.mjs.*error TS2532: Object is possibly 'undefined'/);
});

test('the transcript renderer rejects an unchecked partial block', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/thread.mjs');
  const source = readFileSync(file, 'utf8');
  const mutated = source.replace("blockItem.valid && blockItem.block?.type === 'app'", "blockItem.valid && blockItem.block.type === 'app'");
  assert.notEqual(mutated, source, 'the unchecked block mutant was applied');
  writeFileSync(file, mutated);
  assert.match(typeErrors(dir), /thread\.mjs.*error TS18049: 'blockItem\.block' is possibly 'null' or 'undefined'/);
});

test('the painted activity cache keeps step labels optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/activity-paint.mjs');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\nstepsOf.get(document.body)?.[0].label.startsWith('grep');\n`);
  assert.match(typeErrors(dir), /activity-paint\.mjs.*error TS2532: Object is possibly 'undefined'/);
});

test('a command item cannot be an agent reply', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/command-block.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @type {import('/shared/stored-types.mjs').CommandItem} */\nconst notACommand = { id: 'x', kind: 'agent' };\n`,
  );
  assert.match(typeErrors(dir), /command-block\.mjs.*error TS2322: Type '"agent"' is not assignable to type '"command"'/);
});

test('command records do not expose agent activity', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/command-block.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').CommandItem} command */\nfunction badActivity(command) { return command.activity; }\n`,
  );
  assert.match(typeErrors(dir), /command-block\.mjs.*error TS2339: Property 'activity' does not exist on type 'CommandItem'/);
});

test('a browser download request keeps its reason optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/view-ask-card.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').ViewAskItem} item */\nfunction badReason(item) { return item.reason.toUpperCase(); }\n`,
  );
  assert.match(typeErrors(dir), /view-ask-card\.mjs.*error TS18048: 'item\.reason' is possibly 'undefined'/);
});

test('a tool request cannot be used as a command item', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/permission-cards.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @type {import('/shared/stored-types.mjs').ToolAskItem} */\nconst wrongKind = { id: 'x', kind: 'command' };\n`,
  );
  assert.match(typeErrors(dir), /permission-cards\.mjs.*error TS2322: Type '"command"' is not assignable to type '"toolask"'/);
});

test('a shared transcript item keeps its source title optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/thread.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').SharedItem} item */\nfunction badSource(item) { return item.fromTitle.toUpperCase(); }\n`,
  );
  assert.match(typeErrors(dir), /thread\.mjs.*error TS18048: 'item\.fromTitle' is possibly 'undefined'/);
});

test('an allowed call keeps the tool name optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/allowed-call.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').AllowedCallItem} item */\nfunction badTool(item) { return item.tool.toUpperCase(); }\n`,
  );
  assert.match(typeErrors(dir), /allowed-call\.mjs.*error TS18048: 'item\.tool' is possibly 'undefined'/);
});

test('a system item keeps its compaction count optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/system-line.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').SystemItem} item */\nfunction badCount(item) { return item.kept.toFixed(); }\n`,
  );
  assert.match(typeErrors(dir), /system-line\.mjs.*error TS18048: 'item\.kept' is possibly 'undefined'/);
});

test('a wake request keeps its target optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/hop-card.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').HopItem} item */\nfunction badTarget(item) { return item.to.toUpperCase(); }\n`,
  );
  assert.match(typeErrors(dir), /hop-card\.mjs.*error TS18048: 'item\.to' is possibly 'undefined'/);
});

test('a moved item keeps its destination optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/thread.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').MovedItem} item */\nfunction badDestination(item) { return item.itemId.toUpperCase(); }\n`,
  );
  assert.match(typeErrors(dir), /thread\.mjs.*error TS18048: 'item\.itemId' is possibly 'undefined'/);
});

test('a permission item keeps its status optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/permission-cards.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').PermissionItem} item */\nfunction badStatus(item) { return item.status.startsWith('allowed'); }\n`,
  );
  assert.match(typeErrors(dir), /permission-cards\.mjs.*error TS18048: 'item\.status' is possibly 'undefined'/);
});

test('a teammate proposal keeps its proposed record optional', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/thread.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').ProposalItem} item */\nfunction badProposal(item) { return item.proposal.handle; }\n`,
  );
  assert.match(typeErrors(dir), /thread\.mjs.*error TS18049: 'item\.proposal' is possibly 'null' or 'undefined'/);
});

test('a voice item cannot be mistaken for a shared reply', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/thread.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @type {import('/shared/stored-types.mjs').VoiceItem} */\nconst notVoice = { id: 'x', kind: 'shared' };\n`,
  );
  assert.match(typeErrors(dir), /thread\.mjs.*error TS2322: Type '"shared"' is not assignable to type '"voice"'/);
});

test('the transcript markdown reader rejects a non-string stored question', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/agent-markdown.mjs');
  writeFileSync(file, `${readFileSync(file, 'utf8')}\nagentMarkdown({ id: 'x', question: 42 }, 'thread');\n`);
  assert.match(typeErrors(dir), /agent-markdown\.mjs.*error TS2322: Type 'number' is not assignable to type 'string'/);
});

test('a patch can add a step without an id', () => {
  const dir = copiedProject();
  const file = join(dir, 'app/js/activity-steps.mjs');
  writeFileSync(
    file,
    `${readFileSync(file, 'utf8')}\n/** @param {import('/shared/stored-types.mjs').Step} step */\nfunction badId(step) { return step.id.startsWith('tool'); }\n`,
  );
  assert.match(typeErrors(dir), /activity-steps\.mjs.*error TS18048: 'step\.id' is possibly 'undefined'/);
});

for (const [path, before, after] of [
  ['blocks.mjs', 'function answeredNote(item) {', 'function answeredNote(item) { item.text.trim();'],
  ['blocks.mjs', '  choice(b, item, ctx) {', '  choice(b, item, ctx) { item.text.trim();'],
  ['work-record.mjs', 'export function recordWords(it, threadId, fallback) {', 'export function recordWords(it, threadId, fallback) { it.text.trim();'],
  [
    'work-list.mjs',
    'export function workList(it, conv, folders, withLine = true) {',
    'export function workList(it, conv, folders, withLine = true) { it.text.trim();',
  ],
]) {
  test(`${path} rejects an unchecked item text`, () => {
    const dir = copiedProject();
    const file = join(dir, 'app/js', path);
    const source = readFileSync(file, 'utf8');
    const mutated = source.replace(before, after);
    assert.notEqual(mutated, source);
    writeFileSync(file, mutated);
    assert.match(typeErrors(dir), /error TS18048: '(?:it|item)\.text' is possibly 'undefined'/);
  });
}
