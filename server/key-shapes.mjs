// Known key shapes, which the permissions panel hides in a hook’s text (server/permission-hooks.mjs, #927).

/** Known key shapes, each whole without a name before it: private keys, cloud, forge, registry and model-provider keys, and JWTs. */
export const KEY_SHAPES = [
  /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g,
  /\b(?:AKIA|ASIA|AGPA|AIDA|AROA|ANPA)[A-Z0-9]{16}\b/g,
  /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})\b/g,
  /\bghs_[A-Za-z0-9]+_eyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, // a GitHub app’s, since April 2026: ghs_APPID_JWT
  /\bnpm_[A-Za-z0-9]{36}\b/g,
  /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/g,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/g,
  /\bxapp-[A-Za-z0-9-]{10,}/g,
  /\bya29\.[A-Za-z0-9_-]{20,}/g,
  /\bGOCSPX-[A-Za-z0-9_-]{20,}/g,
  /\bAIza[0-9A-Za-z_-]{35}\b/g,
  /\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g,
];
