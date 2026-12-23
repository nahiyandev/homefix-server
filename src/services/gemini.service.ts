import { env } from "../config/env";
import { Category } from "../models/category.model";
import type { RoleScopedAccountContext } from "./ai-data-intent.service";

export class AiUnavailableError extends Error {
  constructor(
    message = "AI assistant is unavailable right now. Please try again later."
  ) {
    super(message);
    this.name = "AiUnavailableError";
  }
}

const getGeminiApiKeyLazy = (): string => {
  const key = (process.env.GEMINI_API_KEY ?? env.geminiApiKey ?? "").trim();
  if (!key) {
    throw new AiUnavailableError(
      "AI assistant is unavailable right now. Please try again later."
    );
  }
  return key;
};

export const FIXED_SERVICE_DISCLAIMER =
  "This assistant provides general home maintenance guidance only. Always book a verified HomeFix provider for technical repairs.";

const getActiveCategoriesFromDb = async (): Promise<string[]> => {
  try {
    const categories = await Category.find({}).sort({ name: 1 }).select("name");
    return categories
      .map((item) => item.name.trim())
      .filter((name) => name.length > 0);
  } catch {
    return [];
  }
};

export interface ChatHistoryItem {
  role: "user" | "assistant";
  content: string;
}

export interface StructuredServiceReply {
  isEmergency: boolean;
  urgentWarning?: string;
  summary: string;
  accountDetails?: string[];
  possibleAreas: string[];
  selfCare: string[];
  warningSigns: string[];
  suggestedSpecialties: string[];
  disclaimer: string;
}

const EMERGENCY_PATTERNS: RegExp[] = [
  /\bgas\s*leak\b/i,
  /\bsmell\s*gas\b/i,
  /\belectrical\s*fire\b/i,
  /\bsparks?\s*(from|in)\b/i,
  /\bburning\s*smell\b/i,
  /\bshort\s*circuit\b/i,
  /\bburst\s*pipe\b/i,
  /\bflooding\b/i,
  /\bwater\s*flood\b/i,
];

const hasEmergencySignal = (message: string): boolean => {
  return EMERGENCY_PATTERNS.some((pattern) => pattern.test(message));
};

const buildSystemInstruction = (
  categories: string[],
  hasAccountIntent: boolean
): string => {
  const catRule =
    categories.length > 0
      ? `5. Suggest 1 to 3 relevant service categories ONLY from this exact list currently available on HomeFix: ${categories.join(", ")}.`
      : `5. Suggest 1 to 3 relevant home service categories (Cleaning, Electrical, Plumbing, AC Repair, Painting).`;

  const catSchemaNote =
    categories.length > 0
      ? `string[] (1 to 3 items from: ${categories.join(", ")})`
      : `string[] (1 to 3 relevant home service categories)`;

  const accountRule = hasAccountIntent
    ? `7. DB-GROUNDED ACCOUNT RULE: The user is asking about bookings, payments, or earnings. Answer accurately in the user's language (Bangla or English) using ONLY the facts in [VERIFIED_ACCOUNT_CONTEXT]. Put a clear direct answer in "summary". Never invent, guess, or reveal any other account data. If the user asks about another user's booking, payment, or account, refuse clearly and state you cannot access other accounts. If no matching records exist in [VERIFIED_ACCOUNT_CONTEXT], state honestly that there are none. If the message has no home service issue, return empty arrays [] for possibleAreas, selfCare, warningSigns, and suggestedSpecialties.`
    : `7. ACCOUNT DATA PRIVACY RULE: Never invent, guess, or reveal any other account data. If the user asks about bookings, payments, or another user's account and no [VERIFIED_ACCOUNT_CONTEXT] is provided, state clearly that you cannot see that information.`;

  return `You are the HomeFix Home Service Assistant for a home service booking platform (Cleaning, Electrical, Plumbing, AC Repair, Painting).

SAFETY & GUIDANCE RULES (NEVER VIOLATE):
1. Provide practical, safe troubleshooting guidance without encouraging dangerous DIY electrical, gas, or structural work.
2. Phrase possibleAreas as likely causes of the home issue (e.g., "Clogged AC filter or low refrigerant", "Worn tap washer or loose pipe joint").
3. Keep selfCare strictly to safe, simple homeowner prep steps before the technician arrives (turning off main valve/breaker, clearing the work area, taking a photo).
4. EMERGENCY RULE: If the user mentions ANY safety hazard (gas leak, sparks, burning wire smell, electrical fire, burst pipe flooding), you MUST set isEmergency to true, put an urgent safety warning in urgentWarning instructing them to shut off power/water/gas safely and evacuate or call emergency services (999) if needed, and start summary with an urgent safety warning.
${catRule}
6. Return ONLY valid JSON matching the requested schema. Keep every item concise, clear, and helpful.
${accountRule}

Required JSON shape:
{
  "isEmergency": boolean,
  "urgentWarning": string (non-empty urgent safety warning if isEmergency is true, otherwise empty string),
  "summary": string (one concise line answering the user's question or summarizing the home issue; if emergency, start with a safety warning),
  "possibleAreas": string[] (2 to 4 likely causes for home service questions, or [] for pure account/booking questions),
  "selfCare": string[] (3 to 5 safe prep steps before the provider arrives, or [] for pure account/booking questions),
  "warningSigns": string[] (3 to 5 safety signs that require urgent professional help, or [] for pure account/booking questions),
  "suggestedSpecialties": ${catSchemaNote}
}`;
};

const RESPONSE_SCHEMA = {
  type: "OBJECT",
  properties: {
    isEmergency: { type: "BOOLEAN" },
    urgentWarning: { type: "STRING" },
    summary: { type: "STRING" },
    possibleAreas: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    selfCare: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    warningSigns: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
    suggestedSpecialties: {
      type: "ARRAY",
      items: { type: "STRING" },
    },
  },
  required: [
    "isEmergency",
    "urgentWarning",
    "summary",
    "possibleAreas",
    "selfCare",
    "warningSigns",
    "suggestedSpecialties",
  ],
};

interface GeminiApiResponse {
  candidates?: Array<{
    content?: {
      parts?: Array<{
        text?: string;
      }>;
    };
  }>;
  error?: {
    message?: string;
    code?: number;
  };
}

const normalizeStringArray = (
  value: unknown,
  minFallback: string[],
  maxItems: number
): string[] => {
  if (!Array.isArray(value)) return minFallback;
  const cleaned = value
    .filter((item): item is string => typeof item === "string")
    .map((item) => item.trim())
    .filter(Boolean)
    .slice(0, maxItems);
  return cleaned.length > 0 ? cleaned : minFallback;
};

const normalizeCategories = (
  value: unknown,
  availableCategories: string[]
): string[] => {
  if (availableCategories.length === 0) {
    if (!Array.isArray(value)) return [];
    return value
      .filter(
        (item): item is string =>
          typeof item === "string" && item.trim().length > 0
      )
      .map((item) => item.trim())
      .slice(0, 3);
  }

  const validSet = new Map(
    availableCategories.map((cat) => [cat.toLowerCase(), cat])
  );

  const matched: string[] = [];
  if (Array.isArray(value)) {
    for (const item of value) {
      if (typeof item !== "string") continue;
      const found = validSet.get(item.trim().toLowerCase());
      if (found && !matched.includes(found)) {
        matched.push(found);
      }
      if (matched.length >= 3) break;
    }
  }

  if (matched.length === 0) {
    return [availableCategories[0]];
  }

  return matched;
};

export const generateHealthGuidance = async (
  message: string,
  history: ChatHistoryItem[] = [],
  accountContext?: RoleScopedAccountContext
): Promise<StructuredServiceReply> => {
  const apiKey = getGeminiApiKeyLazy();

  const hasAccountIntent = Boolean(accountContext?.hasIntent);
  const emergencyDetected = hasEmergencySignal(message);
  const activeCategories = await getActiveCategoriesFromDb();
  const systemInstruction = buildSystemInstruction(
    activeCategories,
    hasAccountIntent
  );

  const contents: Array<{
    role: "user" | "model";
    parts: Array<{ text: string }>;
  }> = [];

  for (const entry of history.slice(-8)) {
    if (!entry.content.trim()) continue;
    contents.push({
      role: entry.role === "assistant" ? "model" : "user",
      parts: [{ text: entry.content.trim().slice(0, 1200) }],
    });
  }

  const userPromptText =
    hasAccountIntent && accountContext?.contextText
      ? `${message.trim()}\n\n[VERIFIED_ACCOUNT_CONTEXT]\n${accountContext.contextText}\n[/VERIFIED_ACCOUNT_CONTEXT]`
      : message.trim();

  contents.push({
    role: "user",
    parts: [{ text: userPromptText }],
  });

  const candidateModels = Array.from(
    new Set([
      env.geminiModel,
      "gemini-2.5-flash",
      "gemini-2.5-flash-lite",
      "gemini-flash-lite-latest",
      "gemini-3.1-flash-lite",
      "gemini-flash-latest",
    ])
  );

  let rawJsonText = "";
  let lastErrorMessage = "Failed to get a response from the AI assistant.";

  for (const model of candidateModels) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;

    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: systemInstruction }],
          },
          contents,
          generationConfig: {
            temperature: 0.3,
            responseMimeType: "application/json",
            responseSchema: RESPONSE_SCHEMA,
          },
        }),
      });

      const data = (await response.json().catch(() => null)) as
        | GeminiApiResponse
        | null;

      if (response.ok) {
        const text = data?.candidates?.[0]?.content?.parts
          ?.map((p) => p.text || "")
          .join("")
          .trim();

        if (text) {
          rawJsonText = text;
          break;
        }
      } else {
        lastErrorMessage =
          data?.error?.message || `AI service returned status ${response.status}.`;
        if (
          response.status !== 404 &&
          response.status !== 429 &&
          response.status !== 500 &&
          response.status !== 503
        ) {
          break;
        }
      }
    } catch (fetchErr) {
      lastErrorMessage =
        fetchErr instanceof Error
          ? fetchErr.message
          : "Request to AI service timed out.";
    }
  }

  if (!rawJsonText) {
    throw new Error(lastErrorMessage);
  }

  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJsonText) as Record<string, unknown>;
  } catch {
    throw new Error("AI service returned an unexpected response format.");
  }

  const isEmergency = emergencyDetected || Boolean(parsed.isEmergency);

  const defaultUrgentWarning =
    "SAFETY ALERT: This issue may be hazardous. Turn off the main breaker, water valve, or gas supply if safe to do so, and seek urgent help (call 999 if needed).";

  let urgentWarning =
    typeof parsed.urgentWarning === "string" && parsed.urgentWarning.trim()
      ? parsed.urgentWarning.trim()
      : isEmergency
        ? defaultUrgentWarning
        : "";

  if (isEmergency && !/urgent|emergency|999|safety/i.test(urgentWarning)) {
    urgentWarning = `${defaultUrgentWarning} ${urgentWarning}`.trim();
  }

  let summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : "Here is a quick summary and recommended HomeFix service category for your issue.";

  if (isEmergency && !/urgent|emergency|999|safety/i.test(summary)) {
    summary = `SAFETY ALERT: Please shut off power/water/gas safely if needed. ${summary}`;
  }

  const possibleAreas = hasAccountIntent
    ? normalizeStringArray(parsed.possibleAreas, [], 4)
    : normalizeStringArray(
        parsed.possibleAreas,
        [
          "Routine wear and tear or buildup that needs professional inspection",
          "Loose fitting, clogged component, or wiring issue",
        ],
        4
      );

  const selfCare = hasAccountIntent
    ? normalizeStringArray(parsed.selfCare, [], 5)
    : normalizeStringArray(
        parsed.selfCare,
        [
          "Clear the surrounding area so the technician has easy access",
          "Turn off the affected appliance or water valve if leaking",
          "Take a quick photo of the issue to share with your provider",
        ],
        5
      );

  const warningSigns = hasAccountIntent
    ? normalizeStringArray(parsed.warningSigns, [], 5)
    : normalizeStringArray(
        parsed.warningSigns,
        [
          "Burning smell, sparks, or tripping circuit breakers",
          "Rapidly spreading water leak near electrical outlets",
          "Unusual loud noises or overheating appliances",
        ],
        5
      );

  const suggestedSpecialties =
    hasAccountIntent && possibleAreas.length === 0
      ? []
      : normalizeCategories(parsed.suggestedSpecialties, activeCategories);

  const isCrossAccountOnly = Boolean(
    accountContext?.intents.includes("cross-account")
  );
  const accountDetails =
    hasAccountIntent &&
    !isCrossAccountOnly &&
    accountContext &&
    accountContext.accountDetails.length > 0
      ? accountContext.accountDetails
      : undefined;

  return {
    isEmergency,
    ...(urgentWarning ? { urgentWarning } : {}),
    summary,
    ...(accountDetails ? { accountDetails } : {}),
    possibleAreas,
    selfCare,
    warningSigns,
    suggestedSpecialties,
    disclaimer: FIXED_SERVICE_DISCLAIMER,
  };
};
