import { requireOptionalNativeModule } from 'expo';

export function kitchenChime() {
  const native = requireOptionalNativeModule<{ play(): Promise<boolean> }>('KanghanKitchenAlert');
  if (!native) return undefined;
  return {
    start: () => native.play(),
    async play() { await native.play(); },
    close() {},
  };
}
