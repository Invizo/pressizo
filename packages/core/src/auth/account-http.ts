import { consume, LIMITS, limitOrResponse, rateLimitedResponse, type LimitRule } from "../rate-limit/limiter";
import { clock, type AuthDeps } from "./deps";
import {
  BAD_BODY,
  checkOrigin,
  clientIp,
  codeRequestResponse,
  failureResponse,
  jsonResponse,
  readJson,
  signedInResponse,
  str,
} from "./http";
import { resetPassword } from "./passwords";
import { confirmRegistration, register } from "./register";
import { requestCode, signInWithPassword } from "./signin";

/**
 * Handlers for signing in with a password, creating an account and choosing a new password. All of them are public:
 * same origin only, counted per network address, and none of their answers says whether an address has an account.
 */

type Visitor = { body: Record<string, unknown>; ip: string | null; userAgent: string | null };

async function visitor(deps: AuthDeps, request: Request, rule: LimitRule): Promise<Visitor | Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const ip = clientIp(request.headers, deps.trustProxy);
  const limited = await limitOrResponse(deps.db, rule, ip, clock(deps));
  if (limited) return limited;
  const body = await readJson(request);
  return body ? { body, ip, userAgent: request.headers.get("user-agent") } : jsonResponse(400, BAD_BODY);
}

export async function handlePasswordSignIn(deps: AuthDeps, request: Request): Promise<Response> {
  const from = await visitor(deps, request, LIMITS.passwordIp);
  if (from instanceof Response) return from;
  const { body, ip, userAgent } = from;
  const outcome = await signInWithPassword(deps, {
    email: str(body.email),
    password: str(body.password),
    ip,
    userAgent,
  });
  void outcome.settled;
  const { result } = outcome;
  return result.ok ? signedInResponse(deps, result.token) : failureResponse(result);
}

export async function handleRegister(deps: AuthDeps, request: Request): Promise<Response> {
  const from = await visitor(deps, request, LIMITS.registerIp);
  if (from instanceof Response) return from;
  const all = await consume(deps.db, LIMITS.registerAll, "all", clock(deps));
  if (!all.allowed) return rateLimitedResponse(all.retryAfterSeconds);
  const { body, ip } = from;
  const outcome = await register(deps, {
    name: str(body.name),
    email: str(body.email),
    password: str(body.password),
    ip,
  });
  void outcome.settled;
  return codeRequestResponse(outcome.result);
}

export async function handleConfirmRegistration(deps: AuthDeps, request: Request): Promise<Response> {
  const from = await visitor(deps, request, LIMITS.verifyCodeIp);
  if (from instanceof Response) return from;
  const { body, ip, userAgent } = from;
  const outcome = await confirmRegistration(deps, {
    email: str(body.email),
    password: str(body.password),
    code: str(body.code),
    ip,
    userAgent,
  });
  void outcome.settled;
  const { result } = outcome;
  if (!result.ok) return failureResponse(result);
  return result.state === "joined"
    ? signedInResponse(deps, result.token, { state: "joined" })
    : jsonResponse(200, { ok: true, state: "waiting" });
}

export async function handleRequestReset(deps: AuthDeps, request: Request): Promise<Response> {
  const forbidden = checkOrigin(deps, request);
  if (forbidden) return forbidden;
  const body = await readJson(request);
  if (!body) return jsonResponse(400, BAD_BODY);
  const outcome = await requestCode(deps, {
    email: str(body.email),
    ip: clientIp(request.headers, deps.trustProxy),
    purpose: "forget-password",
  });
  void outcome.settled;
  return codeRequestResponse(outcome.result);
}

export async function handleResetPassword(deps: AuthDeps, request: Request): Promise<Response> {
  const from = await visitor(deps, request, LIMITS.verifyCodeIp);
  if (from instanceof Response) return from;
  const { body, ip } = from;
  const outcome = await resetPassword(deps, {
    email: str(body.email),
    code: str(body.code),
    password: str(body.password),
    ip,
  });
  void outcome.settled;
  return outcome.result.ok ? jsonResponse(200, { ok: true }) : failureResponse(outcome.result);
}
