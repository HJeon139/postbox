// The checks on a host’s SSH destination and on a project’s folder on a host (shared/remote-settings.mjs, #120): what
// ssh could read as an option or a shell could split is refused, and a folder there is a plain absolute path. Moved from
// remote-settings.test.mjs, which keeps the settings themselves.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkDestination, checkHostPath, DESTINATION_MAX, PATH_BYTES } from '../shared/remote-settings.mjs';

test('a destination that ssh could read as an option or a shell could split is refused', () => {
  for (const name of ['devbox', 'user@host.example.com', 'host.example.com', 'user@[2001:db8::1]', 'my_alias-2', '10.0.0.5']) {
    const r = checkDestination(name);
    assert.ok(r.ok, `${name}: ${!r.ok && r.error}`);
  }
  // Refused, not trimmed: what’s saved is what was typed.
  assert.match(String(checkDestination('  devbox  ').error), /can’t contain spaces/);
  const bad = [
    ['-oProxyCommand=x', /can’t start with “-”/],
    ['a b', /spaces or control characters/],
    ['\n', /Name the host/],
    ['host\nProxyCommand x', /spaces or control characters/],
    ['host\u0000', /spaces or control characters/],
    ['host\u007f', /spaces or control characters/],
    ['', /Name the host/],
    ['   ', /Name the host/],
    ['host;rm', /character ssh destinations don’t use/],
    ['$(id)', /character ssh destinations don’t use/],
    ['ssh://host', /character ssh destinations don’t use/],
    ['user@', /Name a host after the @/],
    ['a'.repeat(DESTINATION_MAX + 1), /the most is 255/],
    [42, /as text/],
    [undefined, /as text/],
  ];
  for (const [name, error] of bad) {
    const r = checkDestination(name);
    assert.ok(!r.ok, JSON.stringify(name));
    assert.match(r.error, error);
    assert.match(r.error, /letters, digits/, 'the error says what’s allowed');
  }
  assert.ok(checkDestination('a'.repeat(DESTINATION_MAX)).ok);
});

test('a project’s folder on a host must be an absolute path there', () => {
  assert.ok(checkHostPath('/home/user/src/app', 'folder').ok);
  assert.ok(checkHostPath('/', 'folder').ok);
  assert.ok(checkHostPath(`/${'é'.repeat(2047)}`, 'folder').ok, '4095 bytes is the most');
  for (const [path, error] of [
    ['src/app', /absolute path/],
    ['~/src', /~ isn’t expanded/],
    ['', /absolute path/],
    ['/a/\tb', /control characters/],
    ['/a/../etc', /“\.\.”/],
    [`/${'a'.repeat(PATH_BYTES)}`, /over 4095 bytes/],
    [`/${'é'.repeat(2048)}`, /over 4095 bytes/],
    ['/srv/proj/', /can’t end with “\/”.*Write \/srv\/proj instead/],
    ['/srv/./proj', /“\.” part/],
    ['//srv', /“\/\/”/],
    ['/srv//proj', /“\/\/”/],
    [null, /as text/],
  ]) {
    const r = checkHostPath(path, 'folder');
    assert.ok(!r.ok, JSON.stringify(path));
    assert.match(r.error, error);
  }
});
