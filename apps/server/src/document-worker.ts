import { createLogger } from '@siteflow/observability/server';
import { ensureQueueConfigured, startQueue, stopQueue } from './lib/queue/queue.js';
import { DOCUMENT_QUEUES } from './modules/project/documents/document.jobs.js';
import { registerDocumentWorkers } from './modules/project/documents/document.worker.js';

const logger = createLogger({ name: 'document-worker-process' });

async function runDocumentWorker(): Promise<void> {
  const boss = await startQueue({ role: 'document-worker' });
  await ensureQueueConfigured(boss, DOCUMENT_QUEUES.UPLOADED);
  await ensureQueueConfigured(boss, DOCUMENT_QUEUES.VERSION_CREATED);
  await registerDocumentWorkers(boss);
  logger.info('Dedicated document processing worker is ready');
}

runDocumentWorker().catch((err) => {
  logger.error({ err }, 'Document processing worker failed to start');
  process.exit(1);
});

let isShuttingDown = false;
const shutdown = async () => {
  if (isShuttingDown) return;
  isShuttingDown = true;
  logger.info('Document processing worker shutting down');
  await stopQueue();
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
