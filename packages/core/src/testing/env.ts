/** Database for integration tests: the test stack sets DATABASE_URL; locally the compose Postgres is used. */
export function testDatabaseUrl(): string {
  return process.env.DATABASE_URL ?? "postgres://studio:studio@localhost:5432/studio";
}

/** Object storage for integration tests: the test stack sets S3_*; locally the compose RustFS is used. */
export function testStorageConfig(bucket?: string) {
  return {
    endpoint: process.env.S3_ENDPOINT ?? "http://localhost:9000",
    publicEndpoint: process.env.S3_PUBLIC_ENDPOINT ?? process.env.S3_ENDPOINT ?? "http://localhost:9000",
    region: process.env.S3_REGION ?? "us-east-1",
    bucket: bucket ?? process.env.S3_BUCKET ?? "studio-test",
    accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "studio-local",
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "studio-local-secret",
    forcePathStyle: true,
  };
}
