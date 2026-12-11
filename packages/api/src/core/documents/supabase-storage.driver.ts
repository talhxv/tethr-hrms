import { Logger } from '@nestjs/common';

import { ValidationFailedError } from '../../common/errors';
import type { ConfigService } from '../config/config.service';

import type {
  BucketEnsureResult,
  CreateSignedDownloadInput,
  CreateSignedUploadInput,
  SignedDownload,
  SignedUpload,
  StoredObjectInfo,
  StorageDriver,
} from './storage.driver';

type SupabaseSignResponse = {
  readonly url?: string;
  readonly signedURL?: string;
};

// Signing and stat calls hit Supabase over the network; a stalled connection
// must reject instead of holding a request open forever.
const STORAGE_REQUEST_TIMEOUT_MS = 10_000;

// Turns an HTTP status into a reason an operator can act on. The bucket and key
// are server-side facts, so naming them is safe and turns "it just failed" into
// "provision the bucket" or "rotate the key".
const reasonFor = (status: number): string => {
  if (status === 401 || status === 403) return 'the storage key was rejected';
  if (status === 404) return 'the bucket was not found';
  if (status === 400) return 'the storage request was rejected';
  if (status >= 500) return 'storage is unavailable';
  return `storage returned ${status}`;
};

// Supabase Storage over its REST API — deliberately not the SDK: the shape we
// need is a few signed-URL and bucket endpoints, and keeping it as fetch keeps
// the API's dependency list untouched. Requires the service-role key (bypasses
// RLS by design; the bucket itself stays private — every read is a short-lived
// signed URL minted here, and the key never leaves the server).
export class SupabaseStorageDriver implements StorageDriver {
  private readonly logger = new Logger(SupabaseStorageDriver.name);

  constructor(private readonly config: ConfigService) {}

  async createSignedUpload(input: CreateSignedUploadInput): Promise<SignedUpload> {
    const body = await this.post(
      `/object/upload/sign/${this.bucketPath(input.storageKey)}`,
      {},
      'create an upload link',
    );
    const url = this.absolute(body.url);
    return {
      storageKey: input.storageKey,
      url,
      method: 'PUT',
      headers: [{ name: 'Content-Type', value: input.contentType }],
      expiresAt: new Date(Date.now() + this.ttlSeconds() * 1000),
    };
  }

  async createSignedDownload(input: CreateSignedDownloadInput): Promise<SignedDownload> {
    const body = await this.post(
      `/object/sign/${this.bucketPath(input.storageKey)}`,
      { expiresIn: this.ttlSeconds() },
      'create a download link',
    );
    return {
      storageKey: input.storageKey,
      url: this.absolute(body.signedURL ?? body.url),
      expiresAt: new Date(Date.now() + this.ttlSeconds() * 1000),
    };
  }

  // Object metadata (`size`) for verification; a missing object is null rather
  // than an error — Supabase answers 400/404 depending on the endpoint version.
  async statObject(storageKey: string): Promise<StoredObjectInfo | null> {
    const serviceKey = this.serviceKey();
    const response = await fetch(`${this.baseUrl()}/object/info/${this.bucketPath(storageKey)}`, {
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
      signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
    });
    if (response.status === 404 || response.status === 400) {
      return null;
    }
    if (!response.ok) {
      throw new ValidationFailedError(
        `Object storage could not stat the object (${reasonFor(response.status)})`,
        { status: response.status },
      );
    }
    const body = (await response.json()) as { size?: number; metadata?: { size?: number } };
    const size = body.size ?? body.metadata?.size;
    return typeof size === 'number' ? { sizeBytes: size } : null;
  }

  // A missing object answers 400/404 depending on the endpoint version; both
  // mean there is nothing left to delete.
  async deleteObject(storageKey: string): Promise<void> {
    const serviceKey = this.serviceKey();
    const response = await fetch(`${this.baseUrl()}/object/${this.bucketPath(storageKey)}`, {
      method: 'DELETE',
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
      signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
    });
    if (response.ok || response.status === 404 || response.status === 400) return;
    const detail = await response.text().catch(() => '');
    this.logger.error(
      `Could not delete storage object (${response.status}): ${detail.slice(0, 500)}`,
    );
    throw new ValidationFailedError(
      `Object storage could not delete the object (${reasonFor(response.status)})`,
      { status: response.status },
    );
  }

  // Idempotent bucket provisioning. Runs once at startup (see StorageService);
  // a bucket that already exists is left untouched, so this is safe on every
  // deploy. Creating is opt-out so a fresh environment can never ship with a
  // broken file upload.
  async ensureBucket(): Promise<BucketEnsureResult> {
    const bucket = this.bucket();
    if (await this.bucketExists(bucket)) return 'exists';
    if (!this.config.get('STORAGE_AUTO_CREATE_BUCKET')) {
      throw new ValidationFailedError(
        `Object storage bucket "${bucket}" does not exist and STORAGE_AUTO_CREATE_BUCKET is off`,
      );
    }
    const response = await fetch(`${this.baseUrl()}/bucket`, {
      method: 'POST',
      headers: {
        apikey: this.serviceKey(),
        authorization: `Bearer ${this.serviceKey()}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({ id: bucket, name: bucket, public: false }),
      signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
    });
    if (response.ok) {
      this.logger.log(`Created private object storage bucket "${bucket}"`);
      return 'created';
    }
    const detail = await response.text().catch(() => '');
    // A concurrent deploy may have created it first; that is success, not a
    // failure worth blocking on.
    if (response.status === 400 && /already exists|duplicate/i.test(detail)) return 'exists';
    this.logger.error(
      `Could not create storage bucket "${bucket}" (${response.status}): ${detail.slice(0, 500)}`,
    );
    throw new ValidationFailedError(
      `Object storage could not create the bucket "${bucket}" (${reasonFor(response.status)})`,
      { status: response.status, detail: detail.slice(0, 500) },
    );
  }

  private async bucketExists(bucket: string): Promise<boolean> {
    const serviceKey = this.serviceKey();
    const response = await fetch(`${this.baseUrl()}/bucket/${encodeURIComponent(bucket)}`, {
      headers: { apikey: serviceKey, authorization: `Bearer ${serviceKey}` },
      signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
    });
    if (response.ok) return true;
    // Supabase answers 400/404 "Bucket not found" depending on its version.
    if (response.status === 404 || response.status === 400) return false;
    const detail = await response.text().catch(() => '');
    this.logger.error(
      `Could not check storage bucket "${bucket}" (${response.status}): ${detail.slice(0, 500)}`,
    );
    throw new ValidationFailedError(
      `Object storage could not reach the bucket "${bucket}" (${reasonFor(response.status)})`,
      { status: response.status, detail: detail.slice(0, 500) },
    );
  }

  private async post(
    path: string,
    payload: unknown,
    action: string,
  ): Promise<SupabaseSignResponse> {
    const serviceKey = this.serviceKey();
    const response = await fetch(`${this.baseUrl()}${path}`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        authorization: `Bearer ${serviceKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(STORAGE_REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      const detail = await response.text().catch(() => '');
      // The response body names the exact Supabase failure ("Bucket not found",
      // "Invalid JWT"); keep it in the API log and out of the public message.
      this.logger.error(
        `Storage request failed (${response.status}) ${path}: ${detail.slice(0, 500)}`,
      );
      throw new ValidationFailedError(
        `Object storage could not ${action} (${reasonFor(response.status)})`,
        { status: response.status, detail: detail.slice(0, 500) },
      );
    }
    return (await response.json()) as SupabaseSignResponse;
  }

  private baseUrl(): string {
    const url = this.config.get('SUPABASE_URL');
    if (!url) {
      throw new ValidationFailedError('SUPABASE_URL is not configured');
    }
    return `${url.replace(/\/+$/, '')}/storage/v1`;
  }

  private serviceKey(): string {
    const key = this.config.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!key) {
      throw new ValidationFailedError('SUPABASE_SERVICE_ROLE_KEY is not configured');
    }
    return key;
  }

  private bucket(): string {
    return this.config.get('SUPABASE_STORAGE_BUCKET');
  }

  private bucketPath(storageKey: string): string {
    const key = storageKey.split('/').filter(Boolean).map(encodeURIComponent).join('/');
    return `${this.bucket()}/${key}`;
  }

  // Supabase returns paths relative to /storage/v1; the browser needs absolute.
  private absolute(returned: string | undefined): string {
    if (!returned) {
      throw new ValidationFailedError('Object storage returned no signed URL');
    }
    if (returned.startsWith('http')) return returned;
    return `${this.baseUrl()}${returned.startsWith('/') ? '' : '/'}${returned}`;
  }

  private ttlSeconds(): number {
    return this.config.get('STORAGE_SIGNED_URL_TTL_SECONDS');
  }
}
