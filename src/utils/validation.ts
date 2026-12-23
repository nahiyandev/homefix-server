const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPPERCASE_REGEX = /[A-Z]/;
const LOWERCASE_REGEX = /[a-z]/;

export const ALLOWED_REGISTRATION_ROLES = ["Customer", "operator"] as const;
export type RegistrationRole = (typeof ALLOWED_REGISTRATION_ROLES)[number];

export interface RegistrationValidationResult {
  valid: boolean;
  error?: string;
  data?: {
    name: string;
    email: string;
    password: string;
    role: RegistrationRole;
    profileImage?: string;
    category?: string;
    consultationFee?: number;
    clinic?: string;
    location?: string;
    licenseNumber?: string;
    licenseDocumentUrl?: string;
    experienceYears?: number;
  };
}

export const isValidEmail = (email: string): boolean => {
  return EMAIL_REGEX.test(email.trim());
};

export const validatePasswordStrength = (password: string): string | null => {
  if (password.length < 6) {
    return "Password must be at least 6 characters long.";
  }

  if (!UPPERCASE_REGEX.test(password)) {
    return "Password must include at least one uppercase letter.";
  }

  if (!LOWERCASE_REGEX.test(password)) {
    return "Password must include at least one lowercase letter.";
  }

  return null;
};

export const validateRegistrationInput = (
  body: Record<string, unknown>
): RegistrationValidationResult => {
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  const rawRoleLower =
    typeof body.role === "string" ? body.role.trim().toLowerCase() : "customer";
  const rawRole: RegistrationRole | "" =
    rawRoleLower === "customer"
      ? "Customer"
      : rawRoleLower === "operator"
        ? "operator"
        : "";
  const profileImage =
    typeof body.profileImage === "string" ? body.profileImage.trim() : "";

  if (!name) {
    return { valid: false, error: "Name is required." };
  }

  if (!email || !isValidEmail(email)) {
    return { valid: false, error: "Please provide a valid email address." };
  }

  const passwordError = validatePasswordStrength(password);
  if (passwordError) {
    return { valid: false, error: passwordError };
  }

  if (
    rawRole !== "Customer" &&
    rawRole !== "operator"
  ) {
    return {
      valid: false,
      error: "Role must be either 'Customer' or 'operator'.",
    };
  }

  if (profileImage) {
    const isSafeDataImage =
      /^data:image\/(jpeg|jpg|png|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(
        profileImage
      );
    if (!isSafeDataImage) {
      try {
        const parsed = new URL(profileImage);
        if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
          return {
            valid: false,
            error: "Profile image must be a valid http or https URL.",
          };
        }
      } catch {
        return {
          valid: false,
          error: "Profile image must be a valid URL.",
        };
      }
    }
  }

  let category: string | undefined;
  let consultationFee: number | undefined;
  let clinic: string | undefined;
  let location: string | undefined;
  let licenseNumber: string | undefined;
  let licenseDocumentUrl: string | undefined;
  let experienceYears: number | undefined;

  if (rawRole === "operator") {
    if (body.category !== undefined && body.category !== "") {
      if (typeof body.category !== "string") {
        return { valid: false, error: "Service category must be a string." };
      }
      category = body.category.trim() || undefined;
    }

    if (body.clinic !== undefined && body.clinic !== "") {
      if (typeof body.clinic !== "string") {
        return { valid: false, error: "Service area must be a string." };
      }
      clinic = body.clinic.trim() || undefined;
    }

    if (body.location !== undefined && body.location !== "") {
      if (typeof body.location !== "string") {
        return { valid: false, error: "Location must be a string." };
      }
      location = body.location.trim() || undefined;
    }

    if (body.licenseNumber !== undefined && body.licenseNumber !== "") {
      if (typeof body.licenseNumber !== "string") {
        return { valid: false, error: "License or trade ID must be a string." };
      }
      licenseNumber = body.licenseNumber.trim() || undefined;
    }

    if (
      body.licenseDocumentUrl !== undefined &&
      body.licenseDocumentUrl !== ""
    ) {
      if (typeof body.licenseDocumentUrl !== "string") {
        return { valid: false, error: "License document URL must be a string." };
      }
      const trimmedDoc = body.licenseDocumentUrl.trim();
      const isHttp = /^https?:\/\//i.test(trimmedDoc);
      const isSafeDataUrl =
        /^data:(image\/(jpeg|png|webp|gif)|application\/pdf);base64,/i.test(
          trimmedDoc
        );
      if (!isHttp && !isSafeDataUrl) {
        return {
          valid: false,
          error:
            "License document must be an uploaded image/PDF or valid http/https URL.",
        };
      }
      licenseDocumentUrl = trimmedDoc;
    }

    if (
      body.consultationFee !== undefined &&
      body.consultationFee !== "" &&
      body.consultationFee !== null
    ) {
      const fee = Number(body.consultationFee);
      if (!Number.isFinite(fee) || fee <= 0) {
        return {
          valid: false,
          error: "Service fee must be a positive number.",
        };
      }
      consultationFee = fee;
    }

    if (
      body.experienceYears !== undefined &&
      body.experienceYears !== "" &&
      body.experienceYears !== null
    ) {
      const years = Number(body.experienceYears);
      if (!Number.isFinite(years) || years < 0 || years > 80) {
        return {
          valid: false,
          error: "Years of experience must be a number between 0 and 80.",
        };
      }
      experienceYears = Math.floor(years);
    }
  }

  return {
    valid: true,
    data: {
      name,
      email,
      password,
      role: rawRole,
      ...(profileImage ? { profileImage } : {}),
      ...(category ? { category } : {}),
      ...(typeof consultationFee === "number" ? { consultationFee } : {}),
      ...(clinic ? { clinic } : {}),
      ...(location ? { location } : {}),
      ...(licenseNumber ? { licenseNumber } : {}),
      ...(licenseDocumentUrl ? { licenseDocumentUrl } : {}),
      ...(typeof experienceYears === "number" ? { experienceYears } : {}),
    },
  };
};
