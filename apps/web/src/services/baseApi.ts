import {
  createApi,
  fetchBaseQuery,
  type BaseQueryFn,
  type FetchArgs,
  type FetchBaseQueryError,
} from '@reduxjs/toolkit/query/react';
import type { RootState } from '../app/store';

// ─── Envelope types shared across all modules ─────────────────────────────────

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta?: { timestamp?: string; [key: string]: unknown };
}

export interface ApiError {
  success: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiError;

// ─── Raw base query (cookies, no retry logic) ─────────────────────────────────

const rawBaseQuery = fetchBaseQuery({
  baseUrl: (import.meta.env.VITE_API_URL as string | undefined) ?? '/api/v1',
  // Server uses HttpOnly signed cookies for access_token + refresh_token.
  // credentials: 'include' is REQUIRED — the browser won't send cookies otherwise.
  credentials: 'include',
  prepareHeaders: (headers, { getState }) => {
    // Fallback Bearer header for environments where cookies are blocked (e.g. native app)
    const token = (getState() as RootState).auth?.accessToken;
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return headers;
  },
});

// ─── Wrapped base query with silent 401 → refresh → retry ────────────────────
// Fires POST /auth/refresh (reads refresh_token cookie automatically).
// On success the server sets a new access_token cookie and we retry.
// On failure we dispatch authSessionExpired so the UI can redirect.

let refreshPromise: Promise<boolean> | null = null;

export const baseQueryWithReauth: BaseQueryFn<
  string | FetchArgs,
  unknown,
  FetchBaseQueryError
> = async (args, api, extra) => {
  let result = await rawBaseQuery(args, api, extra);

  if (result.error?.status === 401) {
    // Share a single in-flight refresh promise so concurrent 401s wait and retry
    // instead of immediately failing while another request is refreshing.
    if (!refreshPromise) {
      refreshPromise = (async () => {
        try {
          const refreshResult = await rawBaseQuery(
            { url: '/auth/refresh', method: 'POST' },
            api,
            extra,
          );
          if (refreshResult.data) {
            return true;
          }
          const { authSessionExpired } = await import('../features/auth/authSlice');
          api.dispatch(authSessionExpired());
          return false;
        } finally {
          refreshPromise = null;
        }
      })();
    }

    const refreshed = await refreshPromise;
    if (refreshed) {
      // New cookies set by server — retry the original request
      result = await rawBaseQuery(args, api, extra);
    }
  }

  return result;
};

// ─── Base API slice ────────────────────────────────────────────────────────────

export const baseApi = createApi({
  reducerPath: 'api',
  baseQuery: baseQueryWithReauth,
  tagTypes: [
    // Auth & Org
    'User',
    'Session',
    'Organization',
    'OrgProfile',
    'OrgSettings',
    'DocSequence',
    'Member',
    'Invitation',
    'AuditLog',
    // Project core
    'Project',
    'Phase',
    'CostCode',
    'Budget',
    'ProjectMember',
    'ProjectSettings',
    // Field ops
    'FieldLog',
    'Amendment',
    'Task',
    'Issue',
    // Schedule Engine
    'Dependency',
    'Baseline',
    'Calendar',
    'ScheduleMetrics',
    'ScheduleHistory',
    // Procurement
    'PurchaseOrder',
    'MaterialRequest',
    'Quote',
    'ProcurementApproval',
    'Delivery',
    'Receipt',
    'Inventory',
    'CommittedCost',
    // Supplier & Material
    'Supplier',
    'SupplierContact',
    'Material',
    'MaterialCategory',
    // Preconstruction
    'Tender',
    'Proposal',
    'Estimate',
    'BOQ',
    'Takeoff',
    'MaterialRate',
    // Commercial & Financial
    'ChangeOrder',
    'SOV',
    'PaymentApplication',
    'Invoice',
    'Payment',
    'Retainage',
    'CostTransaction',
    'CommercialSummary',
    'FinancialSummary',
    // Documents
    'Document',
    'DocumentVersion',
    'DocumentFolder',
    // RFI & Submittals
    'RFI',
    'Submittal',
    // HSE & Quality
    'SafetyEvent',
    'QualityInspection',
    'Permit',
    'Compliance',
    'ComplianceInspection',
    'ComplianceRecord',
    'CorrectiveAction',
    'QualityDeficiency',
    'SafetyMeeting',
    'SubmittalRevision',
    // Reporting & Export
    'Report',
    'Export',
    // Billing & Platform
    'Billing',
    'Trial',
    'Subscription',
    'MR',
    'PO',
    'Platform',
    'PlatformOrg',
    'PlatformAccount',
    'PlatformBilling',
    'PlatformDiagnostics',
    'SupportGrant',
    'Subcontractor',
    'SubcontractorContact',
    'SubcontractorContract',
    // Notifications & Realtime
    'Notification',
    'NotificationPreference',
    'AgentRun', // For AI events via SSE
    // AI Usage (Phase 11.3)
    'AIUsage',
    'AIUsageHistory',
  ],
  endpoints: () => ({}),
});
