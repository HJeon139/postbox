// An attachment’s upload (POST /api/files), through XMLHttpRequest, which reports its progress (#870).

/**
 * Uploads a file, telling onProgress how much has gone (#870): XMLHttpRequest reports an upload’s progress, which
 * fetch doesn’t. A stale page token is fetched again and the upload sent once more, as client.mjs’s write() does for
 * the API.
 * signal stops it: the request is aborted, and the promise rejects with an AbortError (the integrator’s review of
 * #2031: a removed chip’s upload went on to its end, and the server kept the file).
 * @param {File} file @param {(sent: number, total: number) => void} [onProgress] @param {AbortSignal} [signal]
 */
export async function uploadFile(file, onProgress = () => {}, signal = undefined) {
  let r = await sendFile(file, onProgress, signal);
  if (r.status === 403 && r.data.code === 'token') {
    // Under the same signal, so a Remove while the token is fetched again ends here, as an AbortError.
    await fetch('/', { cache: 'no-store', signal });
    // Sent again from its start, so its progress starts over.
    r = await sendFile(file, onProgress, signal);
  }
  // Node’s own 408 has no body: an upload past the server’s request time, which a hosted Postbox can reach (#2022).
  if (r.status === 408) throw new Error('The upload took too long, so Postbox stopped it. Try a smaller file or a faster connection.');
  if (r.status < 200 || r.status >= 300) throw new Error(r.data.error ?? 'The upload failed.');
  return r.data;
}

/**
 * One POST of a file to /api/files: its status and answer. @param {File} file
 * @param {(sent: number, total: number) => void} onProgress @param {AbortSignal} [signal]
 * @returns {Promise<{ status: number, data: any }>}
 */
function sendFile(file, onProgress, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new DOMException('The upload was removed.', 'AbortError'));
    const xhr = new XMLHttpRequest();
    signal?.addEventListener('abort', () => xhr.abort(), { once: true });
    xhr.open('POST', '/api/files');
    xhr.setRequestHeader('content-type', file.type || 'application/octet-stream');
    xhr.setRequestHeader('x-filename', encodeURIComponent(file.name || 'pasted'));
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
    xhr.onerror = () =>
      reject(
        new Error('The upload stopped before it finished: the connection to Postbox dropped or stalled. Check your connection, then attach the file again.'),
      );
    xhr.onabort = () => reject(new DOMException('The upload was removed.', 'AbortError'));
    xhr.send(file);
  });
}
