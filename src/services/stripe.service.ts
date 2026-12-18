import Stripe from "stripe";
import { env } from "../config/env";

let cachedStripeClient: Stripe | null = null;
let cachedStripeKey = "";

const getStripeSecretKey = (): string => {
  const key = (process.env.STRIPE_SECRET_KEY || env.stripeSecretKey || "").trim();

  if (!key) {
    throw new Error(
      "Stripe test secret key (STRIPE_SECRET_KEY) is not configured in server .env."
    );
  }

  if (key.startsWith("sk_live_")) {
    throw new Error(
      "Live Stripe keys are not allowed in SafeCare. Configure a Stripe TEST key (sk_test_...)."
    );
  }

  return key;
};

const getStripeClient = (): Stripe => {
  const key = getStripeSecretKey();
  if (!cachedStripeClient || cachedStripeKey !== key) {
    cachedStripeClient = new Stripe(key);
    cachedStripeKey = key;
  }
  return cachedStripeClient;
};

export interface StripeInitParams {
  transactionId: string;
  appointmentId: string;
  amount: number;
  productName: string;
  customerName: string;
  customerEmail: string;
}

export const initiateStripeCheckoutSession = async (
  params: StripeInitParams
): Promise<{ gatewayUrl: string; sessionId: string }> => {
  const stripe = getStripeClient();
  const unitAmount = Math.round(params.amount * 100);

  if (!Number.isFinite(unitAmount) || unitAmount <= 0) {
    throw new Error("Invalid consultation amount for Stripe Checkout.");
  }

  const session = await stripe.checkout.sessions.create({
    mode: "payment",
    client_reference_id: params.transactionId,
    customer_email: params.customerEmail,
    line_items: [
      {
        price_data: {
          currency: "bdt",
          unit_amount: unitAmount,
          product_data: {
            name: params.productName,
            description: `Consultation booking for ${params.customerName}`,
          },
        },
        quantity: 1,
      },
    ],
    metadata: {
      appointmentId: params.appointmentId,
      transactionId: params.transactionId,
    },
    success_url: `${env.clientUrl}/payment/success?appointmentId=${encodeURIComponent(params.appointmentId)}&session_id={CHECKOUT_SESSION_ID}`,
    cancel_url: `${env.clientUrl}/payment/cancel?appointmentId=${encodeURIComponent(params.appointmentId)}`,
  });

  if (!session.url) {
    throw new Error("Stripe Checkout session did not return a redirect URL.");
  }

  return {
    gatewayUrl: session.url,
    sessionId: session.id,
  };
};

export const constructStripeWebhookEvent = (
  rawBody: Buffer,
  signature: string
): Stripe.Event => {
  const webhookSecret = (
    process.env.STRIPE_WEBHOOK_SECRET ||
    env.stripeWebhookSecret ||
    ""
  ).trim();

  if (!webhookSecret) {
    throw new Error(
      "Stripe webhook secret (STRIPE_WEBHOOK_SECRET) is not configured in server .env."
    );
  }

  return Stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
};
