import { SubscriptionType } from "@prisma/client";
import { TRPCError } from "@trpc/server";
import Stripe from "stripe";
import z from "zod";

import { db } from "@ebox/db";
import { kv } from "@ebox/redis-client";

export type SubscriptionData = {
  subscriptionId: string;
  status:
    | "active"
    | "canceled"
    | "past_due"
    | "unpaid"
    | "incomplete"
    | "incomplete_expired"
    | "trialing"
    | "paused"
    | "none";
  priceIds: string[];
  currentPeriodEnd: number;
  currentPeriodStart: number;
  cancelAtPeriodEnd: boolean;
  schedule?: {
    scheduleId: string;
    startDate: number;
    endDate: number;
    items: {
      price: string;
    }[];
  };
};

export const subscriptionDataSchema = z.object({
  subscriptionId: z.string(),
  status: z.enum([
    "active",
    "canceled",
    "past_due",
    "unpaid",
    "incomplete",
    "incomplete_expired",
    "trialing",
    "paused",
    "none",
  ]),
  priceIds: z.array(z.string()),
  currentPeriodEnd: z.number(),
  currentPeriodStart: z.number(),
  cancelAtPeriodEnd: z.boolean(),
  schedule: z.optional(
    z.object({
      scheduleId: z.string(),
      startDate: z.number(),
      endDate: z.number(),
      items: z.array(
        z.object({
          price: z.string(),
        }),
      ),
    }),
  ),
});

/**
 * Per-tier limits that do NOT vary by billing interval (monthly vs. yearly) —
 * the single source of truth for these values. If one ever changes, update it here.
 *
 * `maxPackageHolding` is a per-package duration and `locationLimit` is a cap on
 * saved favorites; neither accrues over the billing period, so they're identical
 * whether the plan is billed monthly or yearly.
 *
 * Package allowance is intentionally NOT here — it DOES scale with the billing
 * interval; see MONTHLY_PACKAGE_ALLOWANCE / getPackageAllowance below.
 */
export const SUBSCRIPTION_LIMITS: Record<
  SubscriptionType,
  {
    /** Max days a package can be held before overdue holding fees are metered. */
    maxPackageHolding: number;
    /** Max saved favorite locations (Infinity = unlimited). */
    locationLimit: number;
  }
> = {
  BASIC: { maxPackageHolding: 2, locationLimit: 3 },
  BASIC_PLUS: { maxPackageHolding: 5, locationLimit: 25 },
  PREMIUM: { maxPackageHolding: 7, locationLimit: 75 },
  BUSINESS_PRO: { maxPackageHolding: 10, locationLimit: Infinity },
};

/**
 * Base MONTHLY package allowance per tier — packages included per billing period.
 *
 * This is a per-period quota, so it scales with the interval: usage is measured
 * over the whole billing period, and a yearly plan's period is a full year, so the
 * yearly allowance pools 12x the monthly figure. Use getPackageAllowance() to get
 * the effective value for a given interval.
 *
 * Display only: it feeds the usage card. Overage on the `package_allowance` meter
 * is billed by Stripe from the price config, never calculated in-app — so this
 * mirrors Stripe and must be kept in sync with each price's included quantity.
 */
const MONTHLY_PACKAGE_ALLOWANCE: Record<SubscriptionType, number> = {
  BASIC: 5,
  BASIC_PLUS: 20,
  PREMIUM: 50,
  BUSINESS_PRO: 200,
};

/**
 * Effective package allowance for the current billing period.
 * Yearly plans pool the monthly allowance across the whole year (monthly x 12).
 */
export function getPackageAllowance(
  subscriptionTier: SubscriptionType,
  isYearly: boolean,
): number {
  return MONTHLY_PACKAGE_ALLOWANCE[subscriptionTier] * (isYearly ? 12 : 1);
}

/**
 *
 * @param priceIds - The multiple price IDs that are associated with a subscription plan
 * @returns The Subscription Type of the price IDs
 */
export async function priceIdsToPlan(
  priceIds: string[],
): Promise<{ subscriptionType: SubscriptionType; isYearly: boolean } | null> {
  if (priceIds.length !== 3) {
    console.error("User must have 3 price IDs to determine subscription tier");
    return null;
  }

  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

  try {
    // Fetch all three prices from Stripe
    const pricePromises = priceIds.map((priceId) =>
      stripe.prices.retrieve(priceId, { expand: ["product"] }),
    );

    const prices = await Promise.all(pricePromises);

    // Validate that all prices exist
    if (prices.length !== 3) {
      console.error("Could not fetch all three prices from Stripe");
      return null;
    }

    // Extract subscription types from lookup keys
    const subscriptionTypes = prices.map((price) => {
      const lookupKey = price.lookup_key;
      if (!lookupKey) {
        console.error("Price missing lookup key");
        return null;
      }

      let baseType: string;

      // remove _allowance or _overdue_holding from lookup key
      if (lookupKey.endsWith("_allowance")) {
        baseType = lookupKey.replace("_allowance", "");
      } else if (lookupKey.endsWith("_overdue_holding")) {
        baseType = lookupKey.replace("_overdue_holding", "");
      } else {
        // Assume it's the base subscription type
        baseType = lookupKey;
      }

      // remove _yearly from lookup key
      let isYearly = false;
      if (baseType.endsWith("_yearly")) {
        baseType = baseType.replace("_yearly", "");
        isYearly = true;
      }

      return { subscriptionType: baseType.toUpperCase(), isYearly };
    });

    // Check if any extraction failed
    if (subscriptionTypes.some((type) => type === null)) {
      console.error(
        "Failed to extract subscription type from one or more lookup keys",
      );
      return null;
    }

    // Validate that all three prices have the same subscription type
    const firstType = subscriptionTypes[0];
    const allSameType = subscriptionTypes.every(
      (type) =>
        type?.subscriptionType === firstType?.subscriptionType &&
        type?.isYearly === firstType?.isYearly,
    );

    if (!allSameType) {
      console.error(
        "Subscription type is not the same across all three price lookup keys",
      );
      return null;
    }

    const subscriptionTypeMap: Record<string, SubscriptionType> = {
      BASIC: SubscriptionType.BASIC,
      BASIC_PLUS: SubscriptionType.BASIC_PLUS,
      PREMIUM: SubscriptionType.PREMIUM,
      BUSINESS_PRO: SubscriptionType.BUSINESS_PRO,
    };

    const subscriptionType = subscriptionTypeMap[firstType!.subscriptionType];

    if (!subscriptionType) {
      console.error(`Unknown subscription type: ${firstType}`);
      return null;
    }

    return { subscriptionType, isYearly: firstType!.isYearly };
  } catch (error) {
    console.error("Error fetching prices from Stripe:", error);
    return null;
  }
}

/**
 * Get user's current subscription tier from KV store
 */
async function getUserSubscriptionTier(stripeCustomerId: string) {
  const subscriptionDataKv = await kv.get(
    `stripe:customer:${stripeCustomerId}`,
  );

  const parsedSubData = subscriptionDataSchema.safeParse(subscriptionDataKv);

  if (!parsedSubData.success) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "No subscription data found for user",
    });
  }

  const subscriptionData = parsedSubData.data;
  if (!subscriptionData || !subscriptionData.priceIds) {
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "No subscription data found for user",
    });
  }

  const subscriptionTier = await priceIdsToPlan(subscriptionData.priceIds);

  if (!subscriptionTier) {
    // Unable to determine tier
    throw new TRPCError({
      code: "PRECONDITION_FAILED",
      message: "No subscription data found for user",
    });
  }

  return subscriptionTier.subscriptionType;
}

/**
 * Check if user can add more favorite locations
 * @param currentFavoriteCount - The current number of favorite locations
 * @param subscriptionTier - The subscription tier of the user
 * @returns An object with the following properties:
 * - canAdd: boolean - Whether the user can add more favorite locations
 * - limit: number - The maximum number of favorite locations the user can have
 * - remaining: number - The number of favorite locations the user can add
 */
export async function canUserAddMoreFavorites(
  currentFavoriteCount: number,
  stripeCustomerId: string,
) {
  const tier = await getUserSubscriptionTier(stripeCustomerId);

  if (!tier) {
    return {
      canAdd: false,
      limit: 0,
      remaining: 0,
    };
  }
  const limit = getLocationLimit(tier);

  const remaining = limit - currentFavoriteCount;

  return {
    canAdd: remaining > 0,
    limit,
    remaining,
  };
}

export function getLocationLimit(subscriptionTier: SubscriptionType): number {
  return SUBSCRIPTION_LIMITS[subscriptionTier]?.locationLimit ?? 0;
}

/**
 * Check if there's a scheduled plan change
 */
export function hasScheduledChange(
  subscriptionData: SubscriptionData,
): boolean {
  return !!subscriptionData.schedule;
}

/**
 * Get the scheduled plan information
 */
export async function getScheduledPlanInfo(subscriptionData: SubscriptionData) {
  if (!subscriptionData.schedule) {
    return null;
  }

  const scheduledPriceIds = subscriptionData.schedule.items.map(
    (item) => item.price,
  );
  const scheduledPlan = await priceIdsToPlan(scheduledPriceIds);

  if (!scheduledPlan) {
    return null;
  }
  return {
    plan: scheduledPlan,
    startDate: subscriptionData.schedule.startDate,
    endDate: subscriptionData.schedule.endDate,
    priceIds: scheduledPriceIds,
  };
}

/**
 * Determine if the scheduled change is an upgrade or downgrade
 */
export function getScheduledChangeType(
  currentPlan: SubscriptionType,
  scheduledPlan: SubscriptionType,
): "upgrade" | "downgrade" | "none" {
  const planHierarchy = {
    [SubscriptionType.BASIC]: 1,
    [SubscriptionType.BASIC_PLUS]: 2,
    [SubscriptionType.PREMIUM]: 3,
    [SubscriptionType.BUSINESS_PRO]: 4,
  };

  const currentLevel = planHierarchy[currentPlan];
  const scheduledLevel = planHierarchy[scheduledPlan];

  if (scheduledLevel > currentLevel) return "upgrade";
  if (scheduledLevel < currentLevel) return "downgrade";
  return "none";
}

/**
 * Check if user has a valid subscription (status: "active" or "past_due")
 * Valid even if cancelAtPeriodEnd=true, as long as still in billing period
 */
export async function hasValidSubscription(stripeCustomerId: string) {
  const subscriptionDataKv = await kv.get(
    `stripe:customer:${stripeCustomerId}`,
  );

  const parsedSubData = subscriptionDataSchema.safeParse(subscriptionDataKv);

  if (!parsedSubData.success) {
    return false;
  }

  const subscriptionData = parsedSubData.data;

  // past_due keeps access while Stripe retries the failed payment.
  return (
    subscriptionData.status === "active" ||
    subscriptionData.status === "past_due"
  );
}

/**
 * Persist the resolved subscription tier onto the local CustomerAccount row(s)
 * keyed by Stripe customer id.
 *
 * This is a best-effort side effect of `syncCustomerData` that keeps the
 * authoritative `CustomerAccount.subscription` column in sync with Stripe so
 * read paths (e.g. the admin Customers table) don't have to hit Stripe/KV.
 *
 * - Uses `updateMany` because `stripeCustomerId` is not a guaranteed-unique
 *   key; a Stripe customer with no local CustomerAccount is a harmless no-op
 *   (zero rows matched) rather than an error.
 * - Never throws: a DB failure must not break the Stripe webhook. Errors are
 *   logged and swallowed, matching the write-only KV posture of the caller.
 */
async function persistSubscriptionTier(
  customerId: string,
  subscription: SubscriptionType,
) {
  try {
    await db.customerAccount.updateMany({
      where: { stripeCustomerId: customerId },
      data: { subscription },
    });
  } catch (error) {
    console.error(
      `Failed to persist subscription tier "${subscription}" for Stripe customer ${customerId}:`,
      error,
    );
  }
}

// Used in webhook
export async function syncCustomerData(customerId: string) {
  const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!);

  const subscriptions = await stripe.subscriptions.list({
    customer: customerId,
    limit: 1,
    status: "all",
    expand: ["data.default_payment_method"],
  });

  if (subscriptions.data.length === 0) {
    const subData = { status: "none" };
    await kv.set(`stripe:customer:${customerId}`, subData);
    // No Stripe subscription => customer is on the free/BASIC tier.
    await persistSubscriptionTier(customerId, SubscriptionType.BASIC);
    return subData;
  }

  const subscription = subscriptions.data[0];

  if (!subscription) {
    throw new Error(`No subscriptions found`);
  }

  const subData: SubscriptionData = {
    subscriptionId: subscription.id,
    status: subscription.status,
    priceIds: subscription.items.data.map((item) => item.price.id),
    currentPeriodEnd: subscription.items.data[0]?.current_period_end!,
    currentPeriodStart: subscription.items.data[0]?.current_period_start!,
    cancelAtPeriodEnd: subscription.cancel_at_period_end,
  };

  if (subscription.schedule && typeof subscription.schedule === "string") {
    const schedule = await stripe.subscriptionSchedules.retrieve(
      subscription.schedule,
    );

    const currentTime = Math.floor(Date.now() / 1000);
    // Get the next phase that hasn't started yet
    const upcomingPhase = schedule.phases.find(
      (phase) => phase.start_date > currentTime,
    );

    if (upcomingPhase) {
      console.log("Found upcoming scheduled phase:", {
        scheduleId: schedule.id,
        startDate: upcomingPhase.start_date,
        itemCount: upcomingPhase.items.length,
      });

      subData.schedule = {
        scheduleId: schedule.id,
        startDate: upcomingPhase.start_date,
        endDate: upcomingPhase.end_date ?? 0, // Default to 0 if no end date
        items: upcomingPhase.items.map((item) => ({
          price: typeof item.price === "string" ? item.price : item.price.id,
        })),
      };
    } else {
      console.log(
        "No upcoming scheduled phase found for schedule:",
        schedule.id,
      );
    }
  }

  await kv.set(`stripe:customer:${customerId}`, subData);

  // Persist the authoritative tier to the DB, mirroring how client-web's
  // `getCurrentPlan` resolves it: derive purely from the subscription's price
  // IDs via `priceIdsToPlan` (status is not consulted). If the tier can't be
  // determined (e.g. not exactly 3 price IDs => `priceIdsToPlan` returns null),
  // fall back to BASIC so the webhook never crashes.
  const plan = await priceIdsToPlan(subData.priceIds);
  await persistSubscriptionTier(
    customerId,
    plan?.subscriptionType ?? SubscriptionType.BASIC,
  );

  return subData;
}

export async function getStripeCustomerId(userId: string) {
  const user = await db.customerAccount.findUniqueOrThrow({
    where: {
      id: userId,
    },
  });
  return user.stripeCustomerId;
}
