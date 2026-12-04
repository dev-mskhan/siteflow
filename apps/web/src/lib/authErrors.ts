/**
 * authErrors.ts — helpers for extracting structured error messages
 * from RTK Query error objects.
 *
 * Error routing rules (from the plan):
 *   INLINE  — 401 on login, 409 conflict, 422 validation, 400 bad token
 *   TOAST   — 429 rate limit, 403 suspended, 500 server error, network error
 */

import type { FetchBaseQueryError } from '@reduxjs/toolkit/query';
import type { SerializedError } from '@reduxjs/toolkit';

export interface ServerError {
  code: string;
  message: string;
  details?: unknown;
  metadata?: Record<string, unknown>;
}

const PLAN_UPGRADE_CODES = new Set([
  'FEATURE_RESTRICTED',
  'LIMIT_EXCEEDED',
  'TRIAL_EXPIRED',
  'NO_ENTITLEMENT',
  'NO_ACTIVE_SUBSCRIPTION',
  'ACCESS_RESTRICTED',
  'AI_USAGE_LIMIT_EXCEEDED',
]);

export function isPlanUpgradeError(
  error: FetchBaseQueryError | SerializedError | undefined,
): boolean {
  const serverErr = getServerError(error);
  return Boolean(serverErr?.code && PLAN_UPGRADE_CODES.has(serverErr.code));
}

const SAFE_UNEXPECTED_ERROR = 'Something went wrong. Please try again.';

function isServerFailureStatus(status: FetchBaseQueryError['status']): boolean {
  return typeof status === 'number' ? status >= 500 : /^\d+$/.test(status) && Number(status) >= 500;
}

function extractValidationIssues(serverError: ServerError): Array<{ path: string; message: string }> {
  const rawList: unknown[] = Array.isArray(serverError.details)
    ? serverError.details
    : (() => {
        if (typeof serverError.message !== 'string') return [];
        const trimmed = serverError.message.trim();
        if (!trimmed.startsWith('[')) return [];
        try {
          const parsed: unknown = JSON.parse(trimmed);
          return Array.isArray(parsed) ? parsed : [];
        } catch {
          return [];
        }
      })();

  return rawList.reduce<Array<{ path: string; message: string }>>((acc, candidate) => {
    if (!candidate || typeof candidate !== 'object') return acc;
    const item = candidate as { path?: unknown; message?: unknown };
    if (typeof item.message !== 'string' || !item.message) return acc;
    const path = Array.isArray(item.path) ? item.path.join('.') : '';
    acc.push({ path, message: item.message });
    return acc;
  }, []);
}

function normalizeServerError(serverError: ServerError): ServerError {
  if (typeof serverError.message === 'string' && serverError.message.trim().startsWith('[')) {
    const issues = extractValidationIssues(serverError);
    if (issues.length > 0) {
      const formatted =
        issues.length === 1
          ? issues[0]!.message
          : issues.map((i) => (i.path ? `${i.path}: ${i.message}` : i.message)).join('; ');
      return {
        ...serverError,
        message: formatted,
        details: serverError.details ?? issues,
      };
    }
  }
  return serverError;
}

export function getFieldValidationErrors(
  error: FetchBaseQueryError | SerializedError | undefined,
): Record<string, string> {
  const serverError = getServerError(error);
  if (!serverError || !error || !('status' in error) || ![400, 422].includes(Number(error.status))) {
    return {};
  }

  return extractValidationIssues(serverError).reduce<Record<string, string>>((result, issue) => {
    if (issue.path) result[issue.path] = issue.message;
    return result;
  }, {});
}

/**
 * Applies backend field validation errors onto a react-hook-form `setError` handler.
 * Returns true if at least one field error was mapped.
 */
export function applyFieldValidationErrors<TField extends string>(
  error: FetchBaseQueryError | SerializedError | undefined,
  setError: (name: TField, error: { type: string; message: string }) => void,
): boolean {
  const fieldErrors = getFieldValidationErrors(error);
  const entries = Object.entries(fieldErrors);
  for (const [field, message] of entries) {
    setError(field as TField, { type: 'server', message });
  }
  return entries.length > 0;
}

/** Extracts the server { code, message } from an RTK Query error, if present */
export function getServerError(
  error: FetchBaseQueryError | SerializedError | undefined,
): ServerError | null {
  if (!error) return null;

  if ('status' in error && isServerFailureStatus(error.status)) {
    return { code: 'INTERNAL_SERVER_ERROR', message: SAFE_UNEXPECTED_ERROR };
  }

  if ('status' in error && error.data && typeof error.data === 'object') {
    const data = error.data as {
      error?: ServerError | string;
      code?: string;
      message?: string;
      details?: unknown;
      metadata?: Record<string, unknown>;
    };
    if (data.error && typeof data.error === 'object') {
      return normalizeServerError(data.error);
    }
    if (typeof data.message === 'string') {
      return normalizeServerError({
        code: data.code ?? 'UNKNOWN',
        message: data.message,
        details: data.details,
        metadata: data.metadata,
      });
    }
  }

  return { code: 'UNKNOWN', message: SAFE_UNEXPECTED_ERROR };
}

/** True when the error should be shown inline (not as a toast) */
export function isInlineError(error: FetchBaseQueryError | SerializedError | undefined): boolean {
  if (!error) return false;
  if (!('status' in error)) return false;

  const status = error.status;
  return status === 401 || status === 409 || status === 422 || status === 400;
}

/** True when the error should be shown as a toast */
export function isToastError(error: FetchBaseQueryError | SerializedError | undefined): boolean {
  if (!error) return false;
  if (!('status' in error)) return true; // network/serialized errors → toast

  const { status } = error;
  return (
    status === 429 ||
    status === 403 ||
    status === 404 ||
    isServerFailureStatus(status) ||
    status === 'FETCH_ERROR' ||
    status === 'PARSING_ERROR' ||
    status === 'TIMEOUT_ERROR'
  );
}

/** Human-readable message for toast errors */
export function toastErrorMessage(error: FetchBaseQueryError | SerializedError | undefined): string {
  if (!error) return SAFE_UNEXPECTED_ERROR;

  if ('status' in error) {
    const { status } = error;
    const serverErr = getServerError(error);

    if (status === 429) {
      if (serverErr?.code === 'AI_USAGE_LIMIT_EXCEEDED' && serverErr.message) {
        return serverErr.message;
      }
      return 'Too many attempts. Please try again in a moment.';
    }
    if (status === 403) {
      if (serverErr?.code && PLAN_UPGRADE_CODES.has(serverErr.code) && serverErr.message) {
        return serverErr.message;
      }
      if (serverErr?.message && serverErr.code !== 'UNKNOWN') {
        return serverErr.message;
      }
      return "You don't have permission to perform this action.";
    }
    if (status === 404) {
      return 'The requested item could not be found.';
    }
    if (status === 401) {
      return 'Your session has expired. Please sign in again.';
    }
    if (status === 'FETCH_ERROR' || status === 'TIMEOUT_ERROR') {
      return 'Cannot reach the server. Check your connection.';
    }
    if (isServerFailureStatus(status) || status === 'PARSING_ERROR' || status === 'CUSTOM_ERROR') {
      return SAFE_UNEXPECTED_ERROR;
    }

    return serverErr?.message ?? SAFE_UNEXPECTED_ERROR;
  }

  if ('message' in error && typeof error.message === 'string' && error.message) {
    return error.message;
  }

  return SAFE_UNEXPECTED_ERROR;
}
