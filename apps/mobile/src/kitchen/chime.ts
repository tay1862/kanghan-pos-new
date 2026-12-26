export type Chime = { start(): Promise<boolean>; play(): Promise<void>; close(): void };

export function kitchenChime(): Chime | undefined {
  return undefined;
}
