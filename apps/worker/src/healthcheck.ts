import { isAlive } from "./heartbeat";

process.exit(isAlive() ? 0 : 1);
