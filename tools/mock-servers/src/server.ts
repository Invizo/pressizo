import { startMockServer } from "./app";

const port = Number(process.env.MOCK_PORT ?? 4010);

// MOCK_HOST lets two mock servers share port 4010 on different loopback addresses (the native CI lanes do this).
const mock = await startMockServer({ port, host: process.env.MOCK_HOST ?? "0.0.0.0" });
console.log(`mock-servers listening on ${mock.port}`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => void mock.close().then(() => process.exit(0)));
}
