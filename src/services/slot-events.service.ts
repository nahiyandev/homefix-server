import { EventEmitter } from "events";

export interface SlotUpdateEventPayload {
  ProviderId: string;
  slotId?: string;
  action: "booked" | "released" | "created" | "updated" | "deleted";
  isBooked?: boolean;
  date?: string;
  timestamp: string;
}

const emitter = new EventEmitter();
emitter.setMaxListeners(200);

const channelFor = (ProviderId: string): string => `Provider-slots:${ProviderId}`;

export const emitSlotUpdate = (
  payload: Omit<SlotUpdateEventPayload, "timestamp">
): void => {
  const fullPayload: SlotUpdateEventPayload = {
    ...payload,
    timestamp: new Date().toISOString(),
  };
  emitter.emit(channelFor(payload.ProviderId), fullPayload);
};

export const subscribeSlotUpdates = (
  ProviderId: string,
  listener: (payload: SlotUpdateEventPayload) => void
): (() => void) => {
  const channel = channelFor(ProviderId);
  emitter.on(channel, listener);
  return () => {
    emitter.off(channel, listener);
  };
};
