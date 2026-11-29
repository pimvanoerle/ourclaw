import { Storage } from "@google-cloud/storage";

/** Where attachment bytes live. A private GCS bucket in production, memory in tests. */
export interface BlobStore {
  put(key: string, data: Buffer, type: string): Promise<void>;
  get(key: string): Promise<Buffer | undefined>;
}

export class MemoryBlobs implements BlobStore {
  blobs = new Map<string, Buffer>();
  async put(key: string, data: Buffer) {
    this.blobs.set(key, data);
  }
  async get(key: string) {
    return this.blobs.get(key);
  }
}

export class GcsBlobs implements BlobStore {
  private bucket;
  constructor(projectId: string, bucketName: string) {
    this.bucket = new Storage({ projectId }).bucket(bucketName);
  }
  async put(key: string, data: Buffer, type: string) {
    await this.bucket.file(key).save(data, { contentType: type, resumable: false });
  }
  async get(key: string) {
    const file = this.bucket.file(key);
    const [exists] = await file.exists();
    if (!exists) return undefined;
    const [data] = await file.download();
    return data;
  }
}
