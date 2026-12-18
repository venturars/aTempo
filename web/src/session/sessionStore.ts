import { create } from "zustand";
import { useAdminStore } from "../admin/adminStore";
import { SessionCoordinationError } from "../auth/sessionCookieLock";
import type { TextKey } from "../lang/messages";
import { storageKeys } from "../storageKeys";
import {
  discardCheckInsForOtherStudent,
  keepCheckInForLogin,
} from "../student/checkIn/pendingCheckIn";
import { normalizeEmail } from "../student/studentExample";
import {
  EmailVerificationPendingError,
  logoutWebSession,
  readWebSession,
  WebSessionRenewalError,
  type WebProfile,
  type WebSession
} from '../auth/webSession'

const themeKey = storageKeys.theme;
const legacySessionKey = storageKeys.session;

try {
  localStorage.removeItem(legacySessionKey);
} catch {
  // La sesión actual se restaura con la cookie aunque el almacén local no esté disponible.
}

export type ThemeName = "atempo-oscuro" | "atempo-claro";

type RequiredVerification = {
  reason: "invalidated" | "restored" | "identity-mismatch" | "email-unverified";
  failed: boolean;
};

type SessionState = {
  email: string | null
  profile: WebProfile | null
  demoStudent: boolean
  studentName: string | null
  sessionVersion: number
  isReady: boolean
  needsVerification: boolean
  requiredVerification: RequiredVerification | null
  checkInUnavailable: boolean
  isLoggingOut: boolean
  logoutError: TextKey | ''
  setSession: (session: WebSession) => void
  clearSession: () => void
  endStudentSession: () => Promise<boolean>
}

export function readTheme(): ThemeName {
  try {
    if (localStorage.getItem(themeKey) === "atempo-claro")
      return "atempo-claro";
  } catch {
    // Si no se puede leer la preferencia, se usa el tema por defecto.
  }
  return "atempo-oscuro";
}

export function applyTheme(theme: ThemeName): void {
  document.documentElement.setAttribute("data-theme", theme);
  localStorage.setItem(themeKey, theme);
}

export function toggleTheme(): void {
  applyTheme(readTheme() === "atempo-claro" ? "atempo-oscuro" : "atempo-claro");
}

export const useSessionStore = create<SessionState>((set, get) => ({
  email: null,
  profile: null,
  demoStudent: false,
  studentName: null,
  sessionVersion: 0,
  isReady: false,
  needsVerification: false,
  requiredVerification: null,
  checkInUnavailable: false,
  isLoggingOut: false,
  logoutError: '',
  setSession: (session) => {
    const { email, profile } = session
    resetAccountState()
    const normalizedEmail = normalizeEmail(email)
    discardCheckInsForOtherStudent(profile === 'student' ? normalizedEmail : null)
    set((state) => ({
      email: normalizedEmail,
      profile,
      demoStudent: isDemoStudentSession(session),
      studentName: profile === 'student' ? nameOfPerson(session.person) : null,
      sessionVersion: state.sessionVersion + 1,
      isReady: true,
      needsVerification: false,
      requiredVerification: null,
      checkInUnavailable: false,
      isLoggingOut: false,
      logoutError: "",
    }));
  },
  clearSession: () => {
    resetAccountState();
    set((state) => ({
      email: null,
      profile: null,
      demoStudent: false,
      studentName: null,
      sessionVersion: state.sessionVersion + 1,
      isReady: true,
      needsVerification: false,
      requiredVerification: null,
      checkInUnavailable: false,
      isLoggingOut: false,
      logoutError: "",
    }));
  },
  endStudentSession: async () => {
    if (get().isLoggingOut) return false;
    const { sessionVersion } = get();
    set({ isLoggingOut: true, logoutError: "" });
    try {
      await logoutWebSession(() => {
        if (get().sessionVersion !== sessionVersion) return;
        keepCheckInForLogin();
        get().clearSession();
      });
      if (get().isLoggingOut) {
        set({ isLoggingOut: false });
        await rehydrateWebSession();
        return get().profile === null;
      }
      return true;
    } catch {
      // Conserva la sesión visible si el router no confirma que borró la cookie.
      if (get().isLoggingOut) {
        const logoutError =
          get().sessionVersion === sessionVersion
            ? "account.errors.logoutFailed"
            : "";
        set({ isLoggingOut: false, logoutError });
        if (get().needsVerification) void rehydrateWebSession();
      }
      return false;
    }
  },
}));

type SessionVerification = "current" | "changed" | "error" | "stale";
type SessionReadOptions = { checkIn?: boolean; refresh?: boolean };
type SessionVerificationRequest = {
  sessionVersion: number;
  controller: AbortController;
  historyOnly: boolean;
};
let pendingVerification: {
  request: SessionVerificationRequest;
  result: Promise<SessionVerification>;
} | null = null;

function resetAccountState(): void {
  pendingVerification?.request.controller.abort();
  pendingVerification = null;
  useAdminStore.getState().clear();
}

export function invalidateWebSession(options?: SessionReadOptions): void {
  const reason = useSessionStore.getState().requiredVerification?.reason;
  if (reason === "identity-mismatch") requireWebSessionVerification(reason);
  else requireWebSessionVerification("invalidated", options);
}

export function verifyMismatchedWebSession(): void {
  requireWebSessionVerification("identity-mismatch");
}

export function verifyRestoredWebSession(options: SessionReadOptions): void {
  const reason = useSessionStore.getState().requiredVerification?.reason;
  if (reason === undefined) {
    requireWebSessionVerification("restored", options);
  } else {
    void rehydrateWebSession(
      reason === "identity-mismatch" ? undefined : options,
    );
  }
}

function requireWebSessionVerification(
  reason: RequiredVerification["reason"],
  options?: SessionReadOptions,
): void {
  setRequiredWebSessionVerification({ reason, failed: false });
  void rehydrateWebSession(options);
}

function setRequiredWebSessionVerification(
  verification: RequiredVerification,
): void {
  resetAccountState();
  useSessionStore.setState((state) => ({
    sessionVersion: state.sessionVersion + 1,
    isReady: false,
    needsVerification: true,
    requiredVerification: verification,
    checkInUnavailable: false,
    logoutError: "",
  }));
}

export function rehydrateWebSession({
  historyOnly = false,
  ...options
}: SessionReadOptions & {
  historyOnly?: boolean;
} = {}): Promise<SessionVerification> {
  const {
    sessionVersion,
    isLoggingOut,
    requiredVerification,
    checkInUnavailable,
  } = useSessionStore.getState();
  if (isLoggingOut) return Promise.resolve("stale");
  if (pendingVerification?.request.sessionVersion === sessionVersion) {
    if (!historyOnly) pendingVerification.request.historyOnly = false;
    return pendingVerification.result;
  }
  if (requiredVerification?.failed) {
    useSessionStore.setState({
      requiredVerification: { ...requiredVerification, failed: false },
    });
  }
  if (checkInUnavailable)
    useSessionStore.setState({ isReady: false, checkInUnavailable: false });

  const request = {
    sessionVersion,
    controller: new AbortController(),
    historyOnly,
  };
  const result = verifyWebSession(request, options);
  pendingVerification = { request, result };
  void result.then(() => {
    if (pendingVerification?.result === result) pendingVerification = null;
  });
  return result;
}

async function verifyWebSession(
  request: SessionVerificationRequest,
  { checkIn = false, refresh = true }: SessionReadOptions,
): Promise<SessionVerification> {
  const { sessionVersion, controller } = request;
  const { signal } = controller;
  try {
    const session = await readWebSession({ signal, refresh, checkIn })
    const state = useSessionStore.getState()
    if (state.sessionVersion !== sessionVersion || state.isLoggingOut) return 'stale'
    const email = session === null ? null : normalizeEmail(session.email)
    if (
      state.email === email &&
      state.profile === (session?.profile ?? null) &&
      state.demoStudent === isDemoStudentSession(session)
    ) {
      if (state.requiredVerification?.reason === 'identity-mismatch') {
        useSessionStore.setState({
          requiredVerification: { reason: "identity-mismatch", failed: true },
        });
        return "error";
      }
      useSessionStore.setState({
        isReady: true,
        studentName:
          session?.profile === "student"
            ? (nameOfPerson(session.person) ?? state.studentName)
            : null,
        needsVerification: false,
        requiredVerification: null,
        checkInUnavailable: false,
      });
      return "current";
    }
    if (session === null) {
      if (checkIn || state.profile === 'student') keepCheckInForLogin()
      state.clearSession()
    } else state.setSession(session)
    return 'changed'
  } catch (error) {
    const state = useSessionStore.getState();
    if (
      signal.aborted ||
      state.sessionVersion !== sessionVersion ||
      state.isLoggingOut
    )
      return "stale";
    if (error instanceof EmailVerificationPendingError) {
      setRequiredWebSessionVerification({
        reason: "email-unverified",
        failed: true,
      });
    } else if (state.requiredVerification) {
      useSessionStore.setState({
        requiredVerification: { ...state.requiredVerification, failed: true },
      });
    } else if (checkIn) {
      useSessionStore.setState({ isReady: true, checkInUnavailable: true });
    } else if (
      state.profile === "admin" &&
      error instanceof WebSessionRenewalError
    ) {
      return "error";
    } else if (
      error instanceof SessionCoordinationError ||
      !request.historyOnly
    ) {
      setRequiredWebSessionVerification({ reason: "restored", failed: true });
    } else {
      useSessionStore.setState({ isReady: true });
    }
    return "error";
  }
}

function isDemoStudentSession(session: WebSession | null): boolean {
  return session?.profile === 'student' && session.person === null && session.demoStudent === true
}

function nameOfPerson(person: WebSession['person'] | undefined): string | null {
  if (!person || person.invitation_status !== 'active') return null
  const names = [person.first_name, person.last_name]
    .filter((name): name is string => typeof name === 'string')
    .map((name) => name.trim())
    .filter(Boolean)
  return names.length > 0 ? names.join(' ') : null
}
