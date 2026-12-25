import React, { useEffect } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { ArrowRight } from 'lucide-react';
import { registerSchema, type RegisterInput } from '@siteflow/shared';
import { AuthLayout } from '../../components/layout/AuthLayout';
import { FormField, inputCls } from '../../components/ui/FormField';
import { PasswordInput } from '../../components/ui/PasswordInput';
import { GoogleButton } from '../../components/ui/GoogleButton';
import { AuthDivider } from '../../components/ui/AuthDivider';
import { InlineAlert } from '../../components/ui/InlineAlert';
import { useRegisterMutation } from '../../features/auth/authApi';
import {
  useGetInvitationPreviewQuery,
  useRegisterWithInvitationMutation,
} from '../../features/org/invitationApi';
import { baseApi } from '../../services/baseApi';
import { useAppDispatch } from '../../app/store';
import { authUserLoaded } from '../../features/auth/authSlice';
import { useAuth } from '../../features/auth/useAuth';
import {
  getFieldValidationErrors,
  getServerError,
  isInlineError,
  isToastError,
  toastErrorMessage,
} from '../../lib/authErrors';
import { useToast } from '../../components/ui/Toast';

export const RegisterPage: React.FC = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const planParam = searchParams.get('plan'); // carry plan intent through the entire auth funnel
  const inviteToken = searchParams.get('invite'); // carry invite token through verification
  const dispatch = useAppDispatch();
  const { isAuthenticated } = useAuth();
  const { error: toastError } = useToast();

  // If already authenticated, go to post-login routing (preserve plan/invite params)
  useEffect(() => {
    if (isAuthenticated) {
      const dest = inviteToken
        ? `/invitations/${inviteToken}`
        : planParam
          ? `/onboarding?plan=${planParam}`
          : '/onboarding';
      navigate(dest, { replace: true });
    }
  }, [isAuthenticated, navigate, planParam, inviteToken]);

  const { data: invitePreviewData } = useGetInvitationPreviewQuery(inviteToken!, {
    skip: !inviteToken,
  });
  const invitePreview = invitePreviewData?.invitation;

  const [registerUser, { isLoading: isStandardLoading, error: standardError }] =
    useRegisterMutation();
  const [registerWithInvitation, { isLoading: isInviteLoading, error: inviteError }] =
    useRegisterWithInvitationMutation();

  const isLoading = isStandardLoading || isInviteLoading;
  const error = inviteToken ? inviteError : standardError;

  const {
    register,
    handleSubmit,
    setError,
    formState: { errors },
  } = useForm<RegisterInput>({ resolver: zodResolver(registerSchema) });

  const fieldValidationErrors = getFieldValidationErrors(error);

  // Show toast for non-form errors (429, 500, network)
  useEffect(() => {
    if (error && isToastError(error)) {
      toastError('Registration failed', toastErrorMessage(error));
    }
  }, [error, toastError]);

  const inlineError =
    isInlineError(error) && Object.keys(fieldValidationErrors).length === 0
      ? getServerError(error)
      : null;

  const onSubmit = async (data: RegisterInput) => {
    try {
      if (inviteToken) {
        const result = await registerWithInvitation({
          token: inviteToken,
          body: { ...data, lastName: data.lastName ?? '' },
        }).unwrap();
        sessionStorage.removeItem('pendingInviteToken');
        dispatch(authUserLoaded(result.user));
        dispatch(baseApi.util.invalidateTags(['Organization']));
        navigate(`/org/${result.organizationId}`, { replace: true });
        return;
      }

      const result = await registerUser(data).unwrap();
      dispatch(authUserLoaded(result.user));
      // Registration always requires email verification; preserve plan intent
      let dest = '/verify-email/pending';
      const params = new URLSearchParams();
      if (planParam) params.set('plan', planParam);
      if (params.toString()) dest += `?${params.toString()}`;
      navigate(dest, { replace: true });
    } catch (requestError) {
      for (const [field, message] of Object.entries(getFieldValidationErrors(requestError as never))) {
        if (field === 'firstName' || field === 'lastName' || field === 'email' || field === 'password') {
          setError(field, { type: 'server', message });
        }
      }
    }
  };

  return (
    <AuthLayout
      headline={
        invitePreview ? (
          <>
            Join <em className="font-serif font-light not-italic italic">{invitePreview.organizationName}</em>.
          </>
        ) : (
          <>
            Build tighter projects.
            <br />
            <em className="font-serif font-light not-italic italic">Start</em> for free.
          </>
        )
      }
    >
      <div className="space-y-6">
        {/* Header */}
        <div className="space-y-1">
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[var(--muted)]">
            {invitePreview
              ? `Workspace invitation · ${invitePreview.roleName}`
              : 'Create your account'}
          </p>
          <h1 className="text-2xl font-medium tracking-[-0.04em] text-[var(--ink)]">
            {invitePreview ? `Join ${invitePreview.organizationName}` : 'Get started with SiteFlow'}
          </h1>
          <p className="text-sm text-[var(--muted)]">
            {invitePreview
              ? `Register with your invited email (${invitePreview.maskedEmail}) to accept.`
              : '14-day free trial · No credit card required'}
          </p>
        </div>

        {/* Google OAuth */}
        <GoogleButton label="Sign up with Google" />

        <AuthDivider />

        {/* Inline error */}
        {inlineError && (
          <InlineAlert
            variant="error"
            message={
              inlineError.code === 'CONFLICT'
                ? 'An account with this email already exists. Try signing in instead.'
                : inlineError.message
            }
          />
        )}

        {/* Form */}
        <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <FormField label="First name" error={errors.firstName?.message} required>
              {(id, errorId) => (
                <input
                  id={id}
                  type="text"
                  autoComplete="given-name"
                  placeholder="John"
                  aria-invalid={!!errors.firstName}
                  aria-describedby={errors.firstName ? errorId : undefined}
                  className={inputCls(!!errors.firstName)}
                  {...register('firstName')}
                />
              )}
            </FormField>

            <FormField label="Last name" error={errors.lastName?.message}>
              {(id, errorId) => (
                <input
                  id={id}
                  type="text"
                  autoComplete="family-name"
                  placeholder="Smith"
                  aria-invalid={!!errors.lastName}
                  aria-describedby={errors.lastName ? errorId : undefined}
                  className={inputCls(!!errors.lastName)}
                  {...register('lastName')}
                />
              )}
            </FormField>
          </div>

          <FormField label="Work email" error={errors.email?.message} required>
            {(id, errorId) => (
              <input
                id={id}
                type="email"
                autoComplete="email"
                placeholder="you@company.com"
                aria-invalid={!!errors.email}
                aria-describedby={errors.email ? errorId : undefined}
                className={inputCls(!!errors.email)}
                {...register('email')}
              />
            )}
          </FormField>

          <FormField
            label="Password"
            error={errors.password?.message}
            hint="At least 8 characters"
            required
          >
            {(id, errorId, hintId) => (
              <PasswordInput
                id={id}
                autoComplete="new-password"
                placeholder="Create a strong password"
                hasError={!!errors.password}
                aria-invalid={!!errors.password}
                aria-describedby={errors.password ? errorId : hintId}
                {...register('password')}
              />
            )}
          </FormField>

          <button
            type="submit"
            disabled={isLoading}
            className="mt-1 w-full inline-flex items-center justify-center gap-2 min-h-11 bg-[var(--ink)] px-5 text-sm font-medium text-white transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--ink)] disabled:opacity-50 disabled:cursor-not-allowed disabled:translate-y-0"
          >
            {isLoading ? 'Creating account…' : 'Create free account'}
            {!isLoading && <ArrowRight className="h-4 w-4" strokeWidth={1.8} />}
          </button>
        </form>

        {/* Login link */}
        <p className="text-center text-sm text-[var(--muted)]">
          Already have an account?{' '}
          <Link
            to="/login"
            className="font-medium text-[var(--ink)] underline underline-offset-4 hover:opacity-60 transition-opacity"
          >
            Sign in
          </Link>
        </p>

        {/* Legal */}
        <p className="text-center font-mono text-[9px] uppercase tracking-[0.12em] text-[var(--muted)] leading-relaxed">
          By creating an account you agree to our{' '}
          <Link to="/terms" className="underline underline-offset-2 hover:text-[var(--ink)] transition-colors">
            Terms
          </Link>{' '}
          and{' '}
          <Link to="/privacy" className="underline underline-offset-2 hover:text-[var(--ink)] transition-colors">
            Privacy Policy
          </Link>
        </p>
      </div>
    </AuthLayout>
  );
};
