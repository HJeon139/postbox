// The worker disk-use.mjs starts to measure the data folder off the server’s thread: it answers once, and ends.

import { parentPort, workerData } from 'node:worker_threads';
import { folderSize } from './folder-size.mjs';

parentPort?.postMessage(folderSize(workerData.root, { until: Date.now() + workerData.ms }));
