/**
 * AcceptInvitationPage — /invitations/:token
 *
 * 1. Fetches safe public invitation preview (org name, role, inviter, masked email, status).
 * 2. If invalid/expired/cancelled/accepted → shows status screen immediately.
 * 3. If not logged in → shows org-branded invite card with Create account / Sign in actions.
 * 4. If logged in & email unverified → prompts to verify email first (preserving invite token).
 * 5. If logged in & verified → accepts invitation and redirects straight to /org/:organizationId.
 * 6. On email mismatch → offers one-click "Sign out & switch account".
 */
import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Loader2, Mail, CheckCircle2, LogOut, AlertTriangle } from 'lucide-react';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { InlineAlert } from '../../components/ui/InlineAlert';
import { useAuth } from '../../features/auth/useAuth';
import { useLogoutMutation } from '../../features/auth/authApi';
import { authCleared } from '../../features/auth/authSlice';
import { orgContextCleared } from '../../features/org/orgSlice';
import {
  useAcceptInvitationMutation,
  useGetInvitationPreviewQuery,
} from '../../features/org/invitationApi';
import { baseApi } from '../../services/baseApi';
import { useAppDispatch } from '../../app/store';
import { getServerError } from '../../lib/authErrors';

type PageState = 'idle' | 'accepting' | 'success' | 'error';

export const AcceptInvitationPage: React.FC = () => {
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const dispatch = useAppDispatch();
  const { user, isAuthenticated, isInitialized } = useAuth();

  const [pageState, setPageState] = useState<PageState>('idle');
  const [errorMsg, setErrorMsg] = useState('');
  const [acceptedOrgId, setAcceptedOrgId] = useState<string | null>(null);
  const attemptedRef = useRef(false);

  const {
    data: previewData,
    isLoading: previewLoading,
    isError: previewError,
  } = useGetInvitationPreviewQuery(token!, { skip: !token });

  const [acceptInvitation] = useAcceptInvitationMutation();
  const [logout, { isLoading: loggingOut }] = useLogoutMutation();

  const preview = previewData?.invitation;
  const isPendingInvite = preview?.status === 'PENDING';

  useEffect(() => {
    if (!isInitialized || !token || !isAuthenticated) return;
    if (previewLoading) return;
    if (preview && preview.status !== 'PENDING') return;
    if (user && !user.emailVerified) return;
    if (attemptedRef.current) return;
    attemptedRef.current = true;

    const accept = async () => {
      setPageState('accepting');
      try {
        const res = await acceptInvitation(token).unwrap();
        setAcceptedOrgId(res.organizationId ?? null);
        setPageState('success');
        sessionStorage.removeItem('pendingInviteToken');
        dispatch(baseApi.util.invalidateTags(['Organization']));
        const dest = res.organizationId ? `/org/${res.organizationId}` : '/onboarding';
        setTimeout(() => navigate(dest, { replace: true }), 1400);
      } catch (err: unknown) {
        const serverErr = getServerError(err as Parameters<typeof getServerError>[0]);
        setErrorMsg(
          serverErr?.message ??
            'This invitation is invalid, expired, or has already been accepted.',
        );
        setPageState('error');
      }
    };

    void accept();
  }, [isInitialized, isAuthenticated, token, previewLoading, preview, user, acceptInvitation, dispatch, navigate]);

  const handleSwitchAccount = async () => {
    try {
      await logout().unwrap();
    } catch {
      // Best-effort — clear client state even if server errors
    } finally {
      dispatch(authCleared());
      dispatch(orgContextCleared());
      navigate(`/login?invite=${token}`, { replace: true });
    }
  };

  // ── Loading auth or preview ────────────────────────────────────────────────
  if (!isInitialized || previewLoading) {
    return (
      <AuthLayout showPanel={false}>
        <div className="flex items-center justify-center py-16">
          <Loader2 className="h-7 w-7 animate-spin text-[var(--muted)]" strokeWidth={1.5} />
        </div>
      </AuthLayout>
    );
  }

  // ── Invalid / Expired / Cancelled / Already Accepted preview ───────────────
  if (previewError || !preview || !isPendingInvite) {
    const statusLabel =
      preview?.status === 'ACCEPTED'
        ? 'Invitation already accepted'
        : preview?.status === 'CANCELLED'
          ? 'Invitation cancelled'
          : preview?.status === 'EXPIRED'
            ? 'Invitation expired'
            : 'Invitation unavailable';

    const statusDetail =
      preview?.status === 'ACCEPTED'
        ? 'This invitation has already been used. Sign in to open your workspace.'
        : preview?.status === 'CANCELLED'
          ? 'This invitation was cancelled by a workspace administrator.'
          : 'This invitation link is invalid or has expired. Ask your workspace administrator to send a new one.';

    return (
      <AuthLayout showPanel={false}>
        <div className="flex flex-col items-center text-center gap-5 py-8 max-w-sm mx-auto">
          <div className="flex h-14 w-14 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
            <AlertTriangle className="h-7 w-7 text-[var(--muted)]" strokeWidth={1.5} />
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
              {statusLabel}
            </p>
            <h1 className="mt-2 text-xl font-medium tracking-[-0.03em]">{statusLabel}</h1>
            <p className="mt-2 text-sm text-[var(--muted)]">{statusDetail}</p>
          </div>
          <Link
            to={isAuthenticated ? '/onboarding' : '/login'}
            className="text-sm font-medium text-[var(--ink)] underline underline-offset-4 hover:opacity-60 transition-opacity"
          >
            {isAuthenticated ? 'Go to your workspaces →' : 'Sign in to your account →'}
          </Link>
        </div>
      </AuthLayout>
    );
  }

  // ── Authenticated — unverified email guard ─────────────────────────────────
  if (isAuthenticated && user && !user.emailVerified) {
    if (token) sessionStorage.setItem('pendingInviteToken', token);
    return (
      <AuthLayout showPanel={false}>
        <div className="flex flex-col items-center text-center gap-5 py-8 max-w-sm mx-auto">
          <div className="flex h-14 w-14 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
            <Mail className="h-7 w-7 text-[var(--ink)]" strokeWidth={1.5} />
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
              Email verification required
            </p>
            <h1 className="mt-2 text-xl font-medium tracking-[-0.03em]">
              Verify your email to join {preview.organizationName}
            </h1>
            <p className="mt-2 text-sm text-[var(--muted)]">
              For workspace security, verify your email address before accepting this invitation.
            </p>
          </div>
          <Link
            to={`/verify-email/pending?invite=${token}`}
            className="flex w-full items-center justify-center min-h-11 bg-[var(--ink)] px-5 text-sm font-medium text-white"
          >
            Continue to email verification
          </Link>
        </div>
      </AuthLayout>
    );
  }

  // ── Authenticated — show acceptance states ─────────────────────────────────
  if (isAuthenticated) {
    return (
      <AuthLayout showPanel={false}>
        <div className="flex flex-col items-center text-center gap-6 py-8">
          {(pageState === 'idle' || pageState === 'accepting') && (
            <>
              <Loader2 className="h-8 w-8 animate-spin text-[var(--muted)]" strokeWidth={1.5} />
              <p className="text-sm text-[var(--muted)]">
                Joining <strong className="text-[var(--ink)]">{preview.organizationName}</strong> as{' '}
                {preview.roleName}…
              </p>
            </>
          )}

          {pageState === 'success' && (
            <>
              <div className="flex h-14 w-14 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
                <CheckCircle2 className="h-7 w-7 text-[#166534]" strokeWidth={1.6} />
              </div>
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
                  Invitation accepted
                </p>
                <h1 className="mt-2 text-xl font-medium tracking-[-0.03em]">
                  Welcome to {preview.organizationName}
                </h1>
                <p className="mt-2 text-sm text-[var(--muted)]">
                  Redirecting to {acceptedOrgId ? 'your workspace' : 'your workspaces'}…
                </p>
              </div>
            </>
          )}

          {pageState === 'error' && (
            <div className="w-full max-w-sm space-y-4">
              <InlineAlert variant="error" title="Could not accept invitation" message={errorMsg} />
              {user?.email && (
                <p className="text-xs text-[var(--muted)]">
                  Signed in as <span className="font-mono text-[var(--ink)]">{user.email}</span>.
                  This invitation is for{' '}
                  <span className="font-mono text-[var(--ink)]">{preview.maskedEmail}</span>.
                </p>
              )}
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleSwitchAccount}
                className="flex w-full items-center justify-center gap-2 min-h-11 bg-[var(--ink)] px-5 text-sm font-medium text-white disabled:opacity-50"
              >
                <LogOut className="h-4 w-4" strokeWidth={1.75} />
                {loggingOut ? 'Signing out…' : 'Sign out & switch account'}
              </button>
              <Link
                to="/onboarding"
                className="block text-sm font-medium text-[var(--ink)] underline underline-offset-4 hover:opacity-60 transition-opacity"
              >
                Go to your workspaces →
              </Link>
            </div>
          )}
        </div>
      </AuthLayout>
    );
  }

  // ── Not authenticated — org-branded invitation prompt ──────────────────────
  return (
    <AuthLayout
      headline={
        <>
          Join <em className="font-serif font-light not-italic italic">{preview.organizationName}</em>.
        </>
      }
      subline={
        preview.inviterName
          ? `${preview.inviterName} invited you to join as ${preview.roleName}.`
          : `You've been invited to join ${preview.organizationName} as ${preview.roleName}.`
      }
    >
      <div className="space-y-6">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
            <Mail className="h-5 w-5 text-[var(--ink)]" strokeWidth={1.5} />
          </div>
          <div>
            <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
              Workspace invitation · {preview.roleName}
            </p>
            <h1 className="text-xl font-medium tracking-[-0.03em]">
              Join {preview.organizationName}
            </h1>
            <p className="mt-1 text-sm text-[var(--muted)]">
              Invited email: <span className="font-mono text-[var(--ink)]">{preview.maskedEmail}</span>
            </p>
          </div>
        </div>

        <div className="space-y-3">
          <Link
            to={`/login?invite=${token}`}
            className="flex w-full items-center justify-center gap-2 min-h-11 bg-[var(--ink)] px-5 text-sm font-medium text-white transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ink)]"
          >
            Sign in to accept invitation
          </Link>
          <Link
            to={`/register?invite=${token}`}
            className="flex w-full items-center justify-center gap-2 min-h-11 border border-[var(--hairline-2)] bg-[var(--paper)] px-5 text-sm font-medium transition-colors hover:border-[var(--ink)] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ink)]"
          >
            New to SiteFlow? Create account to join
          </Link>
        </div>

        <p className="font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)]">
          You must sign in or register with {preview.maskedEmail} to accept this invitation.
        </p>
      </div>
    </AuthLayout>
  );
};
