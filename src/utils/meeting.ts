export const normalizeConsultationMode = (
  mode?: string | null
): "Online" | "Offline" => {
  if (mode === "Online") return "Online";
  return "Offline";
};

export const buildAutoJitsiLink = (appointmentId: string): string => {
  return `https://meet.jit.si/SafeCare-${appointmentId}`;
};

export const resolveConfirmedMeetingLink = (
  mode: string | undefined,
  appointmentId: string,
  existingLink?: string
): string | undefined => {
  if (mode !== "Online") {
    return undefined;
  }
  const trimmed = typeof existingLink === "string" ? existingLink.trim() : "";
  if (trimmed) {
    return trimmed;
  }
  return buildAutoJitsiLink(appointmentId);
};
