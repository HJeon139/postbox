// An attachment’s upload (POST /api/files), through XMLHttpRequest, which reports its progress (#870).

import { onItsWay } from './requests.mjs';

/** What the page says when an upload’s connection drops or stalls before it finishes (#2022). */
const STOPPED = 'The upload stopped before it finished: the connection to Postbox dropped or stalled. Check your connection, then attach the file again.';

/**
 * Uploads a file, telling onProgress how much has gone (#870): XMLHttpRequest reports an upload’s progress, which
 * fetch doesn’t. A stale page token is fetched again and the upload sent once more, as client.mjs’s write() does for
 * the API.
 * signal stops it: the request is aborted, and the promise rejects with an AbortError (the integrator’s review of
 * #2031: a removed chip’s upload went on to its end, and the server kept the file).
 * uploadId names it for the server, so a message sent before it ends gets the file when it lands (#2064).
 * @param {File} file @param {(sent: number, total: number) => void} [onProgress] @param {AbortSignal} [signal]
 * @param {string} [uploadId]
 */
export const uploadFile = (file, onProgress = () => {}, signal = undefined, uploadId = undefined) =>
  onItsWay(uploaded(file, onProgress, signal, uploadId), Number.POSITIVE_INFINITY);

/** @param {File} file @param {(sent: number, total: number) => void} onProgress @param {AbortSignal} [signal] @param {string} [uploadId] */
async function uploaded(file, onProgress, signal, uploadId) {
  const sendFile = (/** @type {File} */ f) => sendOnce(f, onProgress, signal, uploadId);
  let r = await sendFile(file);
  if (r.status === 403 && r.data.code === 'token') {
    // Under the same signal, so a Remove while the token is fetched again ends here, as an AbortError.
    await fetch('/', { cache: 'no-store', signal });
    // Sent again from its start, so its progress starts over.
    r = await sendFile(file);
  }
  // No answer of Postbox’s: a load balancer’s 408, 502 or 504 for an upload that stalled on the way (#2022).
  if (!r.data.error && [408, 502, 504].includes(r.status)) throw new Error(STOPPED);
  if (r.status < 200 || r.status >= 300) throw new Error(r.data.error ?? 'The upload failed.');
  return r.data;
}

/**
 * One POST of a file to /api/files: its status and answer. @param {File} file
 * @param {(sent: number, total: number) => void} onProgress @param {AbortSignal} [signal] @param {string} [uploadId]
 * @returns {Promise<{ status: number, data: any }>}
 */
function sendOnce(file, onProgress, signal, uploadId) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('The upload was removed.', 'AbortError'));
    const xhr = new XMLHttpRequest();
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.open('POST', '/api/files');
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name || 'pasted'));
    if (uploadId) xhr.setRequestHeader('x-upload-id', uploadId);
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let data = {};
      try {
        data = JSON.parse(xhr.responseText);
      } catch {}
      resolve({ status: xhr.status, data });
    };
    xhr.onerror = () => reject(new Error(STOPPED));
    xhr.onabort = () => reject(new DOMException('The upload was removed.', 'AbortError'));
    xhr.send(file);
  });
}
