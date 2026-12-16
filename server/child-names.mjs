// The temporary names of child agents (#1614): an adjective and a noun, such as brisk-otter. Plain, short words that
// aren’t people’s names, roles or states an agent shows, so a name can’t be read as any of those.

const ADJECTIVES =
  'amber bold brave brisk bright calm clear clever cool copper coral crisp dapper deep eager early fair fleet fresh gentle glad golden green happy hazel honest humble ivory jade jolly keen kind lively lucky mellow merry mild misty neat nimble noble olive opal plucky polite proud quick quiet rapid ready royal ruby rustic sandy scarlet sharp shiny silver sleek smooth snowy solar steady sunny swift teal tidy velvet vivid warm wise witty'.split(
    ' ',
  );
const NOUNS =
  'acorn aspen badger beacon beaver birch bison brook canyon cedar comet condor coral cove crane creek cricket daisy delta dolphin eagle ember falcon fern finch fjord fox gecko glacier grove gull harbor hare hawk heron ibis iris island jay juniper kestrel kite koala lagoon lantern lark lemur lily linden lotus lynx magpie maple marten meadow mesa moose moth newt oak ocelot orchid osprey otter owl panda pebble pelican pine plover pond poppy puffin quail raven reef ridge robin salmon sparrow spruce starling summit swan tern thistle tiger trout tulip valley walnut willow wren'.split(
    ' ',
  );

/**
 * A name no one has had: not a persona’s handle, nor any child’s of this conversation, open or closed, so an old mention
 * can’t reach a newer child. A number follows once chance has found only taken ones.
 * @param {(name: string) => boolean} taken @param {() => number} [random]
 */
export function childName(taken, random = Math.random) {
  const pick = (/** @type {string[]} */ words) => words[Math.floor(random() * words.length)];
  let name = '';
  for (let i = 0; i < 50; i++) {
    name = `${pick(ADJECTIVES)}-${pick(NOUNS)}`;
    if (!taken(name)) return name;
  }
  let n = 2;
  while (taken(`${name}-${n}`)) n++;
  return `${name}-${n}`;
}
