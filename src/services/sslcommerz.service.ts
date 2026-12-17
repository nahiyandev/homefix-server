import { env } from "../config/env";

const SSLCOMMERZ_SANDBOX_INIT_URL =
  "https://sandbox.sslcommerz.com/gwprocess/v4/api.php";
const SSLCOMMERZ_SANDBOX_VALIDATE_URL =
  "https://sandbox.sslcommerz.com/validator/api/validationserverAPI.php";

const getStoreCredentials = (): { storeId: string; storePassword: string } => {
  const storeId = env.sslcommerzStoreId || process.env.SSLCOMMERZ_STORE_ID || "";
  const storePassword =
    env.sslcommerzStorePassword || process.env.SSLCOMMERZ_STORE_PASSWORD || "";

  if (!storeId || !storePassword) {
    throw new Error(
      "SSLCommerz sandbox credentials are not configured in server .env."
    );
  }

  return { storeId, storePassword };
};

export interface SslCommerzInitParams {
  transactionId: string;
  appointmentId: string;
  amount: number;
  productName: string;
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
}

interface SslCommerzInitResponse {
  status?: string;
  failedreason?: string;
  GatewayPageURL?: string;
}

export const initiateSslCommerzSession = async (
  params: SslCommerzInitParams
): Promise<{ gatewayUrl: string }> => {
  const { storeId, storePassword } = getStoreCredentials();

  const body = new URLSearchParams({
    store_id: storeId,
    store_passwd: storePassword,
    total_amount: String(params.amount),
    currency: "BDT",
    tran_id: params.transactionId,
    success_url: `${env.serverUrl}/api/payments/success?appointmentId=${encodeURIComponent(params.appointmentId)}`,
    fail_url: `${env.serverUrl}/api/payments/fail?appointmentId=${encodeURIComponent(params.appointmentId)}`,
    cancel_url: `${env.serverUrl}/api/payments/cancel?appointmentId=${encodeURIComponent(params.appointmentId)}`,
    ipn_url: `${env.serverUrl}/api/payments/ipn`,
    shipping_method: "NO",
    product_name: params.productName,
    product_category: "Healthcare",
    product_profile: "non-physical-goods",
    cus_name: params.customerName,
    cus_email: params.customerEmail,
    cus_add1: "Dhaka",
    cus_city: "Dhaka",
    cus_country: "Bangladesh",
    cus_phone: params.customerPhone || "01700000000",
    value_a: params.appointmentId,
  });

  const response = await fetch(SSLCOMMERZ_SANDBOX_INIT_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  const data = (await response.json().catch(() => null)) as
    | SslCommerzInitResponse
    | null;

  if (
    !response.ok ||
    !data ||
    data.status !== "SUCCESS" ||
    !data.GatewayPageURL
  ) {
    throw new Error(
      data?.failedreason || "Unable to initiate SSLCommerz payment session."
    );
  }

  return { gatewayUrl: data.GatewayPageURL };
};

interface SslCommerzValidationApiResponse {
  status?: string;
  tran_id?: string;
  val_id?: string;
  amount?: string | number;
  currency_amount?: string | number;
  card_type?: string;
}

export interface SslCommerzValidationResult {
  valid: boolean;
  status: string;
  tranId: string;
  amount: number;
}

export const validateSslCommerzPayment = async (
  valId: string
): Promise<SslCommerzValidationResult> => {
  const { storeId, storePassword } = getStoreCredentials();

  const url = `${SSLCOMMERZ_SANDBOX_VALIDATE_URL}?val_id=${encodeURIComponent(valId)}&store_id=${encodeURIComponent(storeId)}&store_passwd=${encodeURIComponent(storePassword)}&v=1&format=json`;

  const response = await fetch(url, { method: "GET" });
  const data = (await response.json().catch(() => null)) as
    | SslCommerzValidationApiResponse
    | null;

  if (!response.ok || !data) {
    return { valid: false, status: "INVALID", tranId: "", amount: 0 };
  }

  const status = typeof data.status === "string" ? data.status.toUpperCase() : "";
  const valid = status === "VALID" || status === "VALIDATED";
  const tranId = typeof data.tran_id === "string" ? data.tran_id.trim() : "";
  const amount = Number(data.amount ?? data.currency_amount ?? 0);

  return {
    valid,
    status,
    tranId,
    amount: Number.isFinite(amount) ? amount : 0,
  };
};
