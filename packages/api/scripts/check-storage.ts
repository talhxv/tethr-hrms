import 'dotenv/config';

import { Logger } from '@nestjs/common';

import { ConfigService } from '../src/core/config/config.service';
import { StorageService } from '../src/core/documents/storage.service';

// One-shot readiness check for object storage: proves the bucket exists (and
// creates it when STORAGE_AUTO_CREATE_BUCKET allows), then mints a signed upload
// URL. Run against an environment to diagnose "could not create an upload link"
// before users do:
//
//   npm run check:storage -w @hrms/api
//
// Exit code 0 means a candidate's CV upload would get a URL.
async function main(): Promise<void> {
  const log = new Logger('storage-check');
  const storage = new StorageService(new ConfigService());
  log.log(`Storage driver: ${storage.activeDriver}`);

  const bucketState = await storage.ensureBucketReady();
  if (bucketState === 'unavailable') {
    process.exitCode = 1;
    return;
  }

  const upload = await storage.createSignedUpload({
    storageKey: `healthchecks/${Date.now().toString(36)}-probe.pdf`,
    contentType: 'application/pdf',
  });
  log.log(`Bucket state: ${bucketState}`);
  log.log(`Signed upload host: ${upload.url.split('?')[0].replace(/\/[^/]+$/, '/…')}`);
  log.log('Object storage is usable.');
}

void main().catch((error: unknown) => {
  new Logger('storage-check').error(
    'Storage check failed',
    error instanceof Error ? error.stack : String(error),
  );
  process.exitCode = 1;
});
