// #2888: discovery and a real welcome over the daemon’s in-process streams, with a fake Linux file system.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findPrograms } from '../server/remote/host/programs.mjs';
import { usernsAdvice } from '../shared/host-userns.mjs';
import { hello, setup } from './remote-daemon-setup.mjs';

const restriction = '/proc/sys/kernel/apparmor_restrict_unprivileged_userns';
const codex = '/opt/tools/codex';
const agy = '/opt/tools/agy';
const bundled = '/opt/release/codex-resources/bwrap';
const system = '/usr/bin/bwrap';

function host(programs = [codex, agy]) {
  const files = new Map([[restriction, '1\n']]);
  const links = new Map([
    [codex, '/opt/release/bin/codex'],
    [agy, '/opt/real/agy'],
  ]);
  const reads = [];
  const options = {
    home: '/home/user',
    settings: {},
    env: { PATH: '/opt/tools:/usr/bin' },
    isExecutable: async (path) => programs.includes(path),
    listDir: async (dir) => [...files.keys()].filter((path) => path.startsWith(dir + '/')).map((path) => path.slice(dir.length + 1)),
    execFile(file, args, _opts, cb) {
      assert.deepEqual(args, ['--version']);
      assert.ok(file === 'git' || programs.includes(file));
      cb(null, file === 'git' ? 'git version 2.56.1' : '1.6.6', '');
    },
    userns: {
      platform: 'linux',
      async readFile(path) {
        reads.push(path);
        if (files.get(path) == null) throw new Error('unreadable');
        return files.get(path);
      },
      async realpath(path) {
        if (!programs.includes(path)) throw new Error('missing');
        return links.get(path) ?? path;
      },
    },
  };
  return { options, reads, files, links };
}

test('a restricted host lists both problems before a start and checks again on reconnect after a profile change', async (t) => {
  const { options, files } = host([codex, agy, bundled]);
  const s = setup({ findPrograms: (o) => findPrograms({ ...options, ...o }) });
  t.after(s.done);
  const first = await hello(s);
  assert.deepEqual(
    first.welcome.problems.map((p) => p.code),
    ['userns-codex', 'userns-antigravity'],
  );
  for (const { code, message } of first.welcome.problems) assert.equal(message, usernsAdvice(code).reason);
  assert.deepEqual(s.launches, []);
  first.input.end();
  await first.msgs.ended;
  files.set('/etc/apparmor.d/postbox-agy', '/opt/real/agy flags=(unconfined) {\n userns,\n}');
  const second = await hello(s);
  assert.deepEqual(
    second.welcome.problems.map((p) => p.code),
    ['userns-codex'],
  );
});

test('only an installed harness that needs namespaces reports a restriction', async () => {
  for (const [program, code] of [
    [codex, 'userns-codex'],
    [agy, 'userns-antigravity'],
  ]) {
    const { options } = host([program, '/opt/tools/claude', '/opt/tools/kiro-cli']);
    assert.deepEqual(
      (await findPrograms(options)).problems.map((p) => p.code),
      [code],
    );
  }
  const { options, reads } = host(['/opt/tools/claude', '/opt/tools/kiro-cli']);
  assert.deepEqual((await findPrograms(options)).problems, []);
  assert.deepEqual(reads, []);
});

test('a missing, unreadable, malformed or unrestricted setting, or a non-Linux host, adds no problem', async () => {
  const { options, files, reads } = host();
  for (const value of ['0\n', '10', '', '1 unknown', null]) {
    if (value === null) files.delete(restriction);
    else files.set(restriction, value);
    assert.deepEqual((await findPrograms(options)).problems, []);
  }
  assert.deepEqual(reads, Array(5).fill(restriction));
  options.userns.platform = 'darwin';
  files.set(restriction, '1');
  assert.deepEqual((await findPrograms(options)).problems, []);
  assert.equal(reads.length, 5);
});

test('an exact userns profile for a system or bundled bwrap clears Codex alone while the restriction stays on', async () => {
  for (const path of [system, bundled]) {
    const { options, files } = host([codex, agy, path]);
    files.set('/etc/apparmor.d/local-bwrap', `abi <abi/4.0>,\nprofile bubblewrap "${path}" flags=(unconfined) {\n userns,\n}`);
    assert.deepEqual(
      (await findPrograms(options)).problems.map((p) => p.code),
      ['userns-antigravity'],
    );
  }
});

test('the npm wrapper can use its platform package’s bundled bwrap', async () => {
  const root = '/opt/node_modules/@openai/codex';
  const path = root + '/node_modules/@openai/codex-linux-x64/vendor/x86_64-unknown-linux-musl/codex-resources/bwrap';
  const { options, files, links } = host([codex, path]);
  options.userns.arch = 'x64';
  links.set(codex, root + '/bin/codex.js');
  files.set('/etc/apparmor.d/postbox-userns', `"${path}" flags=(unconfined) { userns, }`);
  assert.deepEqual((await findPrograms(options)).problems, []);
});

test('a later bwrap on PATH with a grant does not cover the first one', async () => {
  const { options, files } = host([codex, '/opt/tools/bwrap', system]);
  files.set('/etc/apparmor.d/bwrap', `${system} flags=(unconfined) { userns, }`);
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-codex'],
  );
});

test('a trailing comment on an active namespace grant does not hide it', async () => {
  const { options, files } = host([agy]);
  files.set('/etc/apparmor.d/agy', '/opt/real/agy flags=(unconfined) {\n userns, # terminal sandbox\n}');
  assert.deepEqual((await findPrograms(options)).problems, []);
});

test('hidden profiles and backup copies cannot clear a sandbox warning', async () => {
  const { options, files } = host([agy]);
  for (const name of ['.agy', 'agy~', 'agy.bak', 'agy.disabled', 'agy.dpkg-old', 'agy.pacnew', 'agy.pacsave', 'agy.rpmnew', 'agy.orig']) {
    files.set(`/etc/apparmor.d/${name}`, '/opt/real/agy flags=(unconfined) { userns, }');
  }
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-antigravity'],
  );
});

test('unrelated, disabled, commented or stale profiles cannot hide a restriction', async () => {
  const { options, files } = host([codex, agy, bundled]);
  files.set('/etc/apparmor.d/agy', '# /opt/real/agy flags=(unconfined) { userns, }');
  files.set('/etc/apparmor.d/old-bwrap', '/opt/old/@openai/codex-resources/bwrap flags=(unconfined) { userns, }');
  files.set('/etc/apparmor.d/other-agy', '/opt/tools/agy flags=(unconfined) { userns, }');
  files.set('/etc/apparmor.d/postbox-agy', '/opt/real/agy flags=(unconfined) { userns, }');
  files.set('/etc/apparmor.d/disable/postbox-agy', '');
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-codex', 'userns-antigravity'],
  );
});

test('only known codes select fixed advice with a narrow, non-overwriting profile and a separate broader option', async () => {
  for (const code of ['toString', '__proto__', 'userns-codex\n$(something)', null]) assert.equal(usernsAdvice(code), null);
  for (const [code, modes] of [
    ['userns-codex', /Codex.*Ask.*Accept edits.*Auto/],
    ['userns-antigravity', /Antigravity.*Auto/],
  ]) {
    const { reason, command, broader } = usernsAdvice(code);
    assert.match(reason, modes);
    assert.match(reason, /AppArmor.*unprivileged user namespaces/);
    assert.match(command, /abi <abi\/4\.0>,/);
    assert.match(command, /flags=\(unconfined\) \{\s*userns,/);
    assert.match(command, /conv=excl/);
    assert.match(command, /export LC_ALL=C PATH=\/usr\/sbin:\/usr\/bin:\/sbin:\/bin/);
    assert.match(command, /IFS= read -r exe <\/dev\/tty/);
    assert.match(command, /apparmor_parser -a/);
    assert.ok(command.indexOf('apparmor_parser') < command.indexOf('sudo dd'), 'a rejected profile is never saved');
    assert.match(command, /realpath -e/);
    assert.match(command, /\[!A-Za-z0-9._@\+\/-\]/);
    assert.doesNotMatch(command, /sysctl|\*\*|eval|tee /);
    assert.match(broader, /system-wide.*kernel\.apparmor_restrict_unprivileged_userns=0/);
  }
  assert.match(usernsAdvice('userns-codex').command, /codex-resources\/bwrap/);
  assert.match(usernsAdvice('userns-antigravity').command, /agy/);
});

test('named profiles with local includes, other rules and any flags clear the corresponding warnings', async () => {
  const { options, files, reads } = host([codex, agy, system]);
  files.set(
    '/etc/apparmor.d/site-policy',
    `@{site} = /opt
  profile bwrap /usr/bin/bwrap flags=(unconfined) {
    userns,
    include if exists <local/bwrap>
  }
  profile "terminal sandbox" "/opt/real/agy" flags=(attach_disconnected, mediate_deleted) {
    include <abstractions/base>
    /etc/{hosts,passwd} r, allow userns, network,
  }`,
  );
  files.set('/etc/apparmor.d/unused', 'other policy');
  assert.deepEqual((await findPrograms(options)).problems, []);
  assert.deepEqual(reads, [restriction, '/etc/apparmor.d/site-policy']);
});

test('a denial, comment, nested profile or neighbor’s grant cannot clear the warning', async () => {
  for (const body of [
    'deny userns,',
    'allow userns, audit deny userns,',
    'deny\n userns,',
    '# userns,\n',
    'profile nested { userns, }',
    'include if exists <local/bwrap>',
    'file "/tmp/x, userns," r,',
  ]) {
    const { options, files } = host([codex, system]);
    files.set('/etc/apparmor.d/bwrap', `profile sandbox ${system} { ${body} } profile other /other { allow userns, }`);
    const [{ code, message }] = (await findPrograms(options)).problems;
    assert.equal(code, 'userns-codex-uncertain', body);
    assert.equal(message, usernsAdvice(code).reason);
    assert.match(message, /Codex.*AppArmor/);
    assert.doesNotMatch(message, /install|sudo|\/usr\/bin/);
    assert.ok(!usernsAdvice(code).command);
  }
});

test('a malformed attachment warns only for its program, and a grant on another copy still clears the warning', async () => {
  const { options, files } = host([codex, system, bundled, agy]);
  files.set('/etc/apparmor.d/bwrap', `profile sandbox ${system} unknown syntax { userns,`);
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-codex-uncertain', 'userns-antigravity'],
  );
  files.set('/etc/apparmor.d/other', `${bundled} { userns, }`);
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-antigravity'],
  );
});

test('a file rule or a similar attachment path is not a profile for agy', async () => {
  const { options, files } = host([agy]);
  files.set('/etc/apparmor.d/agy', 'profile other /opt/real/agy2 { /opt/real/agy ix, userns, }');
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-antigravity'],
  );
});

test('unresolved attachments and unreadable or oversized agy policies are inconclusive', async () => {
  for (const text of ['profile agy { userns, }', 'profile agy @{bin}/agy { allow userns, }', 'unknown /opt/real/agy { userns, }', ' '.repeat(131073), null]) {
    const { options, files } = host([agy]);
    files.set('/etc/apparmor.d/agy', text);
    const [{ code, message }] = (await findPrograms(options)).problems;
    assert.equal(code, 'userns-antigravity-uncertain');
    assert.equal(message, usernsAdvice(code).reason);
    assert.match(message, /Antigravity.*Auto.*AppArmor/);
    assert.ok(!usernsAdvice(code).command);
  }
});

test('profile discovery bounds reads, prioritizes named policies and warns if the search is incomplete', async () => {
  const { options, files, reads } = host([agy, codex, system]);
  for (let n = 0; n < 600; n++) files.set('/etc/apparmor.d/site-' + n, '');
  files.set('/etc/apparmor.d/bwrap', `${system} { allow userns, }`);
  assert.deepEqual(
    (await findPrograms(options)).problems.map((p) => p.code),
    ['userns-antigravity-uncertain'],
  );
  assert.equal(reads[1], '/etc/apparmor.d/bwrap');
  assert.equal(reads.length, 513);
});

test('an unquoted brace attachment warns as inconclusive instead of missing', async () => {
  const { options, files } = host([codex, system]);
  files.set('/etc/apparmor.d/bwrap', 'profile bwrap /usr/{bin,sbin}/bwrap { userns, }');
  const codes = (await findPrograms(options)).problems.map((p) => p.code);
  assert.deepEqual(codes, ['userns-codex-uncertain']);
});

test('matching attachment globs warn as inconclusive while unrelated globs stay missing', async () => {
  for (const profile of [
    'profile sb /usr/bin/bw* { userns, }',
    'profile sb "/usr/bin/bw*" { userns, }',
    'profile sb /usr/bin/bwr?p { userns, }',
    'profile sb /usr/**/bwrap { userns, }',
  ]) {
    const { options, files } = host([codex, system]);
    files.set('/etc/apparmor.d/site', profile);
    const codes = (await findPrograms(options)).problems.map((p) => p.code);
    assert.deepEqual(codes, ['userns-codex-uncertain'], profile);
  }
  const { options, files } = host([codex, system]);
  files.set('/etc/apparmor.d/site', 'profile foo /usr/bin/foo* { userns, }\nprofile bar /usr/{sbin,local}/bwrap { userns, }');
  const codes = (await findPrograms(options)).problems.map((p) => p.code);
  assert.deepEqual(codes, ['userns-codex']);
});
