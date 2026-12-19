import { EventEmitter } from "events";

export interface SlotUpdateEventPayload {
  doctorId: string;
  slotId?: string;
  action: "booked" | "released" | "created" | "updated" | "deleted";
  isBooked?: boolean;
  date?: string;
  timestamp: string;
}

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

const channelFor = (doctorId: string): string => `doctor-slots:${doctorId}`;

export const emitSlotUpdate = (
  payload: Omit<SlotUpdateEventPayload, "timestamp">
): void => {
  const fullPayload: SlotUpdateEventPayload = {
    ...payload,
    timestamp: new Date().toISOString(),
  };
  emitter.emit(channelFor(payload.doctorId), fullPayload);
};

export const subscribeSlotUpdates = (
  doctorId: string,
  listener: (payload: SlotUpdateEventPayload) => void
): (() => void) => {
  const channel = channelFor(doctorId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
};
