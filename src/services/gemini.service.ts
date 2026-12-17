import { env } from "../config/env";
import { Department } from "../models/department.model";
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

export const FIXED_HEALTH_DISCLAIMER =
  "This assistant gives general health information only. It is not a diagnosis. Please consult a verified doctor.";

const getActiveDepartmentsFromDb = async (): Promise<string[]> => {
  try {
    const departments = await Department.find({}).sort({ name: 1 }).select("name");
    return departments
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

export interface StructuredHealthReply {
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
  /\bchest\s*pain\b/i,
  /\bchest\s*tightness\b/i,
  /\bdifficulty\s*breathing\b/i,
  /\bshortness\s*of\s*breath\b/i,
  /\bcan(?:'|no)?t\s*breathe\b/i,
  /\bheavy\s*bleeding\b/i,
  /\bsevere\s*bleeding\b/i,
  /\buncontrolled\s*bleeding\b/i,
  /\bloss\s*of\s*consciousness\b/i,
  /\bunconscious\b/i,
  /\bpassed\s*out\b/i,
  /\bsevere\s*head\s*injury\b/i,
  /\bhead\s*trauma\b/i,
  /\bsudden\s*paralysis\b/i,
  /\bslurred\s*speech\b/i,
];

const hasEmergencySignal = (message: string): boolean => {
  return EMERGENCY_PATTERNS.some((pattern) => pattern.test(message));
};

const buildSystemInstruction = (
  departments: string[],
  hasAccountIntent: boolean
): string => {
  const deptRule =
    departments.length > 0
      ? `5. Suggest 1 to 3 relevant departments ONLY from this exact list currently available on SafeCare: ${departments.join(", ")}.`
      : `5. Suggest 1 to 3 relevant medical specialties for the symptoms described.`;

  const deptSchemaNote =
    departments.length > 0
      ? `string[] (1 to 3 items from: ${departments.join(", ")})`
      : `string[] (1 to 3 relevant medical specialties)`;

  const accountRule = hasAccountIntent
    ? `7. DB-GROUNDED ACCOUNT RULE: The user is asking about appointments, payments, or earnings. Answer accurately in the user's language (Bangla or English) using ONLY the facts in [VERIFIED_ACCOUNT_CONTEXT]. Put a clear direct answer in "summary". Never invent, guess, or reveal any other account data. If the user asks about another user's appointment, payment, or account, refuse clearly and state you cannot access other accounts. If no matching records exist in [VERIFIED_ACCOUNT_CONTEXT], state honestly that there are none. If the message has no medical symptoms, return empty arrays [] for possibleAreas, selfCare, warningSigns, and suggestedSpecialties.`
    : `7. ACCOUNT DATA PRIVACY RULE: Never invent, guess, or reveal any other account data. If the user asks about appointments, payments, or another user's account and no [VERIFIED_ACCOUNT_CONTEXT] is provided, state clearly that you cannot see that information.`;

  return `You are the SafeCare Health Information Assistant for a telehealth specialist booking platform.

HARD SAFETY RULES (NEVER VIOLATE):
1. NEVER give a definite medical diagnosis.
2. NEVER name a specific disease as certain or state "you have <condition>". Always phrase possibleAreas as general possibilities (e.g., "May relate to viral respiratory illness", "Could be associated with tension or hydration issues").
3. NEVER prescribe or recommend any specific medicine, drug name, brand name, or dosage (no mg, tablets, pills, or dosing schedules). Keep selfCare strictly to safe, general non-medication comfort measures (rest, fluids, cool compress, posture, monitoring temperature, keeping a symptom log).
4. EMERGENCY RULE: If the user mentions ANY emergency signs (such as chest pain, difficulty breathing, shortness of breath, heavy bleeding, loss of consciousness, fainting, or severe head injury), you MUST set isEmergency to true, put an urgent-care warning in urgentWarning instructing them to seek immediate emergency medical care or call 999 right away, and start summary with an urgent-care warning.
${deptRule}
6. Return ONLY valid JSON matching the requested schema. Keep every item concise, clear, and empathetic.
${accountRule}

Required JSON shape:
{
  "isEmergency": boolean,
  "urgentWarning": string (non-empty urgent warning if isEmergency is true, otherwise empty string),
  "summary": string (one concise line answering the user's question or restating what the patient described; if emergency, start with an urgent-care warning),
  "possibleAreas": string[] (2 to 4 general non-diagnostic areas for symptom questions, or [] for pure account/booking questions),
  "selfCare": string[] (3 to 5 simple, safe, non-medication self-care steps for symptom questions, or [] for pure account/booking questions),
  "warningSigns": string[] (3 to 5 red-flag symptoms for symptom questions, or [] for pure account/booking questions),
  "suggestedSpecialties": ${deptSchemaNote}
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

const normalizeSpecialties = (
  value: unknown,
  availableDepartments: string[]
): string[] => {
  if (availableDepartments.length === 0) {
    if (!Array.isArray(value)) return [];
    return value
      .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
      .map((item) => item.trim())
      .slice(0, 3);
  }

  const validSet = new Map(
    availableDepartments.map((dept) => [dept.toLowerCase(), dept])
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
    const general = validSet.get("general medicine");
    return general ? [general] : [availableDepartments[0]];
  }

  return matched;
};

export const generateHealthGuidance = async (
  message: string,
  history: ChatHistoryItem[] = [],
  accountContext?: RoleScopedAccountContext
): Promise<StructuredHealthReply> => {
  // Lazily resolve API key only when a chat request arrives (never at import time)
  const apiKey = getGeminiApiKeyLazy();

  const hasAccountIntent = Boolean(accountContext?.hasIntent);
  const emergencyDetected = hasEmergencySignal(message);
  const activeDepartments = await getActiveDepartmentsFromDb();
  const systemInstruction = buildSystemInstruction(
    activeDepartments,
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
        // Fall back to next available Flash model on not-found, quota/rate, or transient server errors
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
    "URGENT CARE WARNING: The symptoms you described may be a medical emergency. Please seek emergency medical care immediately or call 999 right away.";

  let urgentWarning =
    typeof parsed.urgentWarning === "string" && parsed.urgentWarning.trim()
      ? parsed.urgentWarning.trim()
      : isEmergency
        ? defaultUrgentWarning
        : "";

  if (isEmergency && !/urgent|emergency|999|immediately/i.test(urgentWarning)) {
    urgentWarning = `${defaultUrgentWarning} ${urgentWarning}`.trim();
  }

  let summary =
    typeof parsed.summary === "string" && parsed.summary.trim()
      ? parsed.summary.trim()
      : "You shared symptoms that warrant careful monitoring and guidance from a verified specialist.";

  if (isEmergency && !/urgent|emergency|999|immediately/i.test(summary)) {
    summary = `URGENT: Please seek immediate emergency medical care (call 999). ${summary}`;
  }

  const possibleAreas = hasAccountIntent
    ? normalizeStringArray(parsed.possibleAreas, [], 4)
    : normalizeStringArray(
        parsed.possibleAreas,
        [
          "May relate to a general medical concern that should be evaluated by a physician",
          "Could be associated with fatigue, hydration, or seasonal factors",
        ],
        4
      );

  const selfCare = hasAccountIntent
    ? normalizeStringArray(parsed.selfCare, [], 5)
    : normalizeStringArray(
        parsed.selfCare,
        [
          "Rest and avoid strenuous activity until you feel evaluated",
          "Stay hydrated with water or oral rehydration fluids",
          "Track when your symptoms started and whether they change",
        ],
        5
      );

  const warningSigns = hasAccountIntent
    ? normalizeStringArray(parsed.warningSigns, [], 5)
    : normalizeStringArray(
        parsed.warningSigns,
        [
          "Symptoms that suddenly worsen or become severe",
          "Difficulty breathing, chest discomfort, or dizziness",
          "High persistent fever or confusion",
        ],
        5
      );

  const suggestedSpecialties =
    hasAccountIntent && possibleAreas.length === 0
      ? []
      : normalizeSpecialties(parsed.suggestedSpecialties, activeDepartments);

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
    disclaimer: FIXED_HEALTH_DISCLAIMER,
  };
};
