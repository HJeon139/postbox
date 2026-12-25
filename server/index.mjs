// Postbox server: serves the app, the API, live updates over server-sent events, the MCP endpoint and
// the sandbox frames for agent-written apps. Node only, no dependencies.
//
//   node server/index.mjs [--port 4173] [--data <folder>] [--fresh] [--demo] [--hosted <settings file>]
//
// The same as the postbox command (bin/postbox.mjs), which reads the flags and finds the data folder (server/home.mjs).

import { randomBytes, timingSafeEqual } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dropSessionCredentials } from '../shared/claude-inbound.mjs';
import { AdapterRegistry } from './adapters/adapter.mjs';
import { MockAdapter } from './adapters/mock.mjs';
import { appAnimating } from './app-animating.mjs';
import { openLink } from './app-links.mjs';
import { clickEvent, noteApp } from './app-notes.mjs';
import { publishApp } from './app-publish.mjs';
import { askAgyQuota, PROBES, registerBackends, startedBanner } from './backends.mjs';
import { buildInfo } from './build-info.mjs';
import { dismissFailed } from './card-needs.mjs';
import { holdChildren, sweepChildren } from './child-close.mjs';
import { openDataFolder } from './data-folder.mjs';
import { dataFolder } from './home.mjs';
import { checkHosted } from './hosted-settings.mjs';
import { hostsRoute } from './hosts-routes.mjs';
import { closeServer, httpServer } from './http-server.mjs';
import { whoIs } from './identity/session.mjs';
import { itemsRoute } from './items-routes.mjs';
import { createLagLog } from './lag-log.mjs';
import { listen as listenServer } from './listen.mjs';
import { liveStreams } from './live-streams.mjs';
import { handleMcp } from './mcp.mjs';
import { modelListsIn } from './model-lists.mjs';
import { Narrator, narrationInstalled } from './narration/narrator.mjs';
import { updatePersonaGuarded } from './narrow-save.mjs';
import { stamped } from './page-html.mjs';
import { pageState } from './page-state.mjs';
import { createPersonaFor } from './persona-create.mjs';
import { projectsRoute } from './project-routes.mjs';
import { hostManagerFor, startHosts, stopHosts } from './remote/serve.mjs';
import { readJson as json } from './request-body.mjs';
import { requestGate } from './request-gate.mjs';
import { settleInterrupted, stopStreaming } from './restart-sweep.mjs';
import { SAME_ORIGIN_ONLY } from './review-files.mjs';
import { moveReviews } from './review-pass.mjs';
import { servedRevision } from './review-revisions.mjs';
import { servedReview } from './review-route.mjs';
import { roomFileRoute } from './room-files.mjs';
import { installRunClock, runClockOn } from './run-clock-install.mjs';
import { httpError, Runtime } from './runtime.mjs';
import { settleLedger, stopTimers } from './runtime-close.mjs';
import { sandboxRoute } from './sandbox-routes.mjs';
import { seed } from './seed.mjs';
import { decodePath, file, mediaPath, servedFile } from './served-files.mjs';
import { sessionRoute } from './session-routes.mjs';
import { saveSettings } from './settings-route.mjs';
import { setupRoute } from './setup-routes.mjs';
import { watchStalls } from './stall-wakes.mjs';
import { setStandIn, watchStandIn } from './stand-in.mjs';
import { startupPass } from './startup-pass.mjs';
import { storedFileRoute } from './stored-files.mjs';
import { searchOf } from './thread-search.mjs';
import { promptsFileFor } from './turn-prompt.mjs';
import { upload } from './upload.mjs';
import { startViewApp } from './view-app/view-app.mjs';
import { viewOf } from './view-app/view-of.mjs';
import { startWorktreeCleanup } from './worktree-cleanup.mjs';

/** The routes that stop an agent’s turn, a background job or a `!` command: allowed while the store is closed, as Stop must be. */
const STOP_ROUTE = /^\/api\/(sessions\/[^/]+\/(stop|jobs\/[^/]+\/stop)|threads\/[^/]+\/shell\/[^/]+\/stop)$/;

const ROOT = resolve(fileURLToPath(new URL('..', import.meta.url)));

const STATIC = {
  '/app/': join(ROOT, 'app'),
  '/shared/': join(ROOT, 'shared'),
  '/kit/': join(ROOT, 'app', 'kit'),
};
// /media/ serves the media that comes with Postbox, then the media agents added to the data folder (#90). It’s the only
// place an app’s sandbox loads images from (server/sandbox.mjs), and the package’s own folder isn’t the person’s to
// write in: an upgrade replaces it.
const BUNDLED_MEDIA = join(ROOT, 'app', 'media');
// The data folder’s media is images only, each sent as a sandboxed page with no script if it’s opened: an agent, or an
// archive it unpacked, could put an HTML page or a scripted SVG there, and on Postbox’s origin it would carry the page’s
// token cookie. It goes without the open CORS header, too, which would let another site’s script read it.
const MEDIA_HEADERS = { 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'" };
// A command’s output from the work ledger (#132) is text the page reads, never a page, and it stays on Postbox’s own
// origin (#820).
const OUTPUT_HEADERS = { 'content-type': 'text/plain; charset=utf-8', 'x-content-type-options': 'nosniff', ...SAME_ORIGIN_ONLY };

/**
 * @param {{ port?: number, dataDir?: string, fresh?: boolean, demo?: boolean, quiet?: boolean, claudeHome?: string, listen?: boolean,
 *           host?: string, spawnShell?: typeof import('node:child_process').spawn, openUrl?: (cmd: [string, string[]]) => Promise<unknown>, hosts?: import('./remote/hosts.mjs').HostManager|null,
 *           wake?: Parameters<typeof import('./remote/wake.mjs').watchWake>[1], probes?: Partial<typeof PROBES>, archiveTurns?: boolean,
 *           account?: import('./identity/index.mjs').Principal, signIn?: import('./identity/index.mjs').SignIn, publicOrigin?: string }} [opts]
 *   claudeHome: where the person’s Claude Code config is read for the persona sheet’s MCP list (the home folder;
 *   checks pass a temp folder, so they never read the real one)
 *   account: who the computer’s account is (server/identity/index.mjs, #558); tests and screenshot runs pass a fixture person’s
 *   signIn: a hosted Postbox’s sign-in (designs/architecture/hosted.md); given, every request is whoever signed in, or refused
 *   publicOrigin: a hosted Postbox’s one public address, which it answers in place of 127.0.0.1 (server/request-gate.mjs)
 *   listen: false builds everything but doesn’t listen, so tests can call the returned handle(req, res) directly
 *   host: the address it listens on, 127.0.0.1; `!` commands refuse to run on any other (tests check that)
 *   spawnShell: how `!` commands start (tests pass a fake)
 *   openUrl: how an app’s link opens in the default browser (server/app-links.mjs; tests pass a fake)
 *   hosts: the remote hosts’ manager (#120). Left out, Postbox makes its own (server/remote/hosts.mjs), keeping the
 *   hosts’ tokens in dataDir; tests pass a fake, or null for none, and then agents run only on this computer
 *   wake: the clock and timers that notice this computer waking, so the hosts reconnect (tests pass fakes)
 *   probes: how the real backends are looked for (PROBES); tests pass fakes, which turn them on even with
 *   POSTBOX_BACKENDS=mock
 */
export async function start({
  port = 4173,
  dataDir = dataFolder({ root: ROOT }).dataDir,
  fresh = false,
  demo = false,
  quiet = false,
  claudeHome = homedir(),
  listen = true,
  host = '127.0.0.1',
  spawnShell = undefined,
  openUrl = undefined,
  hosts: given = undefined,
  wake = undefined,
  probes = undefined,
  archiveTurns = false,
  account = undefined,
  signIn = undefined,
  publicOrigin = undefined,
} = {}) {
  // Before anything is opened: sign-in settings that leave something out stop the start, with nothing held (#1733).
  checkHosted({ signIn, publicOrigin });
  dropSessionCredentials(); // no agent inherits the session Postbox may have been started from (#2056)
  const origin = publicOrigin ?? `http://127.0.0.1:${port}`;
  process.env.POSTBOX_ORIGIN = origin;
  const { store, blobs, mediaDir } = await openDataFolder(dataDir, { fresh });
  const adapters = new AdapterRegistry().register(new MockAdapter());
  const { real, claude, kiro, agy, codex, usage } = await registerBackends(adapters, { dataDir, demo, probes });
  const config = {
    origin,
    workRoot: join(dataDir, 'workspaces'), // beside it, `worktrees` holds child agents’ (children.mjs)
    hosted: Boolean(signIn), // on a server for a team: people sign in, and agents work on hosts (hosted.md)
    // Which build this is, shown under Personas in the sidebar.
    build: buildInfo({ root: ROOT }),
    imageOrigins: [origin, 'https://www.gutenberg.org', 'https://upload.wikimedia.org'],
    versions: { claudeCode: claude, kiroCli: kiro, antigravityCli: agy, codex },
    // The person’s Claude Code user settings live here: the permissions panel reads and writes their rules (#66).
    home: claudeHome,
    archiveTurns: archiveTurns === true, // the archive pass (#305), off until step 4: only `true` turns it on
    promptsFile: promptsFileFor(dataDir), // each turn’s prompt, only in UAT recording mode (server/turn-prompt.mjs)
  };
  // Kokoro is optional; without it, narration says it isn’t installed.
  const narrator = narrationInstalled() ? new Narrator({ modelsDir: join(dataDir, 'models'), blobs }) : null;
  // The hosts’ links (#120), made on first use (server/remote/serve.mjs).
  const hosts = hostManagerFor(given, () => rt, dataDir, config.build.version);
  // Each backend’s models, from its harness here or on a host, each offering the last list it gave (#1302, #1304).
  const models = modelListsIn(dataDir, adapters, hosts, () => rt, !signIn);
  const rt = new Runtime({ store, adapters, config, blobs, narrator, spawnShell, hosts });
  models.runs.listen(rt); // how each model’s turns end, for the Model field (#1977)
  // view_app’s browser, downloaded only after the person agrees (#95; designs/architecture/view-app.md, “Agents see their app”).
  startViewApp(rt, { dataDir, origin: () => `http://127.0.0.1:${/** @type {any} */ (server.address())?.port ?? port}` });
  const firstReal = ['claude-code', 'kiro-cli', 'antigravity-cli', 'codex'].find((b) => adapters.runsHere(b)) ?? 'mock';
  await seed(rt, { dataDir, backend: firstReal, demo });
  if (listen) holdChildren(rt); // until listening’s sweep, once what the restart cut off has gone on (#2548)
  // Each pass over what’s stored apart (startup-pass.mjs): one a stored record stops is logged, and Postbox starts.
  startupPass('settling the turns the restart cut off', () => settleInterrupted(rt));
  startupPass('failing the uploads the restart cut off', () => rt.uploads.restarted());
  startupPass('ending the replies still streaming', () => stopStreaming(rt));
  startupPass('setting the schedules again', () => rt.rearmSchedules());
  startupPass('watching for stalled rooms', () => watchStalls(rt)); // #1746
  startupPass('watching for rooms stuck on the person', () => watchStandIn(rt, join(dataDir, 'stand-in.jsonl'))); // #2590
  if (runClockOn()) installRunClock(rt); // timed UAT trials only (#1526)
  startupPass('expiring the permission cards', () => rt.expireStalePermissions());
  startupPass('expiring the commands', () => rt.work.expireStale());
  startupPass('expiring the background jobs', () => rt.expireStaleJobs());
  startupPass('watching the mirrored sessions again', () => rt.rearmMirrors());
  // The worktrees of deleted agents and projects that hold nothing to lose (#2230); in the background.
  const worktrees = startWorktreeCleanup(store, join(dataDir, 'workspaces'), {
    exits: () => rt.running.exitsOfDeleted((id) => Boolean(store.pending.session(id))),
  });
  const agyQuota = askAgyQuota(rt, usage, agy); // its bar before its agent’s first turn (#1494), not waited on
  // Turns that went on on their hosts are attached again, each host’s status is kept for the page, and the hosts
  // reconnect when this computer wakes (#120).
  const stopWake = startHosts(rt, hosts, wake);

  // The page’s token (#74): a secret made at each launch, which a browser gets in a cookie when it loads `/`. Every
  // write needs it, so an agent that uses Postbox’s API with curl, casually or because something told it to, can’t
  // post as the person. The cookie is HttpOnly (neither the page’s script nor an app can read it) and SameSite=Strict
  // (another site can’t make the browser send it). A page on another port of this computer is the same site, so the
  // browser does send it there: the Origin check refuses those. Cookies don’t keep ports apart, so its name has the
  // port, and two Postboxes on one computer don’t overwrite each other’s.
  const token = Buffer.from(randomBytes(32).toString('base64url'));
  const cookieName = `pb_token_${port}`;
  // Hosted, it is sent only over TLS, as the public origin is reached (designs/architecture/hosted.md, “The address it answers”).
  const setCookie = `${cookieName}=${token}; HttpOnly; SameSite=Strict; Path=/${publicOrigin ? '; Secure' : ''}`;
  const cookieRe = new RegExp(`(?:^|;\\s*)${cookieName}=([^;]*)`); // lint-allow regex: pb_token_ and the port number
  const hasToken = (req) => {
    const sent = Buffer.from(String(req.headers.cookie ?? '').match(cookieRe)?.[1] ?? '');
    return sent.length === token.length && timingSafeEqual(sent, token);
  };
  // Only a browser gets it: a navigation, or the page’s own fetch of `/` (its token refresh after a restart), which
  // browsers mark with Fetch Metadata headers. A plain `curl /` sends none, so it gets the page and no cookie. A
  // process that forges these headers on purpose still can; see designs/architecture/security-boundaries.md, “Writes need the page’s token”.
  const fromBrowser = (req) =>
    req.headers['sec-fetch-mode'] === 'navigate' || req.headers['sec-fetch-site'] === 'same-origin' || req.headers['sec-fetch-site'] === 'none';

  // Who it answers before any route, and what runs only on this computer alone (server/request-gate.mjs).
  const gate = requestGate({ port, host: () => host, publicOrigin });
  // Who each request is from (#558): the provider’s answer, and the person that is.
  const who = whoIs({ store, account, signIn });

  // The pages’ live updates: the store’s events over server-sent events (server/live-streams.mjs).
  let lagLog;
  const {
    streams,
    stop: stopStreams,
    stream,
    headers,
  } = liveStreams(store, undefined, { running: rt.running, lagLog: { recordLiveEvent: (e) => lagLog?.recordLiveEvent(e) } });
  lagLog = createLagLog({ dataDir, store, streams, ...(quiet ? { log: () => {} } : {}) });
  const search = searchOf(store);
  let offlineUntil = 0;

  /** @param {import('node:http').IncomingMessage} req @param {import('node:http').ServerResponse} res */
  const handle = (req, res) =>
    lagLog.trackRequest(req, res, async () => {
      try {
        await route(req, res);
      } catch (e) {
        const status = e.status ?? 500;
        // With the route, its query left out, so a programming error’s log says which request hit it. The method and path
        // are arguments, not part of the format string, so a %s in a path can’t take the error’s place.
        if (status === 500) console.error('Postbox couldn’t answer %s %s:', req.method, String(req.url).split('?')[0], e);
        if (!res.headersSent)
          send(res, status, {
            error:
              e.userMessage ?? (status === 500 ? 'Something went wrong on the server. Try again; if it keeps happening, check the server log.' : e.message),
            fieldErrors: e.fieldErrors,
            code: e.code,
            // What to do about a host’s failure (#120): the page shows it under the error.
            next: e.status ? e.next : undefined,
          });
        else res.end();
      }
    });
  const server = httpServer(gate.overTls(handle));

  async function route(req, res) {
    const url = new URL(req.url, origin);
    const path = url.pathname;
    if (gate.health(req, res, path)) return;
    gate.admit(req);
    // Every write needs the page’s token (#74), except /mcp, where agents call Postbox’s tools with their session.
    if (req.method !== 'GET' && req.method !== 'HEAD' && path !== '/mcp' && !hasToken(req))
      throw Object.assign(
        httpError(
          403,
          'This request came from outside the Postbox page, so Postbox refused it. Changes need the token that only the page you opened has; if this is that page, reload it.',
        ),
        { code: 'token' },
      );

    const person = await who.of(req, path);

    // While the store can’t be written (#508’s storage design, “When a write fails (ST-3)”), every write is refused here
    // with the cause, before it reaches the runtime; reads, Retry and Stop still answer. The tools have the same gate
    // in server/mcp.mjs.
    if (!store.writable && req.method !== 'GET' && req.method !== 'HEAD' && path !== '/mcp' && path !== '/api/store/retry' && !STOP_ROUTE.test(path))
      throw Object.assign(httpError(503, store.cause?.message ?? 'Postbox can’t save changes right now.'), { code: 'store-closed' });
    if (path === '/api/store/retry' && req.method === 'POST') {
      if (store.writable) throw httpError(409, 'Nothing to retry: Postbox is saving changes. If a page still shows the status line, reload it.');
      await store.reload().catch((e) => {
        throw httpError(503, e.message);
      });
      return send(res, 200, { store: store.status });
    }

    if (path === '/' || path === '/index.html')
      return file(
        res,
        await servedFile(STATIC['/app/'], 'index.html'),
        { ...appHeaders(config), ...(fromBrowser(req) ? { 'set-cookie': setCookie } : {}) },
        req,
        stamped(config.build),
      );
    if (path === '/favicon.svg') return file(res, await servedFile(BUNDLED_MEDIA, 'favicon.svg'), {}, req);
    // No file here answers another origin’s script (#1272): sandbox pages inline the kit and the stylesheet, and load
    // /media/ only as images, which need no cross-origin read.
    if (path.startsWith('/media/')) {
      const media = await mediaPath(BUNDLED_MEDIA, mediaDir, path.slice('/media/'.length));
      return file(res, media.real, media.bundled ? {} : MEDIA_HEADERS, req);
    }
    for (const [prefix, dir] of Object.entries(STATIC)) {
      if (path.startsWith(prefix)) return file(res, await servedFile(dir, path.slice(prefix.length)), {}, req);
    }

    // Sandbox frames: agent apps and Mermaid diagrams (server/sandbox-routes.mjs).
    const sandbox = sandboxRoute(store, origin, gate.framedBy(req), path, url);
    if (sandbox) return raw(res, 200, sandbox.html, sandbox.headers);
    let m;

    if (path === '/mcp') {
      if (req.method !== 'POST') return raw(res, 405, 'Use POST for MCP requests.', { allow: 'POST' });
      const out = await handleMcp(rt, url.searchParams.get('session'), await json(req), url.searchParams.get('turn'), res);
      return out === null ? raw(res, 202, '') : send(res, 200, out);
    }

    if (path === '/api/state' && req.method === 'GET')
      return send(res, 200, pageState({ store, rt, adapters, origin, demo, real, config, headers, me: person }));
    // A conversation’s items by range, and its search (#1155).
    const itemsDid = itemsRoute(store, search, path, req.method, url, headers, (id) => rt.workGit(id));
    if (itemsDid !== null) return send(res, 200, itemsDid instanceof Promise ? await itemsDid : itemsDid);
    // What a persona would load, for its sheet: its MCP servers and skills (server/setup-routes.mjs).
    const setupDid = await setupRoute(rt, path, req.method, url, claudeHome);
    if (setupDid) return send(res, setupDid.status, setupDid.body);
    // The permissions panel (#66): one agent’s mode, rules with their sources, folders and tools.
    if (path === '/api/permissions' && req.method === 'GET') {
      const q = (k) => url.searchParams.get(k) || null;
      return send(res, 200, await rt.permissionsView({ sessionId: q('sessionId'), personaId: q('personaId'), projectId: q('projectId') }));
    }
    // The work ledger (#132): where each change stands in git, a file’s diff and a command’s output.
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/work\/git$/)) && req.method === 'GET') return send(res, 200, await rt.workGit(m[1]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/work\/files\/([^/]+)\/diff$/)) && req.method === 'GET')
      return send(res, 200, await rt.workDiff(m[1], m[2], url.searchParams.get('change')));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/work\/commands\/([^/]+)\/output$/)) && req.method === 'GET')
      return raw(res, 200, await rt.workOutput(m[1], m[2]), OUTPUT_HEADERS);
    // A room asset, or a changed file as the agents left it, for Work’s viewer (#1446).
    const viewed = await roomFileRoute(rt, path, req.method, url);
    if (viewed) return raw(res, 200, viewed.bytes, viewed.headers);
    // A data file an app’s version carries (#54), for the app’s postbox.file(name). Text, never run as a page.
    if ((m = path.match(/^\/api\/apps\/([^/]+)\/files\/([^/]+)$/)) && req.method === 'GET')
      return raw(res, 200, await rt.appFile(decodePath(m[1]), decodePath(m[2]), Number(url.searchParams.get('v')) || undefined), {
        'content-type': 'text/plain; charset=utf-8',
        'x-content-type-options': 'nosniff',
        'content-security-policy': "sandbox; default-src 'none'",
        'cache-control': 'no-store',
        ...SAME_ORIGIN_ONLY,
      });
    // A review’s file (#780, #2219): only one on that item; every miss is the same 404 (server/review-file-route.mjs).
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/files\/([^/]+)$/)) && req.method === 'GET') {
      const [threadId, itemId, name] = m.slice(1).map(decodePath);
      return await rt.assets.sendReviewFile({ threadId, itemId, name, query: url.searchParams }, req, res);
    }
    // A page of a review’s threads, by its cursor (#2217); every miss is the same 404.
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/review$/)) && req.method === 'GET') {
      const served = await servedReview(rt, decodePath(m[1]), decodePath(m[2]), url.searchParams);
      if (!served) throw httpError(404, 'That isn’t a review in this conversation. Reload the page to see it as it is now.');
      return send(res, 200, served);
    }
    // An older revision of a review, as text (#2213): only one its item names; every miss is the same 404.
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/revisions\/(\d+)$/)) && req.method === 'GET') {
      const served = await servedRevision(store, decodePath(m[1]), decodePath(m[2]), m[3]);
      if (!served) throw httpError(404, 'That revision’s text wasn’t kept.');
      return raw(res, 200, served.bytes, served.headers);
    }
    if (path === '/api/stream' && req.method === 'GET') {
      if (Date.now() < offlineUntil) {
        res.writeHead(503, { 'retry-after': '1' });
        return res.end();
      }
      return stream(req, res, url);
    }

    const body = req.method === 'POST' || req.method === 'PATCH' || req.method === 'PUT' ? (path === '/api/files' ? null : await json(req)) : null;

    if (path === '/api/threads' && req.method === 'POST') return send(res, 201, rt.createThread(body, person.id));
    if ((m = path.match(/^\/api\/threads\/([^/]+)$/)) && req.method === 'DELETE') return send(res, 200, rt.deleteThread(m[1]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)$/)) && req.method === 'PATCH')
      return send(res, 200, Object.hasOwn(body ?? {}, 'standIn') ? setStandIn(rt, m[1], body.standIn) : rt.threads.rename(m[1], body?.title));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/messages$/)) && req.method === 'POST') return send(res, 201, rt.sendMessage(m[1], body, who.sender(person)));
    // A backend’s models, asked of its harness when a model field opens, here or on body.hostId’s host, or one tried with
    // a short turn (server/model-lists.mjs). A POST, so the page’s token gates the process it starts.
    if ((m = path.match(/^\/api\/backends\/([^/]+)\/(models|try)$/)) && req.method === 'POST')
      return send(res, 200, await models.answer(m[2], decodePath(m[1]), body));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/view$/)) && req.method === 'POST') {
      rt.view(m[1], person.id);
      viewOf(rt).noteWindow(body);
      return send(res, 200, { ok: true });
    }
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/queue\/([^/]+)$/)) && req.method === 'PATCH') {
      rt.editQueued(m[1], m[2], body.text);
      return send(res, 200, { ok: true });
    }
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/queue\/([^/]+)$/)) && req.method === 'DELETE') {
      rt.cancelQueued(m[1], m[2]);
      return send(res, 200, { ok: true });
    }
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/queue\/([^/]+)\/send$/)) && req.method === 'POST') return send(res, 200, rt.sendQueuedNow(m[1], m[2]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/act$/)) && req.method === 'POST')
      return send(res, 200, await rt.act(m[1], m[2], body.action, body.values ?? {}, body.revision, who.sender(person)));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/topic$/)) && req.method === 'POST') return send(res, 201, rt.startTopic(m[1], m[2]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/share$/)) && req.method === 'POST')
      return send(res, 201, rt.shareToConversation(m[1], m[2]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/summarize$/)) && req.method === 'POST') return send(res, 200, rt.summarizeBack(m[1], body));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/diagram$/)) && req.method === 'POST')
      return send(res, 200, rt.diagramCheck(m[1], m[2], body));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/dismiss$/)) && req.method === 'POST') return send(res, 200, dismissFailed(rt, m[1], m[2]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/items\/([^/]+)\/retry$/)) && req.method === 'POST') {
      await rt.retry(m[1], m[2]);
      return send(res, 200, { ok: true });
    }
    // Resume, after a turn on a host stopped with Sign-in needed or Interrupted (#120): a 409 says why when there’s
    // nothing to resume.
    if ((m = path.match(/^\/api\/sessions\/([^/]+)\/resume$/)) && req.method === 'POST') return send(res, 200, rt.resumeRemote(m[1]));
    // An agent added to a conversation (#1620); a session’s own actions: Stop, delete, Stop’s question about its jobs and
    // a job’s Stop; and deleting a persona (server/session-routes.mjs).
    const sessionDid = await sessionRoute(rt, path, req.method, body);
    if (sessionDid) return send(res, sessionDid.status, sessionDid.body);
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/agent-command$/)) && req.method === 'POST') return send(res, 201, rt.runAgentCommand(m[1], body));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/shell$/)) && req.method === 'POST') {
      gate.hereAlone(req, '! commands run');
      return send(res, 201, await rt.runShellCommand(m[1], body.command));
    }
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/work\/files\/([^/]+)\/restore$/)) && req.method === 'POST')
      return send(res, 200, await rt.restoreWork(m[1], m[2]));
    if ((m = path.match(/^\/api\/threads\/([^/]+)\/shell\/([^/]+)\/stop$/)) && req.method === 'POST') return send(res, 200, rt.stopShellCommand(m[1], m[2]));
    if (path === '/api/claude-sessions' && req.method === 'GET') return send(res, 200, { sessions: await rt.claudeSessions() });
    if (path === '/api/claude-sessions/attach' && req.method === 'POST') return send(res, 201, await rt.attachClaudeSession(body));
    if (path === '/api/personas' && req.method === 'POST') return send(res, 201, createPersonaFor(rt, store, body));
    if ((m = path.match(/^\/api\/personas\/([^/]+)$/)) && req.method === 'PATCH') return send(res, 200, updatePersonaGuarded(rt, m[1], body));
    if (path === '/api/permissions/rules' && req.method === 'POST') return send(res, 200, await rt.changePermissionRule(body));
    if (path === '/api/permissions/folders' && req.method === 'POST') return send(res, 200, await rt.changePermissionFolder(body));
    // Remote hosts (#120): their routes, reads and writes (server/hosts-routes.mjs).
    const hostsDid = await hostsRoute(rt, path, req.method, body);
    if (hostsDid) return send(res, hostsDid.status, hostsDid.body);
    // Projects: making one, its push repository, its folder and deleting one (server/project-routes.mjs).
    const projectsDid = await projectsRoute(rt, path, req.method, body, url.searchParams, config.hosted);
    if (projectsDid) return send(res, projectsDid.status, projectsDid.body);
    if (path === '/api/files' && req.method === 'POST') return send(res, 201, await upload(req, { blobs, store, uploads: rt.uploads, by: person.id }));
    if ((m = path.match(/^\/api\/uploads\/([^/]+)\/stop$/)) && req.method === 'POST') return send(res, 200, rt.uploads.stopped(m[1], person.id, body.why));
    if (await storedFileRoute(store, blobs, path, req.method, res)) return;
    if ((m = path.match(/^\/api\/apps\/([^/]+)\/(check|event|note|state|query|open|publish|animating)$/)) && req.method === 'POST') {
      const id = decodePath(m[1]);
      if (m[2] === 'open') {
        gate.hereAlone(req, 'Links from apps open');
        return send(res, 200, await openLink(rt, id, body.url, { run: openUrl }));
      }
      if (m[2] === 'publish') return send(res, 200, publishApp(rt, id, body.data));
      if (m[2] === 'animating') return send(res, 200, appAnimating(rt, id, body.version));
      if (m[2] === 'check') return send(res, 200, rt.appCheck(id, body));
      // A click’s send starts a turn; any other is a note for the agent’s next one (#1488, app/js/app-send.mjs).
      if (m[2] === 'event') return send(res, 200, clickEvent(rt, id, body.action, body.values ?? {}));
      if (m[2] === 'note') return send(res, 200, noteApp(rt, id, body.action, body.values ?? {}, body.replaced));
      if (m[2] === 'state') {
        rt.appState(id, body.state);
        return send(res, 200, { ok: true });
      }
      return send(res, 200, { ok: true, result: await rt.appQuery(id, body.tool, body.args ?? {}) });
    }
    if ((m = path.match(/^\/api\/schedules\/([^/]+)\/cancel$/)) && req.method === 'POST') {
      rt.cancelSchedule(m[1]);
      return send(res, 200, { ok: true });
    }
    if (path === '/api/me' && req.method === 'PUT') return send(res, 200, who.saveProfile(person, body));
    if (path === '/api/settings' && req.method === 'PUT') return send(res, 200, saveSettings(store, body));
    if (demo && path === '/api/demo/offline' && req.method === 'POST') {
      // Drops every live connection and refuses new ones for a while, to show reconnecting.
      offlineUntil = Date.now() + Math.min(60000, Number(body.ms) || 5000);
      for (const r of streams) r.destroy();
      streams.clear();
      return send(res, 200, { ok: true, until: offlineUntil });
    }
    if (demo && path === '/api/demo/speed' && req.method === 'POST') {
      process.env.POSTBOX_MOCK_SPEED = String(Math.max(0.05, Math.min(5, Number(body.speed) || 1)));
      return send(res, 200, { ok: true });
    }
    throw httpError(404, `There’s nothing at ${path}.`);
  }

  async function close() {
    await worktrees.stop(); // its git too, so the next Postbox to open the folder doesn’t meet it there (#2230)
    agyQuota.stop(); // agy’s /usage, asked as Postbox started, stops with it (#1494)
    const tried = models.close(); // a list a harness gives after this keeps nothing in the data folder (#1530)
    stopStreams();
    for (const r of streams) r.destroy();
    stopTimers(rt);
    rt.stopMirrors();
    // `!` commands run in their own process groups, so they’d outlive Postbox: SIGINT, then SIGKILL (#67). So do the
    // agents’ CLIs, and the background jobs Postbox kept running (#126, #129).
    await rt.work.stopAll();
    await Promise.all([rt.stopTurns(), tried]);
    stopTimers(rt); // what a turn ending as it stopped started
    // After the turns, whose Stop goes to their hosts over these links (#120).
    await stopHosts(hosts, stopWake);
    stopTimers(rt); // what a remote turn ending as its host’s link closed started
    await settleLedger(rt); // the stopped turns’ records, remote ones too, before the store closes
    narrator?.stop();
    await viewOf(rt).close();
    if (server.listening) await closeServer(server);
    await rt.apps.reviews.settled(); // none writes to a folder another Postbox has
    await lagLog.stop();
    await store.close(); // flushes, and releases the data folder’s lock for the next Postbox
  }
  if (listen) await listenServer(server, port, host, close, () => listening(rt)); // drain (#228), then archive (#305)
  if (!quiet) console.log(startedBanner({ origin, dataDir, adapters, local: rt.localBackends(), found: { claude, kiro, agy, codex }, demo }));
  return {
    server,
    rt,
    store,
    origin,
    /** The request handler, for tests that call routes without a network (start({ listen: false })). */
    handle,
    close,
  };
}

/**
 * Once the server listens: what waited across a restart is drained (#228), then every conversation’s older turns are
 * archived (#305), and reviews from before their comments had a file of their own are moved (#2217). Neither is awaited,
 * and neither rejects: each logs its own failure.
 * @param {any} rt
 */
function listening(rt) {
  rt.drainAll();
  startupPass('closing the temporary agents whose task is over', () => sweepChildren(rt));
  rt.work.archiveAll();
  void moveReviews(rt);
}

// ── HTTP helpers ─────────────────────────────────────────────────────────────────────────

function appHeaders(config) {
  const imgs = config.imageOrigins.filter((o) => o !== config.origin).join(' ');
  return {
    'content-security-policy': `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: ${imgs}; font-src 'self'; frame-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'referrer-policy': 'no-referrer',
    'x-content-type-options': 'nosniff',
  };
}

function raw(res, status, body, headers = {}) {
  res.writeHead(status, headers);
  res.end(body);
}
function send(res, status, obj) {
  // Every route answers with a body. One that answers with nothing is a bug in Postbox, refused before the status is
  // written, so it’s a 500 the page can show and handle() logs with the route, not an empty 200 and a bare TypeError
  // from Buffer.from (#1247’s class).
  if (obj === undefined)
    throw Object.assign(new Error('The route answered with nothing: its runtime call returned undefined, a programming error.'), {
      userMessage: 'Postbox’s server sent no answer to that, a bug in Postbox. Reload the page to see what changed, and report it.',
    });
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  // Bytes, not the string: the socket keeps what it’s given until the page has read it all, and /api/state’s string is
  // as long as the state, two bytes a character once one is past Latin-1. As bytes it leaves the V8 heap at once (#1210).
  res.end(Buffer.from(JSON.stringify(obj)));
}

// Real paths, so a run through a link to the clone starts too.
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  const { main } = await import('../bin/postbox.mjs');
  await main(process.argv.slice(2), start);
}
