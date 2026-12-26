import { isIP, isIPv6 } from "node:net";

/** Counting in memory, so that refusing a request costs no write. Every size here is fixed: a flood cannot fill it. */

type Window = { start: number; hits: number };

/** Hits for each name within a window that starts with the first one, or with the clock when `aligned`. */
export class WindowCounter {
  private readonly windows = new Map<string, Window>();

  constructor(
    private readonly windowMs: number,
    private readonly maxNames: number,
    private readonly aligned = false,
  ) {}

  get size(): number {
    return this.windows.size;
  }

  private present(name: string, now: number): Window | null {
    const found = this.windows.get(name);
    return found && now - found.start < this.windowMs ? found : null;
  }

  hits(name: string, now: number): number {
    return this.present(name, now)?.hits ?? 0;
  }

  /** Counts one and says how many that makes. The name that came longest ago is forgotten when there are too many. */
  add(name: string, now: number): number {
    const found = this.present(name, now);
    if (found) return ++found.hits;
    this.windows.delete(name);
    if (this.windows.size >= this.maxNames) this.windows.delete(this.windows.keys().next().value!);
    this.windows.set(name, {
      start: this.aligned ? Math.floor(now / this.windowMs) * this.windowMs : now,
      hits: 1,
    });
    return 1;
  }

  /** Seconds until the window of this name is over, at least one. */
  secondsLeft(name: string, now: number): number {
    const found = this.present(name, now);
    return found ? Math.max(1, Math.ceil((found.start + this.windowMs - now) / 1000)) : 1;
  }
}

/** A fixed amount that requests share. Whoever finds too little left is refused at once: waiting is what fills memory. */
export class Budget {
  private used = 0;
  private readonly each = new Map<string, number>();

  constructor(
    private readonly max: number,
    private readonly maxEach = max,
  ) {}

  get inUse(): number {
    return this.used;
  }

  /** The function that gives it back, or null. Calling it twice gives back once. */
  take(amount = 1, name: string | null = null): (() => void) | null {
    const own = name === null ? 0 : (this.each.get(name) ?? 0);
    if (this.used + amount > this.max || (name !== null && own + amount > this.maxEach)) return null;
    this.used += amount;
    if (name !== null) this.each.set(name, own + amount);
    let held = true;
    return () => {
      if (!held) return;
      held = false;
      this.used -= amount;
      if (name === null) return;
      const left = (this.each.get(name) ?? 0) - amount;
      if (left > 0) this.each.set(name, left);
      else this.each.delete(name);
    };
  }
}

/**
 * What one visitor is counted by. A home or a server gets a whole /64 of IPv6, so counting single addresses would give
 * it billions of fresh starts.
 */
export function networkOf(address: string): string {
  const plain = address.replace(/%.*$/, "");
  if (!isIP(plain) || !isIPv6(plain)) return plain;
  const [head = "", tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split("::");
  const left = head.split(":").filter(Boolean);
  const right = (tail ?? "").split(":").filter(Boolean);
  const all = [...left, ...Array<string>(8 - left.length - right.length).fill("0"), ...right];
  if (all.slice(0, 5).every((g) => g === "0") && all[5] === "ffff") {
    const [high, low] = [parseInt(all[6]!, 16), parseInt(all[7]!, 16)];
    return [high >> 8, high & 255, low >> 8, low & 255].join(".");
  }
  return `${all.slice(0, 4).join(":")}::/64`;
}
