import { useCallback, useEffect, useState } from 'react'
import {
  createRootRoute,
  Outlet,
  useNavigate,
  useRouter,
  useRouterState
} from '@tanstack/react-router'
import { useSignUpStore } from '../admin/signUpStore'
import { subscribeToWebSessionChanges, type WebSession } from '../auth/webSession'
import { useText } from '../lang/useText'
import { InvitationScreen } from '../login/InvitationScreen'
import {
  forgetInitialInvitationLink,
  readInitialInvitationLink,
  takeInvitationLink
} from '../login/invitationLink'
import { LoginScreen } from '../login/LoginScreen'
import { TeacherEntry } from '../login/TeacherEntry'
import {
  invalidateWebSession,
  rehydrateWebSession,
  useSessionStore,
  verifyRestoredWebSession,
} from "../session/sessionStore";
import {
  discardCheckInOutside,
  hasPendingCheckIn,
} from "../student/checkIn/pendingCheckIn";
import { recoverSubmittedReceipts } from "../student/checkIn/checkInApi";
import { useStudentAttendancesStore } from "../student/history/studentAttendancesStore";
import { Alert, Button, Spinner } from "atempo-ui";

export const Route = createRootRoute({
  component: RootLayout,
  notFoundComponent: LoginScreen,
});

function isCheckInPath(pathname: string): boolean {
  return pathname === "/student/check-in" || pathname === "/student/check-in/";
}

// Restaura la cookie antes de montar pantallas privadas y mantiene cada perfil en su área.
function RootLayout(): React.JSX.Element {
  const t = useText()
  const [invitation, setInvitation] = useState(readInitialInvitationLink)
  const isReady = useSessionStore((state) => state.isReady)
  const verificationFailed = useSessionStore((state) => state.requiredVerification?.failed)
  const profile = useSessionStore((state) => state.profile)
  const email = useSessionStore((state) => state.email)
  const sessionVersion = useSessionStore((state) => state.sessionVersion)
  const logoutError = useSessionStore((state) => state.logoutError)
  const emailUnverified = useSessionStore((state) => state.requiredVerification?.reason === "email-unverified")
  const pathname = useRouterState({
    select: (state) => state.location.pathname,
  });
  const hasPendingSignUp = useSignUpStore((state) => state.isOpen);
  const isRegistering =
    hasPendingSignUp &&
    (pathname === "/admin" || pathname.startsWith("/admin/"));
  const navigate = useNavigate();
  const router = useRouter();
  const restoreSession = useCallback((): void => {
    void rehydrateWebSession({
      checkIn: isCheckInPath(router.state.location.pathname),
    });
  }, [router]);

  useEffect(() => {
    const unsubscribe = subscribeToWebSessionChanges(() => {
      invalidateWebSession({
        checkIn: isCheckInPath(router.state.location.pathname),
        refresh: false,
      });
    });
    const unsubscribeHistory = router.history.subscribe(({ location }) => {
      discardCheckInOutside(location.pathname);
      const entryKey =
        location.pathname === "/student/registered"
          ? (location.state.__TSR_key ?? null)
          : null;
      useStudentAttendancesStore
        .getState()
        .trackLegacyConfirmationEntry(entryKey);
    });
    const revalidate = (): void => {
      const { profile, checkInUnavailable, requiredVerification } =
        useSessionStore.getState();
      if (
        document.visibilityState === "visible" &&
        (profile !== null ||
          checkInUnavailable ||
          requiredVerification !== null)
      ) {
        if (requiredVerification?.reason === "identity-mismatch")
          void rehydrateWebSession();
        else restoreSession();
      }
    };
    const onPageShow = (event: PageTransitionEvent): void => {
      if (event.persisted) {
        verifyRestoredWebSession({
          checkIn: isCheckInPath(router.state.location.pathname),
        });
      }
    };
    window.addEventListener("focus", revalidate);
    window.addEventListener("pageshow", onPageShow);
    document.addEventListener("visibilitychange", revalidate);
    restoreSession();
    return () => {
      unsubscribe();
      unsubscribeHistory();
      window.removeEventListener("focus", revalidate);
      window.removeEventListener("pageshow", onPageShow);
      document.removeEventListener("visibilitychange", revalidate);
    };
  }, [restoreSession, router]);

  useEffect(() => {
    forgetInitialInvitationLink()
    const openInvitation = (): void => {
      const link = takeInvitationLink()
      if (link === null) return
      router.history.replace(window.location.pathname + window.location.search)
      setInvitation(link)
    }
    openInvitation()
    window.addEventListener('hashchange', openInvitation)
    return () => window.removeEventListener('hashchange', openInvitation)
  }, [router])

  useEffect(() => {
    if (invitation !== null || !isReady || isRegistering || profile === null) return
    if (profile === 'admin' && (pathname === '/' || pathname.startsWith('/student/'))) {
      void navigate({ to: '/admin', replace: true })
    } else if (profile === 'student' && pathname.startsWith('/admin')) {
      void navigate({ to: '/student/dashboard', replace: true })
    } else if (profile === 'student' && pathname === '/' && !hasPendingCheckIn()) {
      void navigate({ to: '/student/dashboard', replace: true })
    } else if (profile === 'teacher' && pathname !== '/') {
      void navigate({ to: '/', replace: true })
    }
  }, [invitation, isReady, isRegistering, navigate, pathname, profile])

  useEffect(() => {
    if (isReady && profile === 'student' && email !== null && !hasPendingCheckIn() &&
      !isCheckInPath(pathname) && pathname !== '/student/scan' && pathname !== '/student/scan/') {
      void recoverSubmittedReceipts()
    }
  }, [email, isReady, pathname, profile, sessionVersion])

  function onInvitationAccepted(session: WebSession): void {
    useSessionStore.getState().setSession(session)
    setInvitation(null)
    const to = session.profile === 'student' ? '/student/dashboard' : '/'
    void navigate({ to, replace: true })
  }

  if (invitation !== null) {
    return (
      <InvitationScreen
        key={invitation.token ?? ''}
        token={invitation.token}
        onClose={() => {
          setInvitation(null)
          restoreSession()
        }}
        onAccepted={onInvitationAccepted}
      />
    )
  }

  // El formulario público conserva su intento mientras se verifica la cookie de otra pestaña.
  if (!isReady && !isRegistering) {
    if (verificationFailed) {
      return (
        <main className="flex min-h-screen flex-col items-center justify-center gap-4 px-4">
          <Alert
            as="p"
            variant="soft"
            tone="error"
            className="max-w-sm"
            role="alert"
          >
            {t(
              emailUnverified
                ? "app.verifyEmailPending"
                : "app.sessionRestoreFailed",
            )}
          </Alert>
          <Button
            tone="primary"
            type="button"
            onClick={() => {
              if (emailUnverified) {
                void useSessionStore.getState().endStudentSession();
              } else if (
                useSessionStore.getState().requiredVerification?.reason ===
                "identity-mismatch"
              ) {
                void rehydrateWebSession();
              } else restoreSession();
            }}
          >
            {t(
              emailUnverified
                ? "app.signInAfterVerification"
                : "app.retrySession",
            )}
          </Button>
          {logoutError ? (
            <Alert as="p" variant="soft" tone="error" role="alert">
              {t(logoutError)}
            </Alert>
          ) : null}
        </main>
      );
    }
    return (
      <main
        className="flex min-h-screen items-center justify-center"
        role="status"
      >
        <Spinner size="lg" label={t("app.checkingSession")} />
      </main>
    );
  }

  return profile === 'teacher' ? <TeacherEntry /> : <Outlet />
}
