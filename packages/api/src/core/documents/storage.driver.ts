// Object storage is wrapped behind one interface, the way the queue is
// (architecture.md §4): business code asks for a signed transfer, it never
// knows whether the bytes land in Supabase Storage or on local disk. The
// production driver is Supabase; the local driver exists so development can
// exercise the real PUT/GET flow before a bucket is provisioned.

export type StorageAccessHeader = {
  readonly name: string;
  readonly value: string;
};

export type SignedUpload = {
  readonly storageKey: string;
  readonly url: string;
  readonly method: 'PUT';
  readonly headers: readonly StorageAccessHeader[];
  readonly expiresAt: Date;
};

export type SignedDownload = {
  readonly storageKey: string;
  readonly url: string;
  readonly expiresAt: Date;
};

export type CreateSignedUploadInput = {
  readonly storageKey: string;
  readonly contentType: string;
};

export type CreateSignedDownloadInput = {
  readonly storageKey: string;
  readonly contentType: string;
};

export type StoredObjectInfo = {
  readonly sizeBytes: number;
};

// What a startup readiness check found. 'skipped' is the local disk driver,
// which has no bucket to provision.
export type BucketEnsureResult = 'exists' | 'created' | 'skipped';

export type StorageDriver = {
  createSignedUpload(input: CreateSignedUploadInput): Promise<SignedUpload>;
  createSignedDownload(input: CreateSignedDownloadInput): Promise<SignedDownload>;
  // Existence/metadata check so callers can verify bytes really landed instead
  // of trusting a key a client handed them.
  statObject(storageKey: string): Promise<StoredObjectInfo | null>;
  // Removes the object; an object that is already gone is not an error.
  deleteObject(storageKey: string): Promise<void>;
  // Idempotent: prove the bucket exists, creating it when it is missing and the
  // environment allows it. A missing bucket is the one storage fault that used
  // to surface as an unhelpful "could not create an upload link" per request.
  ensureBucket(): Promise<BucketEnsureResult>;
};
