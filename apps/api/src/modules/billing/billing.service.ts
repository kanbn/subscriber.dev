import { isDeepStrictEqual } from "node:util";
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from "@nestjs/common";

import type { dbClient } from "@subscriber.dev/db/client";
import type { WorkspaceBilling } from "@subscriber.dev/db/repository/billing.repo";
import type { BillingInterval, Plan } from "@subscriber.dev/shared";
import type { Stripe } from "@subscriber.dev/stripe";
import * as billingRepo from "@subscriber.dev/db/repository/billing.repo";
import { capacity } from "@subscriber.dev/db/repository/managedSending.repo";
import * as subscriberRepo from "@subscriber.dev/db/repository/subscriber.repo";
import * as workspaceRepo from "@subscriber.dev/db/repository/workspace.repo";
import {
  FREE_SENDS_PER_MONTH,
  paidPlanForSubscribers,
  parseLookupKey,
  planByKey,
  planForSubscribers,
  PLANS,
  priceLookupKey,
  yearlyPrice,
} from "@subscriber.dev/shared";
import { createStripeClient } from "@subscriber.dev/stripe";

import { track } from "../../posthog.js";

const FREE_PLAN = PLANS[0];
const ACTIVE_STATUSES = ["active", "trialing", "past_due"];

const startOfMonthUtc = (now = new Date()) =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));

const DAY_MS = 24 * 60 * 60 * 1000;
export const MOVE_UP_AFTER_MS = 3 * DAY_MS;

const nextPlan = (plan: Plan): Plan | null =>
  PLANS[PLANS.indexOf(plan) + 1] ?? null;

export const ceilingFor = (plan: Plan): number =>
  plan.monthly === 0
    ? plan.subscribers
    : (nextPlan(plan)?.subscribers ?? plan.subscribers);

export function moveUpTarget(
  plan: Plan,
  billed: number,
  overLimitSince: Date | null,
  now = new Date(),
): Plan | null {
  if (plan.monthly === 0 || billed <= plan.subscribers || !overLimitSince)
    return null;
  if (now.getTime() - overLimitSince.getTime() < MOVE_UP_AFTER_MS) return null;
  return nextPlan(plan);
}

export const renewalPlan = paidPlanForSubscribers;

const isEnded = (status: string) =>
  status === "canceled" || status === "incomplete_expired";

export const isStaleSubscription = (
  billing: Pick<WorkspaceBilling, "stripeSubscriptionId" | "status">,
  sub: Pick<Stripe.Subscription, "id" | "status">,
) =>
  !!billing.stripeSubscriptionId &&
  billing.stripeSubscriptionId !== sub.id &&
  (isEnded(sub.status) || ACTIVE_STATUSES.includes(billing.status ?? ""));

export const billingEnabled = () =>
  process.env.BILLING_ENABLED === "true" && !!process.env.STRIPE_SECRET_KEY;

export interface BroadcastPlanChange {
  action: "upgrade" | "confirm";
  plan: string | null;
  price: number | null;
  limit: number;
  interval: BillingInterval;
}

export function broadcastPlanChange(
  plan: Plan,
  audience: number,
  interval: BillingInterval,
): BroadcastPlanChange | null {
  if (audience <= plan.subscribers) return null;
  const blocked = audience > ceilingFor(plan);
  const target = blocked ? planForSubscribers(audience) : nextPlan(plan);

  return {
    action: blocked ? "upgrade" : "confirm",
    limit: plan.subscribers,
    plan: target?.key ?? null,
    price: target
      ? interval === "year"
        ? yearlyPrice(target)
        : target.monthly
      : null,
    interval,
  };
}

@Injectable()
export class BillingService {
  private readonly logger = new Logger(BillingService.name);

  isEnabled() {
    return billingEnabled();
  }

  requireEnabled() {
    if (!this.isEnabled())
      throw new NotFoundException(
        "Billing is only available on subscriber.dev cloud.",
      );
  }

  private stripe(): Stripe {
    this.requireEnabled();
    return createStripeClient();
  }

  private activePlan(billing: WorkspaceBilling | undefined) {
    const paid =
      billing?.stripeSubscriptionId &&
      ACTIVE_STATUSES.includes(billing.status ?? "")
        ? billing
        : null;
    return { paid, plan: (paid && planByKey(paid.plan)) || FREE_PLAN };
  }

  async billedCount(
    db: dbClient,
    workspaceId: number,
    periodStart: Date | null,
  ) {
    const [optedIn, emailed] = await Promise.all([
      this.countSubscribers(db, workspaceId),
      billingRepo.countDistinctEmailedSince(
        db,
        workspaceId,
        periodStart ?? startOfMonthUtc(),
      ),
    ]);
    return Math.max(optedIn, emailed);
  }

  async countSubscribers(db: dbClient, workspaceId: number) {
    const since = new Date();
    const counts = await Promise.all(
      (await billingRepo.listEnvironmentIds(db, workspaceId)).map(
        async (environmentId) => {
          const [all, optedOut] = await Promise.all([
            subscriberRepo.getSubscriberCounts(db, environmentId, since),
            subscriberRepo.getOptedOutCounts(db, environmentId, since),
          ]);
          return Math.max(0, all.total - optedOut.total);
        },
      ),
    );
    return counts.reduce((sum, n) => sum + n, 0);
  }

  async getBilling(db: dbClient, workspaceId: number) {
    this.requireEnabled();
    const { paid, plan } = this.activePlan(
      await billingRepo.getBillingForWorkspace(db, workspaceId),
    );
    const [subscribers, sendsThisMonth] = await Promise.all([
      this.billedCount(db, workspaceId, paid?.currentPeriodStart ?? null),
      billingRepo.countSendsSince(db, workspaceId, startOfMonthUtc()),
    ]);
    const atRenewal =
      paid && !paid.cancelAtPeriodEnd ? renewalPlan(subscribers) : plan;
    const movesUpOn =
      paid?.overLimitSince && subscribers > plan.subscribers && nextPlan(plan)
        ? new Date(paid.overLimitSince.getTime() + MOVE_UP_AFTER_MS)
        : null;

    return {
      enabled: this.isEnabled(),
      plan: plan.key,
      interval: paid?.interval ?? null,
      status: paid?.status ?? null,
      currentPeriodEnd: paid?.currentPeriodEnd?.toISOString() ?? null,
      cancelAtPeriodEnd: paid?.cancelAtPeriodEnd ?? false,
      usage: {
        subscribers,
        subscriberLimit: plan.subscribers,
        sendsThisMonth,
        sendLimit: plan.monthly === 0 ? FREE_SENDS_PER_MONTH : null,
      },
      overLimit: subscribers > plan.subscribers,
      ceiling: ceilingFor(plan),
      movesUpOn: movesUpOn?.toISOString() ?? null,
      planAtRenewal: !atRenewal
        ? "custom"
        : atRenewal.key === plan.key
          ? null
          : atRenewal.key,
    };
  }

  // Opening the dashboard card must never apply a prorated plan change.
  async createHostedBillingLink(
    db: dbClient,
    workspace: { id: number; publicId: string; name: string },
    user: { email: string },
  ) {
    const stripe = this.stripe();
    const existing = await billingRepo.getBillingForWorkspace(db, workspace.id);
    const returnUrl = `${this.appUrl()}/overview?workspacePublicId=${encodeURIComponent(workspace.publicId)}`;
    if (existing?.stripeSubscriptionId && !isEnded(existing.status ?? "")) {
      return {
        url: await this.portalUrl(stripe, existing.stripeCustomerId, returnUrl),
        kind: "portal" as const,
      };
    }

    const plan = paidPlanForSubscribers(
      await this.billedCount(db, workspace.id, null),
    );
    if (!plan)
      throw new BadRequestException(
        "Contact sales@subscriber.dev for a custom plan.",
      );
    return this.startCheckout(
      db,
      stripe,
      workspace,
      user,
      plan,
      "month",
      returnUrl,
    );
  }

  async createCheckoutLink(
    db: dbClient,
    workspace: { id: number; publicId: string; name: string },
    user: { email: string },
    planKey: string,
    interval: BillingInterval,
  ): Promise<{ url: string; kind: "checkout" | "changed" | "portal" }> {
    const stripe = this.stripe();
    const plan = planByKey(planKey);
    if (!plan || plan.monthly === 0)
      throw new BadRequestException(`${planKey} isn't a paid plan.`);

    const existing = await billingRepo.getBillingForWorkspace(db, workspace.id);
    if (
      interval === "year" &&
      this.activePlan(existing).paid?.interval !== "year"
    )
      throw new BadRequestException("New subscriptions are billed monthly.");

    if (
      existing?.stripeSubscriptionId &&
      ACTIVE_STATUSES.includes(existing.status ?? "")
    ) {
      await this.changePlan(stripe, existing, plan, interval, "always_invoice");
      return {
        url: `${this.appUrl()}/billing?status=changed`,
        kind: "changed",
      };
    }

    return this.startCheckout(db, stripe, workspace, user, plan, interval);
  }

  private async startCheckout(
    db: dbClient,
    stripe: Stripe,
    workspace: { id: number; publicId: string; name: string },
    user: { email: string },
    plan: Plan,
    interval: BillingInterval,
    returnUrl?: string,
  ) {
    const link = await billingRepo.tryCheckout(db, workspace.id, async (tx) => {
      const existing = await billingRepo.getBillingForWorkspace(
        tx,
        workspace.id,
      );
      const customerId =
        existing?.stripeCustomerId ??
        (
          await stripe.customers.create(
            {
              email: user.email,
              name: workspace.name,
              metadata: { workspaceId: workspace.publicId },
            },
            { idempotencyKey: `workspace-customer-${workspace.publicId}` },
          )
        ).id;
      if (!existing)
        await billingRepo.upsertBilling(tx, workspace.id, {
          stripeCustomerId: customerId,
        });

      const lookupKey = priceLookupKey(plan.key, interval);
      const { data: prices } = await stripe.prices.list({
        lookup_keys: [lookupKey],
        active: true,
      });
      const price = prices[0];
      if (!price)
        throw new ServiceUnavailableException(
          `No Stripe price with lookup key ${lookupKey}.`,
        );

      if (existing) {
        // Close prior checkout links before checking Stripe. A checkout may
        // have completed before its webhook updated the workspace.
        for await (const session of stripe.checkout.sessions.list({
          customer: customerId,
          status: "open",
        })) {
          if (session.mode === "subscription")
            await stripe.checkout.sessions.expire(session.id);
        }
        for await (const sub of stripe.subscriptions.list({
          customer: customerId,
          status: "all",
        })) {
          if (!isEnded(sub.status)) {
            if (!returnUrl)
              throw new ConflictException(
                "Subscription already exists. Refresh billing before retrying.",
              );
            return {
              url: await this.portalUrl(stripe, customerId, returnUrl),
              kind: "portal" as const,
            };
          }
        }
      }

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        customer: customerId,
        line_items: [{ price: price.id, quantity: 1 }],
        subscription_data: {
          metadata: { workspaceId: workspace.publicId },
          billing_mode: { type: "flexible" },
        },
        allow_promotion_codes: true,
        billing_address_collection: "required",
        tax_id_collection: { enabled: true },
        customer_update: { address: "auto", name: "auto" },
        success_url: returnUrl ?? `${this.appUrl()}/billing?status=success`,
        cancel_url: returnUrl ?? `${this.appUrl()}/billing?status=cancelled`,
      });
      if (!session.url)
        throw new ServiceUnavailableException("Stripe didn't return a URL.");
      return { url: session.url, kind: "checkout" as const };
    });
    if (!link) throw new ConflictException("Checkout is already in progress.");
    return link;
  }

  async createPortalLink(db: dbClient, workspaceId: number) {
    const stripe = this.stripe();
    const billing = await billingRepo.getBillingForWorkspace(db, workspaceId);
    if (!billing)
      throw new BadRequestException(
        "This workspace has no billing account yet. Start a plan first.",
      );
    return {
      url: await this.portalUrl(stripe, billing.stripeCustomerId),
      kind: "portal" as const,
    };
  }

  async handleWebhook(db: dbClient, rawBody: Buffer, signature: string) {
    const stripe = this.stripe();
    const secret = process.env.STRIPE_BILLING_WEBHOOK_SECRET;
    if (!secret)
      throw new ServiceUnavailableException(
        "STRIPE_BILLING_WEBHOOK_SECRET isn't set.",
      );
    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(rawBody, signature, secret);
    } catch {
      throw new BadRequestException("Invalid Stripe signature.");
    }

    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated":
      case "customer.subscription.deleted":
        await this.syncSubscription(
          db,
          await stripe.subscriptions.retrieve(event.data.object.id),
        );
        break;
      case "invoice.upcoming":
        await this.adjustAtRenewal(db, stripe, event.data.object);
        break;
    }
    return { received: true };
  }

  private async syncSubscription(db: dbClient, sub: Stripe.Subscription) {
    const customerId =
      typeof sub.customer === "string" ? sub.customer : sub.customer.id;
    const billing = await billingRepo.getBillingByCustomerId(db, customerId);
    if (!billing) {
      this.logger.warn(`No workspace for Stripe customer ${customerId}`);
      return;
    }
    if (isStaleSubscription(billing, sub)) {
      this.logger.warn(
        `Ignoring ${sub.status} subscription ${sub.id} for workspace ${billing.workspaceId}, current is ${billing.stripeSubscriptionId}`,
      );
      return;
    }
    const item = sub.items.data[0];
    const parsed = parseLookupKey(item?.price.lookup_key);
    const ended = isEnded(sub.status);
    await billingRepo.upsertBilling(db, billing.workspaceId, {
      stripeCustomerId: customerId,
      stripeSubscriptionId: ended ? null : sub.id,
      plan: ended ? FREE_PLAN.key : (parsed?.plan.key ?? billing.plan),
      interval: ended ? null : (parsed?.interval ?? null),
      status: sub.status,
      currentPeriodStart: item
        ? new Date(item.current_period_start * 1000)
        : null,
      currentPeriodEnd: sub.cancel_at
        ? new Date(sub.cancel_at * 1000)
        : item
          ? new Date(item.current_period_end * 1000)
          : null,
      cancelAtPeriodEnd: sub.cancel_at_period_end || sub.cancel_at !== null,
    });
    const wasActive = ACTIVE_STATUSES.includes(billing.status ?? "");
    const isActive = ACTIVE_STATUSES.includes(sub.status);
    if (wasActive !== isActive)
      track(
        isActive ? "subscription_started" : "subscription_ended",
        {
          via: "stripe",
          userId: await workspaceRepo.getOwner(db, billing.workspaceId),
          workspaceId: billing.workspaceId,
        },
        { plan: parsed?.plan.key, interval: parsed?.interval },
      );
  }

  private async adjustAtRenewal(
    db: dbClient,
    stripe: Stripe,
    invoice: Stripe.Invoice,
  ) {
    const customerId =
      typeof invoice.customer === "string"
        ? invoice.customer
        : invoice.customer?.id;
    if (!customerId) return;
    const billing = await billingRepo.getBillingByCustomerId(db, customerId);
    if (!billing?.stripeSubscriptionId) return;

    const target = renewalPlan(
      await this.countSubscribers(db, billing.workspaceId),
    );
    if (!target) {
      this.logger.warn(
        `Workspace ${billing.workspaceId} is past the largest plan`,
      );
      return;
    }

    const sub = await stripe.subscriptions.retrieve(
      billing.stripeSubscriptionId,
    );
    const item = sub.items.data[0];
    const current = parseLookupKey(item?.price.lookup_key);
    if (!item || !current || current.plan.key === target.key) return;

    const { data: prices } = await stripe.prices.list({
      lookup_keys: [priceLookupKey(target.key, current.interval)],
      active: true,
    });
    const price = prices[0];
    if (!price) return;
    await stripe.subscriptions.update(sub.id, {
      items: [{ id: item.id, price: price.id }],
      proration_behavior: "none",
    });
    this.logger.log(
      `Workspace ${billing.workspaceId}: ${current.plan.key} → ${target.key} at renewal`,
    );
  }

  private async changePlan(
    stripe: Stripe,
    billing: WorkspaceBilling,
    plan: Plan,
    interval: BillingInterval,
    prorationBehavior: "always_invoice" | "create_prorations",
  ) {
    if (!billing.stripeSubscriptionId)
      throw new BadRequestException("No subscription to change.");
    const sub = await stripe.subscriptions.retrieve(
      billing.stripeSubscriptionId,
    );
    const item = sub.items.data[0];
    const current = parseLookupKey(item?.price.lookup_key);
    if (!item) throw new BadRequestException("Subscription has no plan.");
    if (current?.plan.key === plan.key && current.interval === interval)
      throw new BadRequestException(`Already on ${plan.key} (${interval}ly).`);

    const lookupKey = priceLookupKey(plan.key, interval);
    const { data: prices } = await stripe.prices.list({
      lookup_keys: [lookupKey],
      active: true,
    });
    const price = prices[0];
    if (!price)
      throw new ServiceUnavailableException(
        `No Stripe price with lookup key ${lookupKey}.`,
      );
    await stripe.subscriptions.update(sub.id, {
      items: [{ id: item.id, price: price.id }],
      proration_behavior: prorationBehavior,
    });
  }

  async enforcePaidPlans(db: dbClient, now = new Date()) {
    if (!this.isEnabled()) return;
    const stripe = this.stripe();
    for (const billing of await billingRepo.listPaidBilling(db)) {
      const { paid, plan } = this.activePlan(billing);
      if (!paid || paid.cancelAtPeriodEnd || plan.monthly === 0) continue;
      const billed = await this.billedCount(
        db,
        paid.workspaceId,
        paid.currentPeriodStart,
      );

      if (billed <= plan.subscribers) {
        if (paid.overLimitSince)
          await billingRepo.setOverLimitSince(db, paid.workspaceId, null);
        continue;
      }
      if (!paid.overLimitSince) {
        await billingRepo.setOverLimitSince(db, paid.workspaceId, now);
        continue;
      }
      const target = moveUpTarget(plan, billed, paid.overLimitSince, now);
      if (!target) {
        if (!nextPlan(plan))
          this.logger.warn(
            `Workspace ${paid.workspaceId} is past the largest plan`,
          );
        continue;
      }
      const interval = paid.interval ?? "month";
      await this.changePlan(
        stripe,
        paid,
        target,
        interval,
        interval === "year" ? "always_invoice" : "create_prorations",
      );
      await billingRepo.setOverLimitSince(db, paid.workspaceId, null);
      this.logger.log(
        `Workspace ${paid.workspaceId}: ${plan.key} → ${target.key} after 3 days over`,
      );
    }
  }

  async showsPoweredBy(db: dbClient, environmentId: number) {
    if (!this.isEnabled()) return true;
    const environment = await billingRepo.getEnvironmentById(db, environmentId);
    if (!environment) return true;
    const { paid } = this.activePlan(
      await billingRepo.getBillingForWorkspace(db, environment.workspaceId),
    );
    return (
      !paid ||
      (await workspaceRepo.getPoweredByForEnvironment(db, environmentId))
    );
  }

  async skipSendReason(
    db: dbClient,
    environmentId: number,
    subscriberId: number,
    now = new Date(),
  ): Promise<string | null> {
    if (!this.isEnabled()) return null;
    const environment = await billingRepo.getEnvironmentById(db, environmentId);
    if (!environment) return null;
    const { plan } = this.activePlan(
      await billingRepo.getBillingForWorkspace(db, environment.workspaceId),
    );
    const n = (value: number) => value.toLocaleString("en-US");
    if (plan.monthly === 0) {
      const sent = await billingRepo.countSendsSince(
        db,
        environment.workspaceId,
        startOfMonthUtc(now),
      );
      if (sent >= FREE_SENDS_PER_MONTH)
        return `Not sent: the free plan's ${n(FREE_SENDS_PER_MONTH)} sends this month are used up. Upgrade to keep sending.`;
    }
    const position = await billingRepo.subscriberPosition(
      db,
      environment.workspaceId,
      subscriberId,
    );
    if (position <= ceilingFor(plan)) return null;
    return plan.monthly === 0
      ? `Not sent: over the free plan's ${n(plan.subscribers)} subscribers. Upgrade to send to new subscribers.`
      : `Not sent: more than one plan past ${plan.key}'s ${n(plan.subscribers)} subscribers. Upgrade to send to new subscribers.`;
  }

  async broadcastPreflight(
    db: dbClient,
    environmentId: number,
    audience: number,
  ) {
    const available = await capacity(db, environmentId);
    if (!this.isEnabled())
      return { planChange: null, remainingSends: available };
    const environment = await billingRepo.getEnvironmentById(db, environmentId);
    if (!environment) throw new NotFoundException("Environment not found");
    const { plan, paid } = this.activePlan(
      await billingRepo.getBillingForWorkspace(db, environment.workspaceId),
    );
    const remainingSends =
      plan.monthly === 0
        ? Math.max(
            0,
            FREE_SENDS_PER_MONTH -
              (await billingRepo.countSendsSince(
                db,
                environment.workspaceId,
                startOfMonthUtc(),
              )),
          )
        : null;
    return {
      remainingSends:
        available === null
          ? remainingSends
          : Math.min(available, remainingSends ?? available),
      planChange: broadcastPlanChange(
        plan,
        audience,
        paid?.interval === "year" ? "year" : "month",
      ),
    };
  }

  async checkBroadcast(
    db: dbClient,
    environmentId: number,
    audience: number,
    allowOverPlan: boolean,
    expected?: BroadcastPlanChange | null,
  ) {
    const { planChange: change, remainingSends } =
      await this.broadcastPreflight(db, environmentId, audience);
    if (remainingSends !== null && audience > remainingSends)
      throw new ConflictException(
        `Only ${remainingSends.toLocaleString("en-US")} sends remain this month. Reduce the audience or contact support before sending.`,
      );
    if (expected !== undefined && !isDeepStrictEqual(change, expected))
      throw new ConflictException(
        "Plan requirements changed. Review the broadcast again.",
      );
    if (!change) return;
    const n = audience.toLocaleString("en-US");
    if (change.action === "upgrade")
      throw new ConflictException(
        change.plan
          ? `This broadcast reaches ${n} subscribers. Upgrade first: subscriber billing upgrade ${change.plan}.`
          : `This broadcast reaches ${n} subscribers, above the largest plan. Reduce the audience or contact support.`,
      );
    if (!allowOverPlan)
      throw new ConflictException(
        `This broadcast reaches ${n} subscribers, over your limit of ${change.limit.toLocaleString("en-US")}. Staying over the limit for 3 days moves you to ${change.plan} ($${change.price}/${change.interval}). Confirm with allowOverPlan: true.`,
      );
  }

  private async portalUrl(
    stripe: Stripe,
    customerId: string,
    returnUrl = `${this.appUrl()}/billing?status=portal`,
  ) {
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: returnUrl,
    });
    return session.url;
  }

  private appUrl() {
    return (
      process.env.NEXT_PUBLIC_BASE_URL ?? "https://subscriber.dev"
    ).replace(/\/$/, "");
  }
}
