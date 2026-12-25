/**
 * AI Usage Notifications Service
 * Sends email and webhook notifications when organizations approach or hit their AI token limits
 */

import type { Logger } from '@siteflow/observability/server';
import type { EmailService } from '../../../lib/email/email.service.js';
import type { AiUsageRepository } from './ai-usage.repository.js';
import type { AiUsageService } from './ai-usage.service.js';

interface NotificationThreshold {
  percentage: number;
  label: string;
  shouldNotify: (current: number, last: number) => boolean;
}

interface UsageNotificationContext {
  organizationId: string;
  organizationName: string;
  tokensUsed: number;
  tokenLimit: number;
  percentageUsed: number;
  planName: string;
  resetDate: Date;
  threshold: string;
}

export class AiUsageNotificationsService {
  // Notification thresholds (80%, 90%, 100%)
  private readonly THRESHOLDS: NotificationThreshold[] = [
    {
      percentage: 80,
      label: '80%',
      shouldNotify: (current, last) => current >= 80 && last < 80,
    },
    {
      percentage: 90,
      label: '90%',
      shouldNotify: (current, last) => current >= 90 && last < 90,
    },
    {
      percentage: 100,
      label: '100%',
      shouldNotify: (current, last) => current >= 100 && last < 100,
    },
  ];

  constructor(
    private readonly usageService: AiUsageService,
    private readonly logger: Logger,
    _usageRepository?: AiUsageRepository,
    _emailService?: EmailService,
  ) {}

  /**
   * Check usage and send notifications if thresholds crossed
   * Called after each AI run completes
   */
  async checkAndNotify(organizationId: string, organizationName: string): Promise<void> {
    try {
      const usage = await this.usageService.getCurrentMonthUsage(organizationId);

      const currentPercentage = (usage.used / usage.limit) * 100;

      // Get the last notified percentage (from org metadata or cache)
      const lastNotifiedPercentage = await this.getLastNotifiedPercentage(organizationId);

      // Check each threshold
      for (const threshold of this.THRESHOLDS) {
        if (threshold.shouldNotify(currentPercentage, lastNotifiedPercentage)) {
          await this.sendNotification({
            organizationId,
            organizationName,
            tokensUsed: usage.used,
            tokenLimit: usage.limit,
            percentageUsed: currentPercentage,
            planName: (usage as any).planName ?? 'unknown',
            resetDate: usage.resetDate,
            threshold: threshold.label,
          });

          // Update last notified percentage
          await this.updateLastNotifiedPercentage(organizationId, threshold.percentage);

          // Only send one notification per run
          break;
        }
      }
    } catch (error) {
      // Non-fatal: log error but don't break the run
      this.logger.error({ err: error }, 'Failed to check usage notifications', {
        organizationId,
      });
    }
  }

  /**
   * Send notification via email (and optionally webhook)
   */
  private async sendNotification(context: UsageNotificationContext): Promise<void> {
    const { organizationId, threshold } = context;

    this.logger.info(
      {
        organizationId,
        threshold,
        tokensUsed: context.tokensUsed,
        tokenLimit: context.tokenLimit,
      },
      'Sending AI usage notification',
    );

    // Send email notification
    await this.sendEmailNotification(context);

    // Send webhook notification (if configured)
    await this.sendWebhookNotification(context);
  }

  /**
   * Send email notification to organization admins
   */
  private async sendEmailNotification(context: UsageNotificationContext): Promise<void> {
    const { organizationName, threshold } = context;

    const subject =
      threshold === '100%'
        ? `🚨 AI Usage Limit Reached - ${organizationName}`
        : `⚠️ AI Usage Alert (${threshold}) - ${organizationName}`;


    try {
      // TODO: Get organization admin emails from membership table
      // For now, this is a placeholder - actual implementation would:
      // 1. Query organization memberships for admin/finance roles
      // 2. Get user emails
      // 3. Send to all admins

      this.logger.info(
        {
          organizationId: context.organizationId,
          subject,
          threshold,
        },
        'Email notification prepared',
      );

      // await this.emailService.sendEmail({
      //   to: adminEmails,
      //   subject,
      //   html: message,
      // });
    } catch (error) {
      this.logger.error(
        { err: error, organizationId: context.organizationId },
        'Failed to send email notification',
      );
    }
  }

  /**
   * Send webhook notification (if webhook URL configured for organization)
   */
  private async sendWebhookNotification(context: UsageNotificationContext): Promise<void> {
    try {
      // TODO: Implement webhook delivery
      // 1. Check if organization has webhook URL configured
      // 2. Build webhook payload
      // 3. Send POST request with retry logic
      // 4. Log delivery status

      const payload = {
        event: 'ai.usage.threshold_reached',
        timestamp: new Date().toISOString(),
        organization_id: context.organizationId,
        data: {
          tokens_used: context.tokensUsed,
          token_limit: context.tokenLimit,
          percentage_used: context.percentageUsed,
          threshold: context.threshold,
          plan_name: context.planName,
          reset_date: context.resetDate.toISOString(),
        },
      };

      this.logger.info(
        {
          organizationId: context.organizationId,
          event: payload.event,
        },
        'Webhook notification payload prepared',
      );

      // await this.webhookService.send(organizationId, payload);
    } catch (error) {
      this.logger.error(
        { err: error, organizationId: context.organizationId },
        'Failed to send webhook notification',
      );
    }
  }

  /**
   * Get the last notified percentage for an organization
   * Uses organization metadata or Redis cache
   */
  private async getLastNotifiedPercentage(_organizationId: string): Promise<number> {
    // TODO: Implement persistent storage
    // For now, return 0 (will notify on first threshold crossing)
    // Production: Store in organization.metadata JSONB or Redis
    return 0;
  }

  /**
   * Update the last notified percentage
   */
  private async updateLastNotifiedPercentage(
    organizationId: string,
    percentage: number,
  ): Promise<void> {
    // TODO: Implement persistent storage
    // Production: Update organization.metadata or Redis
    this.logger.info(
      {
        organizationId,
        percentage,
      },
      'Updated last notified percentage',
    );
  }

  /**
   * Reset notification state (e.g., at start of new billing period)
   */
  async resetNotificationState(organizationId: string): Promise<void> {
    try {
      await this.updateLastNotifiedPercentage(organizationId, 0);
      this.logger.info(
        {
          organizationId,
        },
        'Reset notification state for new billing period',
      );
    } catch (error) {
      this.logger.error(
        { err: error, organizationId },
        'Failed to reset notification state',
      );
    }
  }
}
