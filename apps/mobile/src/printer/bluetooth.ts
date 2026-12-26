import type { Locale } from '../copy';
import type { Home } from '../session';
import { transport } from './transport';

export type Device = { address: string; name: string };
export type Printer = Device & { width: 512 | 576; cut: boolean };
export type PrintResult = 'sent' | 'unsent' | 'unknown' | 'permission' | 'busy';
export type PrinterSettingsProps = { locale: Locale; scope: string };
export type PrinterTransport = {
  permit(request: boolean): Promise<boolean>;
  render(html: string): Promise<string>;
  remove(uri: string): void;
  bondedDevices(): Promise<Device[] | null>;
  printPdf(address: string, uri: string, width: Printer['width'], cut: boolean): Promise<PrintResult>;
};

export const bluetoothAvailable = transport !== null;
const confirmedPrinters = new Map<string, Printer>();
export const printerScope = ({ identity, active }: Home) => JSON.stringify([identity.userId, active.locationId]);
export const confirmedPrinter = (scope: string) => confirmedPrinters.get(scope);
export const clearPrinterConfiguration = () => confirmedPrinters.clear();
export function configurePrinter(scope: string, printer?: Printer) {
  if (printer) confirmedPrinters.set(scope, printer);
  else confirmedPrinters.delete(scope);
}

export async function pairedPrinters() {
  if (!transport || !(await transport.permit(true))) return 'permission';
  return transport.bondedDevices();
}

export async function bluetoothPrint(printer: Printer, html: string, beforeSend?: () => Promise<void>): Promise<PrintResult> {
  if (!transport) return 'unsent';
  if (!(await transport.permit(false))) return 'permission';
  const devices = await transport.bondedDevices();
  if (!devices?.some(device => device.address === printer.address)) return 'unsent';
  const uri = await transport.render(html);
  try {
    await beforeSend?.();
    return await transport.printPdf(printer.address, uri, printer.width, printer.cut);
  } finally {
    // Expo generates a private cache file. Dispose of it even when auditing fails.
    try {
      transport.remove(uri);
    } catch {
      // Removing a cache file must not change the reported delivery state.
    }
  }
}
