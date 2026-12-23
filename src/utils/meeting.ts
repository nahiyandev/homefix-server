export const normalizeConsultationMode = (
  mode?: string | null
): "Online" | "Offline" => {
  if (mode === "Online") return "Online";
  return "Offline";
};

export const buildAutoJitsiLink = (BookingId: string): string => {
  return `https://meet.jit.si/HomeFix-${BookingId}`;
};

export const resolveConfirmedMeetingLink = (
  mode: string | undefined,
  BookingId: string,
  existingLink?: string
): string | undefined => {
  if (mode !== "Online") {
    return undefined;
  }
  const trimmed = typeof existingLink === "string" ? existingLink.trim() : "";
  if (trimmed) {
    return trimmed;
  }
  return buildAutoJitsiLink(BookingId);
};
