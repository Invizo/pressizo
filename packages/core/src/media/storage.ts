import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

export type StorageConfig = {
  endpoint: string;
  /** Address members' browsers and networks use for signed links. Defaults to `endpoint`. */
  publicEndpoint?: string | null;
  region: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  forcePathStyle: boolean;
};

export type SignOptions = {
  expiresInSeconds: number;
  /** Name the browser saves the file under. */
  fileName?: string;
  /** For tests: the time the signature is made at. */
  signingDate?: Date;
};

export type ObjectStore = {
  put(key: string, bytes: Buffer, contentType: string): Promise<void>;
  get(key: string, signal?: AbortSignal): Promise<Buffer>;
  remove(key: string): Promise<void>;
  signedUrl(key: string, options: SignOptions): Promise<string>;
};

export const MAX_LINK_SECONDS = 3600;

export const storageConfigFrom = (c: {
  S3_ENDPOINT: string;
  S3_PUBLIC_ENDPOINT?: string | null | undefined;
  S3_REGION: string;
  S3_BUCKET: string;
  S3_ACCESS_KEY_ID: string;
  S3_SECRET_ACCESS_KEY: string;
  S3_FORCE_PATH_STYLE: boolean;
}): StorageConfig => ({
  endpoint: c.S3_ENDPOINT,
  publicEndpoint: c.S3_PUBLIC_ENDPOINT ?? null,
  region: c.S3_REGION,
  bucket: c.S3_BUCKET,
  accessKeyId: c.S3_ACCESS_KEY_ID,
  secretAccessKey: c.S3_SECRET_ACCESS_KEY,
  forcePathStyle: c.S3_FORCE_PATH_STYLE,
});

export const s3Client = (cfg: StorageConfig, endpoint: string) =>
  new S3Client({
    endpoint,
    region: cfg.region,
    forcePathStyle: cfg.forcePathStyle,
    credentials: { accessKeyId: cfg.accessKeyId, secretAccessKey: cfg.secretAccessKey },
    // Newer SDK defaults add checksum headers some S3-compatible servers do not accept.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

/** S3 compatible storage. The bucket is created on first use when it does not exist. */
export function createStorage(cfg: StorageConfig): ObjectStore {
  const internal = s3Client(cfg, cfg.endpoint);
  const signer = s3Client(cfg, cfg.publicEndpoint ?? cfg.endpoint);
  let ready: Promise<void> | null = null;

  const ensureBucket = (): Promise<void> => {
    ready ??= (async () => {
      try {
        await internal.send(new HeadBucketCommand({ Bucket: cfg.bucket }));
      } catch {
        await internal.send(new CreateBucketCommand({ Bucket: cfg.bucket }));
      }
    })().catch((error) => {
      ready = null;
      throw error;
    });
    return ready;
  };

  return {
    async put(key, bytes, contentType) {
      await ensureBucket();
      await internal.send(
        new PutObjectCommand({ Bucket: cfg.bucket, Key: key, Body: bytes, ContentType: contentType }),
      );
    },
    async get(key, signal) {
      await ensureBucket();
      const out = await internal.send(
        new GetObjectCommand({ Bucket: cfg.bucket, Key: key }),
        signal ? { abortSignal: signal } : {},
      );
      return Buffer.from(await out.Body!.transformToByteArray());
    },
    async remove(key) {
      await ensureBucket();
      await internal.send(new DeleteObjectCommand({ Bucket: cfg.bucket, Key: key }));
    },
    async signedUrl(key, options) {
      if (options.expiresInSeconds > MAX_LINK_SECONDS) {
        throw new Error(`A signed link lasts at most ${MAX_LINK_SECONDS} seconds`);
      }
      const isSvg = key.endsWith(".svg");
      const name = options.fileName?.replace(/[^\w. -]/g, "_");
      const disposition = `${isSvg ? "attachment" : "inline"}${name ? `; filename="${name}"` : ""}`;
      return getSignedUrl(
        signer,
        new GetObjectCommand({
          Bucket: cfg.bucket,
          Key: key,
          ResponseContentDisposition: disposition,
          ...(isSvg ? { ResponseContentType: "image/svg+xml" } : {}),
        }),
        { expiresIn: options.expiresInSeconds, signingDate: options.signingDate },
      );
    },
  };
}
