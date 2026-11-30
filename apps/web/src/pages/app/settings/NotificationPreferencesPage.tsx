/**
 * NotificationPreferencesPage — /org/:orgId/settings/notifications
 *
 * How the three channels work:
 *
 *  IN_APP   — A persistent notification row is written to the `notifications`
 *             PostgreSQL table. It appears in the NotificationBell dropdown
 *             immediately (via SSE) or at the next 60-second poll. It stays
 *             there until the user marks it read.
 *
 *  LIVE     — An ephemeral Server-Sent Events push is delivered to every open
 *             browser tab for this user. It drives the toast that pops up in
 *             the corner. If the user has no active tab, the push is lost —
 *             which is why IN_APP is the durable companion.
 *
 *  EMAIL    — An email is dispatched via the email worker (Resend). Only a
 *             small set of high-priority events (account suspension, billing
 *             grace reminders) support email; all others show "—" in that
 *             column.
 *
 * Server sync:
 *   GET  /api/v1/organizations/:orgId/notifications/preferences
 *     → returns preferenceOptions (the full catalog) and preferences (user rows)
 *       Rows that do not exist default to enabled = true.
 *   PUT  /api/v1/organizations/:orgId/notifications/preferences
 *     → upserts one preference row; response invalidates the RTK Query cache.
 */
import React, { useMemo } from 'react';
import { useParams } from 'react-router-dom';
import { Bell, Mail, Rss, Zap, RefreshCw, Info } from 'lucide-react';
import {
  useGetNotificationPreferencesQuery,
  useUpdateNotificationPreferenceMutation,
} from '../../../features/notification/notificationApi';
import { useToast } from '../../../components/ui/Toast';
import { toastErrorMessage } from '../../../lib/authErrors';
import { cn } from '../../../lib/cn';
import { useOrgContext } from '../../../features/org/useOrgContext';

// ── Channel config ────────────────────────────────────────────────────────────

const CHANNELS = ['IN_APP', 'REALTIME', 'EMAIL'] as const;
type Channel = (typeof CHANNELS)[number];

const CHANNEL_META: Record<Channel, { label: string; description: string; Icon: React.ElementType }> = {
  IN_APP: {
    label: 'In-app',
    description: 'Stored in notification bell. Persists until read.',
    Icon: Bell,
  },
  REALTIME: {
    label: 'Live',
    description: 'Instant toast in your browser tab via SSE push.',
    Icon: Zap,
  },
  EMAIL: {
    label: 'Email',
    description: 'Sent to your account email for high-priority events only.',
    Icon: Mail,
  },
};

// ── Event label map ───────────────────────────────────────────────────────────

function eventLabel(eventType: string): string {
  const map: Record<string, string> = {
    // Platform
    'platform.organization.suspended': 'Organization suspended',
    'platform.organization.reactivated': 'Organization reactivated',
    // Billing
    'billing.subscription.status_changed': 'Subscription status changed',
    'billing.entitlement.changed': 'Subscription access changed',
    'billing.grace.started': 'Billing grace period started',
    'billing.grace.ended': 'Billing grace period ended',
    'billing.grace_reminder': 'Billing grace reminder',
    // RFI
    'rfi.submitted': 'RFI submitted',
    'rfi.responded': 'RFI response received',
    'rfi.closed': 'RFI closed',
    // Submittal
    'submittal.submitted': 'Submittal submitted',
    'submittal.reviewed': 'Submittal reviewed',
    'submittal.closed': 'Submittal closed',
  };
  return map[eventType] ?? eventType.replace(/[._]/g, ' ');
}

function groupLabel(eventType: string): string {
  if (eventType.startsWith('platform.')) return 'Platform';
  if (eventType.startsWith('billing.')) return 'Billing';
  if (eventType.startsWith('rfi.')) return 'RFIs';
  if (eventType.startsWith('submittal.')) return 'Submittals';
  if (eventType.startsWith('project.')) return 'Projects';
  if (eventType.startsWith('safety.')) return 'Safety';
  if (eventType.startsWith('quality.')) return 'Quality';
  if (eventType.startsWith('compliance.')) return 'Compliance';
  if (eventType.startsWith('procurement.')) return 'Procurement';
  if (eventType.startsWith('ai.')) return 'AI & Agents';
  return 'Other';
}

// ── Toggle switch ─────────────────────────────────────────────────────────────

const Toggle: React.FC<{
  checked: boolean;
  disabled: boolean;
  label: string;
  onChange: () => void;
}> = ({ checked, disabled, label, onChange }) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    aria-label={label}
    disabled={disabled}
    onClick={onChange}
    className={cn(
      'relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full',
      'transition-colors duration-150 focus-visible:outline focus-visible:outline-2',
      'focus-visible:outline-offset-2 focus-visible:outline-[var(--ink)]',
      'disabled:cursor-not-allowed disabled:opacity-40',
      checked ? 'bg-[var(--ink)]' : 'bg-[var(--hairline-2)] border border-[var(--hairline-2)]',
    )}
  >
    <span
      className={cn(
        'pointer-events-none inline-block h-3.5 w-3.5 rounded-full bg-white shadow-sm',
        'transition-transform duration-150',
        checked ? 'translate-x-[18px]' : 'translate-x-[3px]',
      )}
    />
  </button>
);

// ── Page ──────────────────────────────────────────────────────────────────────

export const NotificationPreferencesPage: React.FC = () => {
  const { orgId } = useParams<{ orgId: string }>();
  const { org } = useOrgContext();
  const { success: toastOk, error: toastErr } = useToast();

  const { data, isLoading, isError, refetch } = useGetNotificationPreferencesQuery({
    orgId: orgId!,
  });
  const [updatePref, { isLoading: updating }] = useUpdateNotificationPreferenceMutation();

  // Map of "eventType:channel" → enabled boolean
  const prefMap = useMemo(
    () =>
      new Map(
        (data?.preferences ?? []).map((p) => [`${p.eventType}:${p.channel}`, p.enabled]),
      ),
    [data?.preferences],
  );

  const onToggle = async (eventType: string, channel: Channel, enabled: boolean) => {
    try {
      await updatePref({ orgId: orgId!, eventType, channel, enabled }).unwrap();
      toastOk('Preference saved', 'Your notification setting has been updated.');
    } catch (err) {
      toastErr('Update failed', toastErrorMessage(err as never));
    }
  };

  // ── Loading skeleton
  if (isLoading) {
    return (
      <div className="p-8 space-y-2">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className="h-14 animate-pulse bg-[var(--surface-2)] border border-[var(--hairline-2)]"
          />
        ))}
      </div>
    );
  }

  // ── Error
  if (isError) {
    return (
      <div className="p-8">
        <div className="flex items-center justify-between gap-4 border border-[#fecaca] bg-[var(--paper)] p-4">
          <p className="text-sm text-[#991b1b]">Notification preferences could not be loaded.</p>
          <button
            type="button"
            onClick={() => void refetch()}
            className="inline-flex items-center gap-2 text-sm font-medium text-[var(--ink)] hover:opacity-70 shrink-0"
          >
            <RefreshCw className="h-4 w-4" strokeWidth={1.8} />
            Retry
          </button>
        </div>
      </div>
    );
  }

  const preferenceOptions = data?.preferenceOptions ?? [];

  // Group events by domain
  const groups = preferenceOptions.reduce<Record<string, typeof preferenceOptions>>(
    (acc, opt) => {
      const g = groupLabel(opt.eventType);
      (acc[g] ??= []).push(opt);
      return acc;
    },
    {},
  );

  // ── Empty
  if (preferenceOptions.length === 0) {
    return (
      <div className="p-8">
        <div className="flex flex-col items-center justify-center py-16 border border-[var(--hairline-2)] bg-[var(--paper)]">
          <Bell className="h-10 w-10 text-[var(--muted)] mb-3" strokeWidth={1.5} />
          <p className="text-sm text-[var(--muted)]">No notification events are available to configure.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-6 sm:p-8 max-w-4xl space-y-8">

      {/* ── Header ─────────────────────────────────────────────────── */}
      <div>
        <h2 className="text-lg font-medium tracking-[-0.03em]">Notification preferences</h2>
        <p className="mt-1 max-w-2xl text-sm leading-6 text-[var(--muted)]">
          Choose how you receive notifications in{' '}
          <span className="font-medium text-[var(--ink)]">{org?.name ?? 'this organization'}</span>.
          Settings apply to your account only.
        </p>
      </div>

      {/* ── Channel legend ──────────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {CHANNELS.map((ch) => {
          const { label, description, Icon } = CHANNEL_META[ch];
          return (
            <div
              key={ch}
              className="flex items-start gap-3 border border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-3"
            >
              <div className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center border border-[var(--hairline-2)] bg-[var(--surface-2)]">
                <Icon className="h-3.5 w-3.5 text-[var(--ink)]" strokeWidth={1.75} />
              </div>
              <div className="min-w-0">
                <p className="text-xs font-semibold text-[var(--ink)]">{label}</p>
                <p className="mt-0.5 text-[11px] leading-relaxed text-[var(--muted)]">{description}</p>
              </div>
            </div>
          );
        })}
      </div>

      {/* ── Info callout ────────────────────────────────────────────── */}
      <div className="flex items-start gap-3 border border-[#bfdbfe] bg-[#eff6ff] px-4 py-3">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#1d4ed8]" strokeWidth={1.8} />
        <p className="text-xs text-[#1e40af] leading-relaxed">
          <strong>Default:</strong> all preferences are <em>on</em> unless you turn them off here.
          Email is only available for high-priority events (platform &amp; billing).
          Live (SSE) toasts are only received while you have a browser tab open.
        </p>
      </div>

      {/* ── Preference table ─────────────────────────────────────────── */}
      <div className="overflow-x-auto border border-[var(--hairline-2)]">
        <div className="min-w-[36rem]">

          {/* Table header */}
          <div className="grid items-center border-b border-[var(--hairline-2)] bg-[var(--surface-2)] px-4 py-3"
            style={{ gridTemplateColumns: 'minmax(14rem, 1fr) repeat(3, 7rem)' }}
          >
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[var(--muted)]">
              Event
            </p>
            {CHANNELS.map((ch) => (
              <div key={ch} className="flex flex-col items-center gap-1">
                {React.createElement(CHANNEL_META[ch].Icon, {
                  className: 'h-3.5 w-3.5 text-[var(--muted)]',
                  strokeWidth: 1.75,
                })}
                <p className="font-mono text-[9px] uppercase tracking-[0.1em] text-[var(--muted)]">
                  {CHANNEL_META[ch].label}
                </p>
              </div>
            ))}
          </div>

          {/* Groups */}
          {Object.entries(groups).map(([group, opts]) => (
            <div key={group}>
              {/* Group label */}
              <div className="flex items-center gap-2 border-b border-[var(--hairline-2)] bg-[var(--surface-2)] px-4 py-2">
                <Rss className="h-3 w-3 text-[var(--muted)]" strokeWidth={1.75} />
                <p className="font-mono text-[9px] uppercase tracking-[0.14em] text-[var(--muted)]">
                  {group}
                </p>
              </div>

              {/* Rows */}
              {opts.map(({ eventType, channels: eventChannels }) => (
                <div
                  key={eventType}
                  className="grid items-center border-b border-[var(--hairline-2)] bg-[var(--paper)] px-4 py-3.5 last:border-b-0 hover:bg-[var(--surface-2)] transition-colors duration-100"
                  style={{ gridTemplateColumns: 'minmax(14rem, 1fr) repeat(3, 7rem)' }}
                >
                  <p className="text-sm text-[var(--ink)]">{eventLabel(eventType)}</p>

                  {CHANNELS.map((ch) => {
                    const isAvailable = eventChannels.includes(ch);
                    const enabled = prefMap.get(`${eventType}:${ch}`) ?? true;
                    return (
                      <div key={ch} className="flex items-center justify-center">
                        {isAvailable ? (
                          <Toggle
                            checked={enabled}
                            disabled={updating}
                            label={`${CHANNEL_META[ch].label} for ${eventLabel(eventType)}`}
                            onChange={() => void onToggle(eventType, ch, !enabled)}
                          />
                        ) : (
                          <span
                            aria-label="Not available for this event"
                            className="select-none text-sm text-[var(--hairline-2)]"
                          >
                            —
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          ))}
        </div>
      </div>

      <p className="text-xs text-[var(--muted)]">
        WhatsApp delivery is not currently configured for this workspace.
      </p>
    </div>
  );
};
