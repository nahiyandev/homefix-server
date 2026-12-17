const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UPPERCASE_REGEX = /[A-Z]/;
const LOWERCASE_REGEX = /[a-z]/;

export const ALLOWED_REGISTRATION_ROLES = ["patient", "operator"] as const;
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
  const rawRole = typeof body.role === "string" ? body.role.trim().toLowerCase() : "patient";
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
    rawRole !== "patient" &&
    rawRole !== "operator"
  ) {
    return {
      valid: false,
      error: "Role must be either 'patient' or 'operator'.",
    };
  }

  if (profileImage) {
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

  return {
    valid: true,
    data: {
      name,
      email,
      password,
      role: rawRole,
      ...(profileImage ? { profileImage } : {}),
    },
  };
};
