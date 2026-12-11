import { Injectable, Logger } from '@nestjs/common';

import { ConfigService } from '../config/config.service';

import { LocalStorageDriver } from './local-storage.driver';
import type {
  BucketEnsureResult,
  CreateSignedDownloadInput,
  CreateSignedUploadInput,
  SignedDownload,
  SignedUpload,
  StoredObjectInfo,
  StorageDriver,
} from './storage.driver';
import { SupabaseStorageDriver } from './supabase-storage.driver';

// The one seam business code sees: ask for a signed upload or download, get a
// URL. The driver is chosen once at construction from config, so switching
// from the dev disk driver to Supabase Storage is an environment change, not a
// code change.
@Injectable()
export class StorageService {
  private readonly logger = new Logger(StorageService.name);
  private readonly driver: StorageDriver;
  private readonly driverName: 'local' | 'supabase';
  private readonly config: ConfigService;

  constructor(config: ConfigService) {
    this.config = config;
    this.driverName = config.get('STORAGE_DRIVER');
    this.driver =
      this.driverName === 'supabase'
        ? new SupabaseStorageDriver(config)
        : new LocalStorageDriver(config);
  }

  get activeDriver(): 'local' | 'supabase' {
    return this.driverName;
  }

  // Called once at bootstrap. Never throws: a storage fault must not stop the
  // API from serving screens, but it must be loud in the logs with the cause.
  async ensureBucketReady(): Promise<BucketEnsureResult | 'unavailable'> {
    if (this.driverName !== 'supabase') return 'skipped';
    const bucket = this.config.get('SUPABASE_STORAGE_BUCKET');
    try {
      const result = await this.driver.ensureBucket();
      this.logger.log(
        result === 'created'
          ? `Object storage bucket "${bucket}" was missing and has been created (private)`
          : `Object storage bucket "${bucket}" is ready`,
      );
      return result;
    } catch (error) {
      this.logger.error(
        `Object storage is NOT ready: ${
          error instanceof Error ? error.message : String(error)
        }. File uploads will fail until this is fixed.`,
      );
      return 'unavailable';
    }
  }

  createSignedUpload(input: CreateSignedUploadInput): Promise<SignedUpload> {
    return this.driver.createSignedUpload(input);
  }

  createSignedDownload(input: CreateSignedDownloadInput): Promise<SignedDownload> {
    return this.driver.createSignedDownload(input);
  }

  statObject(storageKey: string): Promise<StoredObjectInfo | null> {
    return this.driver.statObject(storageKey);
  }

  deleteObject(storageKey: string): Promise<void> {
    return this.driver.deleteObject(storageKey);
  }
}
