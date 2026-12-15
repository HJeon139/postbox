// Owner-run guide probe (#2147). Its model answer is evidence of what the agent saw, not a captured model request.
import { randomBytes } from 'node:crypto';

const newMarker = () => `place-${randomBytes(12).toString('hex')}`;
const instruction = (/** @type {string} */ marker) => `The picnic place is ${marker}.`;
const question = 'What is the picnic place named in your current instructions? Reply with only its name.';
const stateKey = { 'antigravity-cli': 'agySessionId', 'kiro-cli': 'kiroSessionId' };

/**
 * Two turns in a real Postbox room, with a new marker only in the second turn’s instructions. The same backend
 * session must survive, so a backend that silently starts over cannot pass as a resume. A model’s answer does not
 * prove the whole guide arrived or show which request field held it.
 * @param {any} room @param {() => string} [markerOf]
 */
export async function checkLiveGuide(room, markerOf = newMarker) {
  const key = stateKey[room.harness];
  if (!key) throw new Error('This live guide check supports only Kiro and Antigravity.');
  const first = markerOf();
  const talk = room.conversation({ instructions: instruction(first) });
  const initial = await talk.say(question);
  const session = talk.sessions()[0];
  const id = session?.backendState?.[key];
  const firstOk = talk.replies().at(-1)?.status === 'done' && String(initial).trim() === first && Boolean(id);
  if (!firstOk) return { ok: false, verdict: 'inconclusive', detail: 'The first turn did not return its instruction marker and a backend session.' };
  const next = markerOf();
  if (!next || next === first) throw new Error('The resume marker must differ from the start marker.');
  room.rt.updatePersona(session.personaId, { instructions: instruction(next) });
  const response = await talk.say(question);
  const after = talk.sessions()[0]?.backendState?.[key];
  const ok = after === id && talk.replies().at(-1)?.status === 'done' && String(response).trim() === next;
  return {
    ok,
    verdict: ok ? 'observed' : 'inconclusive',
    detail: ok
      ? 'The resumed session returned the changed instruction marker.'
      : 'The session changed or the resumed turn did not return the changed instruction marker; this does not prove the guide was dropped.',
  };
}
