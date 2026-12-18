import type { ApiPerson } from "../shared/apiPerson";
import { apiUrl } from "../shared/apiUrl";
import { withSessionCookieLock } from "./sessionCookieLock";

export type WebProfile = 'admin' | 'student' | 'teacher'

export type WebSession = {
  email: string
  profile: WebProfile
  person: ApiPerson | null
  demoStudent?: true
}

export const invalidLoginErrorCode = "WEB_LOGIN_INVALID_CREDENTIALS";
const registrationFields = ["email", "password"] as const;
type WebRegistrationField = (typeof registrationFields)[number];

export type WebRegistrationFailure =
  | {
      kind:
        | "existingAccount"
        | "weakPassword"
        | "unavailable"
        | "unresolved"
        | "rejected";
    }
  | { kind: "validation"; fields: WebRegistrationField[] };

type WebRegistrationResult =
  | { ok: true; revision: string; recoveryProof?: string }
  | { ok: false; error: WebRegistrationFailure };

const sessionChangeKey = "atempo-web-session-change";
const sessionLogoutLock = "atempo-web-session-logout";
const cookieRenewalKey = "atempo-web-cookie-renewal";
let lastSessionChange = "";
let lastCookieRenewal = "";
let sessionChannel: BroadcastChannel | null = null;
let pendingLogout: Promise<void> | null = null;

export function webSessionRevision(): string {
  return `${readStoredSessionRevision() ?? ""}/${lastSessionChange}`;
}

export function publishWebSessionChange(): string {
  const revision = crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
  lastSessionChange = revision;
  try {
    localStorage.setItem(sessionChangeKey, revision);
  } catch {
    // BroadcastChannel y la comprobación al volver a la pestaña siguen disponibles.
  }
  sessionChannel?.postMessage(revision);
  return webSessionRevision();
}

export function subscribeToWebSessionChanges(onChange: () => void): () => void {
  function notify(revision: unknown): void {
    if (typeof revision !== "string" || revision === lastSessionChange) return;
    lastSessionChange = revision;
    onChange();
  }

  const onStorage = (event: StorageEvent): void => {
    if (event.key === sessionChangeKey)
      notify(readStoredSessionRevision() ?? event.newValue);
  };
  let channel: BroadcastChannel | null = null;
  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(sessionChangeKey);
      channel.addEventListener("message", (event: MessageEvent<unknown>) =>
        notify(event.data),
      );
    } catch {
      // Algunos contextos restringidos solo pueden comprobar la sesión al reanudarse.
    }
  }
  sessionChannel = channel;
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
    channel?.close();
    if (sessionChannel === channel) sessionChannel = null;
  };
}

function readStoredSessionRevision(): string | null {
  try {
    return localStorage.getItem(sessionChangeKey);
  } catch {
    return null;
  }
}

function cookieRenewalRevision(): string {
  try {
    return localStorage.getItem(cookieRenewalKey) ?? lastCookieRenewal;
  } catch {
    return lastCookieRenewal;
  }
}

function jsonRequest(
  path: string,
  method: "POST" | "GET",
  body?: unknown,
  signal?: AbortSignal,
  headers?: Record<string, string>,
): Promise<Response> {
  return fetch(apiUrl(path), {
    method,
    credentials: 'include',
    cache: 'no-store',
    redirect: path.startsWith('/auth/invitations/') ? 'error' : 'follow',
    keepalive: false,
    signal,
    headers:
      body === undefined
        ? headers
        : { "Content-Type": "application/json", ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function consumeResponse(response: Response): Promise<void> {
  await response.arrayBuffer().catch(() => undefined);
}

async function refreshWebCookies(signal: AbortSignal): Promise<Response> {
  const response = await jsonRequest("/auth/refresh", "POST", {}, signal);
  if (response.ok) {
    lastCookieRenewal =
      crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`;
    try {
      localStorage.setItem(cookieRenewalKey, lastCookieRenewal);
    } catch {
      // La marca local sigue coordinando las solicitudes de esta pestaña.
    }
  }
  return response;
}

type AdminSessionRenewal = "renewed" | "rejected";
type AdminSessionRequest = {
  revision: string;
  cookieRevision: string;
  renewal?: Promise<AdminSessionRenewal>;
};
let adminSessionRequest: AdminSessionRequest | undefined;

export function beginAdminSessionRequest(): {
  isCurrent: () => boolean;
  renew: () => Promise<AdminSessionRenewal>;
} {
  const revision = webSessionRevision();
  const cookieRevision = cookieRenewalRevision();
  if (
    adminSessionRequest?.revision !== revision ||
    adminSessionRequest.cookieRevision !== cookieRevision
  ) {
    adminSessionRequest = { revision, cookieRevision };
  }
  // Las solicitudes que usaron la misma cookie comparten el resultado aunque su 401 llegue tarde.
  const request = adminSessionRequest;

  return {
    isCurrent: () =>
      pendingLogout === null && webSessionRevision() === revision,
    renew: () => {
      request.renewal ??= withSessionCookieLock(async (signal) => {
        await assertCanRefresh(revision);
        if (cookieRenewalRevision() !== cookieRevision) return "renewed";
        const renewed = await refreshWebCookies(signal);
        await consumeResponse(renewed);
        await assertCanRefresh(revision);
        if (renewed.status === 401) return "rejected";
        if (!renewed.ok) throw sessionCheckError();
        return "renewed";
      }).finally(() => {
        if (adminSessionRequest === request) adminSessionRequest = undefined;
      });
      return request.renewal;
    },
  };
}

export async function loginWebSession(
  email: string,
  password: string,
  onCookieChange: (revision: string) => void,
): Promise<WebSession | null> {
  await pendingLogout?.catch(() => undefined);
  let cookiesConfirmed = false;
  try {
    return await withSessionCookieLock(async (signal) => {
      const response = await jsonRequest(
        "/auth/login",
        "POST",
        { email: email.trim().toLowerCase(), password },
        signal,
      );
      if (!response.ok) {
        await consumeResponse(response);
        throw new Error(
          response.status === 401 ? invalidLoginErrorCode : "WEB_LOGIN_FAILED",
        );
      }
      cookiesConfirmed = true
      onCookieChange(publishWebSessionChange())
      const session = (await response.json()) as WebSession | null
      return isWebSession(session) ? session : null
    })
  } catch (error) {
    // Las cookies ya cambiaron aunque se pierda el cuerpo. El llamador comprueba la identidad vigente.
    if (cookiesConfirmed) return null;
    throw error;
  }
}

function readInvalidRegistrationFields(
  details: unknown,
): WebRegistrationField[] {
  if (!Array.isArray(details)) return [];
  return registrationFields.filter((field) =>
    details.some(
      (detail: unknown) =>
        typeof detail === "object" &&
        detail !== null &&
        "field" in detail &&
        detail.field === field,
    ),
  );
}

async function readRegistrationFailure(
  response: Response,
): Promise<WebRegistrationFailure> {
  const { status } = response;
  if (status === 503) {
    const body = (await response.json().catch(() => null)) as {
      code?: unknown;
    } | null;
    return {
      kind:
        body?.code === "SIGNUP_RETRY_UNRESOLVED" ? "unresolved" : "unavailable",
    };
  }
  if (status !== 400 && status !== 409) {
    await response.body?.cancel().catch(() => undefined);
    return {
      kind:
        status === 408 || status === 429 || status >= 500
          ? "unavailable"
          : "rejected",
    };
  }

  const bodyText = await response.text();
  let body: { code?: unknown; details?: unknown } | null;
  try {
    body = JSON.parse(bodyText);
  } catch {
    return { kind: "rejected" };
  }
  if (status === 409)
    return {
      kind: body?.code === "USER_EXISTS" ? "existingAccount" : "rejected",
    };

  switch (body?.code) {
    case "SIGNUP_WEAK_PASSWORD":
      return { kind: "weakPassword" };
    case "VALIDATION_FAILED":
      return {
        kind: "validation",
        fields: readInvalidRegistrationFields(body.details),
      };
    case "VALIDATION":
      return { kind: "validation", fields: [] };
    default:
      return { kind: "rejected" };
  }
}

// Crear cuenta: Auth0 crea el acceso y el router deja la sesión web abierta, como en el login.
export async function registerWebSession(
  email: string,
  password: string,
  idempotencyKey: string,
  expectedRevision: string
): Promise<WebRegistrationResult> {
  await pendingLogout?.catch(() => undefined);
  try {
    return await withSessionCookieLock<WebRegistrationResult>(async (signal) => {
      await assertCanRefresh(expectedRevision)
      const capabilities = await jsonRequest('/auth/signup-capabilities', 'GET', undefined, signal)
      const support = (await capabilities.json().catch(() => null)) as { recoveryProof?: unknown } | null
      if (!capabilities.ok || support?.recoveryProof !== true) {
        return { ok: false, error: { kind: 'unavailable' } }
      }
      await assertCanRefresh(expectedRevision)
      const response = await jsonRequest(
        '/auth/register',
        'POST',
        { email: email.trim().toLowerCase(), password },
        signal,
        { 'Idempotency-Key': idempotencyKey }
      )
      if (!response.ok) return { ok: false, error: await readRegistrationFailure(response) }
      const stale = webSessionRevision() !== expectedRevision || pendingLogout !== null
      const revision = publishWebSessionChange()
      const recoveryProof = response.headers.get('X-Signup-Recovery-Proof')
      await response.body?.cancel().catch(() => undefined)
      if (stale || !recoveryProof) return { ok: false, error: { kind: 'unavailable' } }
      return { ok: true, revision, recoveryProof }
    })
  } catch {
    return { ok: false, error: { kind: "unavailable" } };
  }
}

export async function recoverSignupSession(
  email: string,
  password: string,
  expectedRevision: string,
  key: string,
  proof?: string
): Promise<WebRegistrationResult> {
  await pendingLogout?.catch(() => undefined);
  try {
    return await withSessionCookieLock<WebRegistrationResult>(async (signal) => {
      await assertCanRefresh(expectedRevision)
      const response = await jsonRequest('/auth/signup-recovery', 'POST', { email, password }, signal, {
        'Idempotency-Key': key,
        ...(proof ? { 'X-Signup-Recovery-Proof': proof } : {})
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { code?: unknown } | null
        if (response.status === 409 && body?.code === 'SIGNUP_ALREADY_LINKED')
          return { ok: false, error: { kind: 'existingAccount' } }
        return { ok: false, error: { kind: 'unavailable' } }
      }
      const stale = webSessionRevision() !== expectedRevision || pendingLogout !== null
      const revision = publishWebSessionChange()
      await response.body?.cancel().catch(() => undefined)
      if (stale) return { ok: false, error: { kind: 'unavailable' } }
      return { ok: true, revision }
    })
  } catch {
    return { ok: false, error: { kind: "unavailable" } };
  }
}

function isPerson(value: unknown): value is ApiPerson {
  if (value === null || typeof value !== 'object') return false
  const person = value as Record<string, unknown>
  return (
    typeof person.id === 'string' &&
    typeof person.organization_id === 'string' &&
    typeof person.first_name === 'string' &&
    typeof person.last_name === 'string' &&
    typeof person.identification_document === 'string' &&
    typeof person.email === 'string' &&
    (person.birth_date === null || typeof person.birth_date === 'string') &&
    (person.phone === null || typeof person.phone === 'string') &&
    Array.isArray(person.roles) &&
    person.roles.every(
      (role: unknown) => role === 'organization_admin' || role === 'teacher' || role === 'student'
    ) &&
    (person.invitation_status === 'pending' || person.invitation_status === 'active')
  )
}

function hasEmail(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0
}

function isWebSession(value: unknown): value is WebSession {
  if (value === null || typeof value !== 'object') return false
  const session = value as Record<string, unknown>
  return (
    hasEmail(session.email) &&
    (session.profile === 'admin' ||
      session.profile === 'student' ||
      session.profile === 'teacher') &&
    (session.person === null || isPerson(session.person)) &&
    (session.demoStudent === undefined || session.demoStudent === true)
  )
}

type InvitationCredentials = { email: string; password: string }

export class WebInvitationError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

export async function registerInvitedWebAccount(credentials: InvitationCredentials): Promise<void> {
  const response = await jsonRequest('/auth/invitations/register', 'POST', {
    ...credentials,
    email: credentials.email.trim().toLowerCase()
  })
  if (response.status === 409) throw new WebInvitationError('INVITATION_ACCOUNT_EXISTS')
  if (response.status === 400) throw new WebInvitationError('INVITATION_SIGNUP_INVALID')
  if (!response.ok) throw new WebInvitationError('INVITATION_UNAVAILABLE')
}

export async function acceptWebInvitation(
  token: string,
  confirmedEmail: string,
  credentials: InvitationCredentials | undefined,
  onCookieChange: () => void,
  isInvitationCurrent: () => boolean
): Promise<WebSession> {
  await pendingLogout?.catch(() => undefined)
  return withSessionCookieLock(async (signal) => {
    if (!isInvitationCurrent()) throw sessionCheckError()
    const expectedEmail = confirmedEmail.trim().toLowerCase()
    let redeem: Response
    if (credentials !== undefined) {
      redeem = await jsonRequest(
        '/auth/invitations/login',
        'POST',
        { ...credentials, email: credentials.email.trim().toLowerCase(), token },
        signal
      )
      if (redeem.status === 401) throw new WebInvitationError('INVALID_CREDENTIALS')
    } else {
      if (!isInvitationCurrent()) throw sessionCheckError()
      const identity = await jsonRequest('/auth/invitations/identity', 'GET', undefined, signal)
      if (!identity.ok) await throwInvitationResponseError(identity)
      const { email } = (await identity.json()) as { email?: unknown }
      if (email !== expectedEmail) throw new WebInvitationError('WEB_SESSION_CHANGED')
      if (!isInvitationCurrent()) throw sessionCheckError()
      redeem = await jsonRequest(
        '/auth/invitations/redeem',
        'POST',
        { token, expected_email: expectedEmail },
        signal
      )
    }
    if (!redeem.ok) await throwInvitationResponseError(redeem)

    // Las otras pestañas vuelven a verificar su sesión cuando se confirma el canje.
    const revision = publishWebSessionChange()
    if (credentials !== undefined) onCookieChange()
    const person = (await redeem.json()) as ApiPerson | null
    const response = await jsonRequest('/auth/me', 'GET', undefined, signal)
    if (!response.ok) throw sessionCheckError()
    const session = (await response.json()) as WebSession | null
    assertCurrentRevision(revision)
    if (
      !isWebSession(session) ||
      session.email !== expectedEmail ||
      (session.profile !== 'student' && session.profile !== 'teacher') ||
      person?.invitation_status !== 'active' ||
      session.person?.invitation_status !== 'active' ||
      session.person.id !== person.id ||
      session.person.organization_id !== person.organization_id ||
      !session.person.roles.includes(session.profile)
    ) {
      throw sessionCheckError()
    }
    return session
  })
}

async function throwInvitationResponseError(response: Response): Promise<never> {
  const code = await errorCode(response)
  throw new WebInvitationError(typeof code === 'string' ? code : 'INVITATION_UNAVAILABLE')
}

function sessionCheckError(): Error {
  return new Error("WEB_SESSION_CHECK_FAILED");
}

export class EmailVerificationPendingError extends Error {
  constructor() {
    super("EMAIL_VERIFICATION_PENDING");
  }
}

export class WebSessionRenewalError extends Error {
  constructor() {
    super("WEB_SESSION_RENEWAL_FAILED");
  }
}

async function errorCode(response: Response): Promise<unknown> {
  const error = (await response.json().catch(() => null)) as {
    code?: unknown
  } | null
  return error?.code
}

async function requestSession(
  checkIn: boolean,
  signal?: AbortSignal,
): Promise<Response> {
  if (checkIn) {
    const session = await jsonRequest(
      "/auth/check-in-session",
      "POST",
      undefined,
      signal,
    );
    if (session.status !== 403) return session;
    if ((await errorCode(session)) !== "CHECK_IN_STUDENT_REQUIRED")
      throw sessionCheckError();
  }
  return jsonRequest("/auth/me", "GET", undefined, signal);
}

async function allowsSessionRefresh(
  response: Response,
  checkIn: boolean,
): Promise<boolean> {
  const code = await errorCode(response);
  if (code === "WEB_PROFILE_UNAVAILABLE") return false;
  if (checkIn && code !== "INVALID_TOKEN" && code !== "INVALID_CREDENTIALS") {
    throw sessionCheckError();
  }
  // El acceso de un registro en curso puede ser válido antes de que exista el perfil.
  return code !== "INVALID_CREDENTIALS";
}

function refreshSessionIfNeeded(
  checkIn: boolean,
  revision: string,
  signal?: AbortSignal,
): Promise<Response | "refreshed" | null> {
  let renewalStarted = false;
  return withSessionCookieLock(async (operationSignal) => {
    const readSignal = signal
      ? AbortSignal.any([signal, operationSignal])
      : operationSignal;
    assertCurrentRevision(revision);
    const current = await requestSession(checkIn, readSignal);
    if (current.status !== 401) return current;
    if (!(await allowsSessionRefresh(current, checkIn)) || readSignal.aborted)
      return null;

    // Un POST ya enviado puede cambiar la cookie aunque su lectura original quede obsoleta.
    await assertCanRefresh(revision);
    readSignal.throwIfAborted();
    renewalStarted = true;
    const renewed = await refreshWebCookies(operationSignal);
    if (checkIn && renewed.status === 401) {
      const code = await errorCode(renewed);
      // El router borra las cookies si falla la renovación o si el acceso renovado no vale.
      if (
        code === "INVALID_REFRESH_TOKEN" ||
        code === "INVALID_CREDENTIALS" ||
        code === "INVALID_TOKEN"
      ) {
        return null;
      }
      throw sessionCheckError();
    }
    await consumeResponse(renewed);
    if (renewed.status === 401) return null;
    if (!renewed.ok) throw sessionCheckError();
    return "refreshed";
  }, signal).catch((error: unknown) => {
    if (renewalStarted) throw new WebSessionRenewalError();
    throw error;
  });
}

export async function readWebSession({
  signal,
  refresh = true,
  checkIn = false,
}: {
  signal?: AbortSignal;
  refresh?: boolean;
  checkIn?: boolean;
} = {}): Promise<WebSession | null> {
  const revision = webSessionRevision();
  let response: Response | null = await requestSession(checkIn, signal);
  if (refresh && !signal?.aborted && response.status === 401) {
    try {
      assertCurrentRevision(revision);
      if (!(await allowsSessionRefresh(response, checkIn))) return null;
      const current = await refreshSessionIfNeeded(checkIn, revision, signal);
      if (signal?.aborted) return null;
      response =
        current === "refreshed"
          ? await requestSession(checkIn, signal)
          : current;
    } catch (error) {
      if (signal?.aborted) return null;
      throw error;
    }
  }
  if (signal?.aborted) return null;
  assertCurrentRevision(revision);
  if (response === null) return null;
  if (response.status === 401) {
    if (checkIn) await allowsSessionRefresh(response, true);
    return null;
  }
  if (!response.ok) throw sessionCheckError()
  const session: unknown = await response.json()
  assertCurrentRevision(revision)
  if (
    session !== null &&
    typeof session === 'object' &&
    'email' in session &&
    hasEmail(session.email) &&
    'person' in session &&
    session.person === null &&
    !('profile' in session)
  )
    throw new EmailVerificationPendingError()
  if (!isWebSession(session)) throw sessionCheckError()
  return session
}

function assertCurrentRevision(revision: string): void {
  if (webSessionRevision() !== revision) throw sessionCheckError();
}

async function assertCanRefresh(revision: string): Promise<void> {
  const status = await navigator.locks?.query();
  const remoteLogout = [
    ...(status?.held ?? []),
    ...(status?.pending ?? []),
  ].some((lock) => lock.name === sessionLogoutLock);
  assertCurrentRevision(revision);
  if (pendingLogout !== null || remoteLogout) throw sessionCheckError();
}

export function logoutWebSession(onLogout: () => void): Promise<void> {
  if (pendingLogout !== null) return pendingLogout;
  const revision = webSessionRevision();
  const logout = (): Promise<void> =>
    withSessionCookieLock(async (signal) => {
      assertCurrentRevision(revision);
      const response = await jsonRequest("/auth/logout", "POST", {}, signal);
      // Las cabeceras confirman el borrado de las cookies.
      if (response.ok) {
        onLogout();
        publishWebSessionChange();
      }
      await response.body?.cancel().catch(() => undefined);
      if (!response.ok) throw new Error("WEB_LOGOUT_FAILED");
    });
  // El cierre anuncia su espera a las renovaciones en cola sin interrumpir la que escribe.
  const result = navigator.locks
    ? navigator.locks.request<void>(sessionLogoutLock, logout)
    : logout();
  const finalized = result.finally(() => {
    pendingLogout = null;
  });
  pendingLogout = finalized;
  return finalized;
}
