/**
 * useSSENotifications — The single authoritative SSE hook for SiteFlow.
 *
 * Architecture:
 *   1. One EventSource per org per tab — mounted ONLY in AppLayout.tsx.
 *      NotificationBell reads connectionStatus from Redux (no second stream).
 *   2. Full event-type routing — every server event maps to precise RTK Query
 *      cache invalidation tags (notificationSlice.getTagsForEvent).
 *   3. Connection state tracked in Redux (notificationSlice) for global access.
 *   4. Event deduplication — 5-minute sliding window, max 100 event IDs.
 *   5. Heartbeat watchdog — server emits a named `event: ping` message every
 *      15s alongside the SSE comment. addEventListener('ping') resets the timer.
 *      If no ping or data message arrives within 45s → force reconnect.
 *   6. Toast on new events — throttled to 1 per 3s via the Redux slice.
 *   7. Exponential backoff on error: 1s → 2s → 4s → 8s → 16s → 30s max.
 *   8. Auth refresh on onerror — calls POST /auth/refresh before each retry to
 *      recover silently from 15-minute access_token cookie expiry.
 *   9. On (re)connect → invalidates Notification tags to fetch any missed events.
 *  10. Org-change safe — connection torn down and recreated when orgId changes.
 *  11. Graceful degradation — skips SSE in VITE_DEV_BYPASS=true mode.
 *
 * Server-side SSE wire format:
 *   Heartbeat (triggers addEventListener + keeps proxies alive):
 *     : ping\nevent: ping\nid: hb-N\ndata: {"ts":...}\n\n
 *   Domain event:
 *     id: <ts-random>\ndata: {"type":"rfi.submitted",...}\n\n
 *   Revocation:
 *     event: revoked\ndata: {"reason":"..."}\n\n
 *   Initial connect ack:
 *     data: {"type":"CONNECTED","connectionId":"...","organizationId":"..."}\n\n
 */
import { useEffect, useRef, useCallback } from 'react';
import { useDispatch } from 'react-redux';
import {
  connectionStatusChanged,
  sseEventReceived,
  resetSSEState,
  getTagsForEvent,
  getToastForEvent,
  type SSEEventPayload,
} from '../features/notification/notificationSlice';
import { notificationApi } from '../features/notification/notificationApi';
import { useToast } from '../components/ui/Toast';

const API_BASE_URL = import.meta.env.VITE_API_URL ?? '/api/v1';
const BYPASS       = import.meta.env.VITE_DEV_BYPASS === 'true';

const HEARTBEAT_INTERVAL_MS = 15_000;
const HEARTBEAT_TIMEOUT_MS  = HEARTBEAT_INTERVAL_MS * 3; // 45s — 3 missed heartbeats
const MAX_BACKOFF_MS        = 30_000;
const INITIAL_BACKOFF_MS    = 1_000;

export function useSSENotifications(orgId: string | undefined) {
  const dispatch    = useDispatch();
  const { success: toastOk } = useToast();

  const esRef           = useRef<EventSource | null>(null);
  const retryRef        = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retryCount      = useRef(0);
  const watchdogRef     = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastActivityRef = useRef<number>(Date.now());

  // Keep a stable ref to connect() for the watchdog's closure.
  const connectRef = useRef<() => void>(() => { /* filled after connect is defined */ });

  // ── Helpers ───────────────────────────────────────────────────────────────

  const resetActivity = useCallback(() => {
    lastActivityRef.current = Date.now();
  }, []);

  const invalidateForEvent = useCallback(
    (event: SSEEventPayload, currentOrgId: string) => {
      const tags = getTagsForEvent(event, currentOrgId);
      if (tags.length > 0) {
        dispatch(notificationApi.util.invalidateTags(tags));
      }
    },
    [dispatch],
  );

  const handleMessage = useCallback(
    (rawData: string, currentOrgId: string) => {
      resetActivity();

      let event: SSEEventPayload;
      try {
        event = JSON.parse(rawData) as SSEEventPayload;
      } catch {
        return; // malformed frame — ignore
      }

      if (event.type === 'CONNECTED') return; // connection ack only

      dispatch(sseEventReceived(event));
      invalidateForEvent(event, currentOrgId);

      const toast = getToastForEvent(event);
      if (toast) {
        toastOk(toast.title, toast.message);
      }
    },
    [dispatch, invalidateForEvent, resetActivity, toastOk],
  );

  // ── Watchdog ──────────────────────────────────────────────────────────────

  const startWatchdog = useCallback(() => {
    if (watchdogRef.current) clearTimeout(watchdogRef.current);
    watchdogRef.current = setTimeout(() => {
      const elapsed = Date.now() - lastActivityRef.current;
      if (elapsed > HEARTBEAT_TIMEOUT_MS) {
        esRef.current?.close();
        esRef.current = null;
        dispatch(connectionStatusChanged('disconnected'));
        retryCount.current = 0;
        connectRef.current(); // reconnect immediately
      } else {
        startWatchdog(); // still alive — re-arm
      }
    }, HEARTBEAT_TIMEOUT_MS);
  }, [dispatch]);

  // ── Connect ───────────────────────────────────────────────────────────────

  const connect = useCallback(() => {
    if (!orgId) return;

    esRef.current?.close();
    dispatch(connectionStatusChanged('connecting'));

    const url = `${API_BASE_URL}/organizations/${orgId}/notifications/stream`;
    const es  = new EventSource(url, { withCredentials: true });
    esRef.current = es;
    resetActivity();

    es.onopen = () => {
      retryCount.current = 0;
      dispatch(connectionStatusChanged('connected'));
      // Flush any notifications that arrived while offline
      dispatch(
        notificationApi.util.invalidateTags([
          { type: 'Notification', id: orgId },
          { type: 'Notification', id: `count_${orgId}` },
        ]),
      );
      startWatchdog();
    };

    // Named ping event — server emits `event: ping\ndata: {...}\n\n` every 15s.
    // This fires both here AND keeps the proxy-idle timer alive.
    es.addEventListener('ping', () => {
      resetActivity();
    });

    // All domain events arrive as generic `data:` frames (no named event).
    es.onmessage = (ev: MessageEvent) => {
      handleMessage(ev.data, orgId);
    };

    // Revocation — membership removed, org suspended, session revoked.
    // Don't reconnect: user must re-authenticate.
    es.addEventListener('revoked', (ev: MessageEvent) => {
      dispatch(connectionStatusChanged('disconnected'));
      try {
        const data = JSON.parse(ev.data) as { reason?: string };
        console.warn('[SSE] Connection revoked:', data.reason);
      } catch { /* ignore */ }
      es.close();
      esRef.current = null;
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
    });

    es.onerror = () => {
      es.close();
      esRef.current = null;
      dispatch(connectionStatusChanged('disconnected'));
      if (watchdogRef.current) clearTimeout(watchdogRef.current);

      // Proactively refresh the access_token cookie so the next EventSource
      // connect doesn't fail with 401 due to cookie expiry.
      void fetch(`${API_BASE_URL}/auth/refresh`, {
        method: 'POST',
        credentials: 'include',
      }).catch(() => { /* best-effort */ });

      const backoff = Math.min(
        INITIAL_BACKOFF_MS * Math.pow(2, retryCount.current),
        MAX_BACKOFF_MS,
      );
      retryCount.current += 1;
      retryRef.current = setTimeout(() => connectRef.current(), backoff);
    };
  }, [orgId, dispatch, handleMessage, resetActivity, startWatchdog]);

  // Keep ref in sync after every render so the watchdog always has the latest.
  useEffect(() => {
    connectRef.current = connect;
  }, [connect]);

  // ── Lifecycle ─────────────────────────────────────────────────────────────

  useEffect(() => {
    if (BYPASS || !orgId) {
      dispatch(connectionStatusChanged('idle'));
      return;
    }

    connect();

    return () => {
      if (retryRef.current) clearTimeout(retryRef.current);
      if (watchdogRef.current) clearTimeout(watchdogRef.current);
      esRef.current?.close();
      esRef.current = null;
      retryCount.current = 0;
      dispatch(resetSSEState());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orgId, dispatch]);
}
