import { requireOptionalNativeModule } from 'expo';
import { File } from 'expo-file-system';
import { printToFileAsync } from 'expo-print';
import { PermissionsAndroid, Platform } from 'react-native';
import type { PrinterTransport } from './bluetooth';

const native = requireOptionalNativeModule<Pick<PrinterTransport, 'bondedDevices' | 'printPdf'>>('KanghanReceiptPrinter');
export const transport: PrinterTransport | null = native && {
  bondedDevices: () => native.bondedDevices(),
  printPdf: (...args) => native.printPdf(...args),
  async permit(request) {
    if (Number(Platform.Version) < 31) return true;
    const permission = PermissionsAndroid.PERMISSIONS.BLUETOOTH_CONNECT;
    if (await PermissionsAndroid.check(permission)) return true;
    return request && await PermissionsAndroid.request(permission) === PermissionsAndroid.RESULTS.GRANTED;
  },
  async render(html) {
    const { uri } = await printToFileAsync({ html, width: 227, height: 420 });
    return uri;
  },
  remove(uri) {
    new File(uri).delete();
  },
};
