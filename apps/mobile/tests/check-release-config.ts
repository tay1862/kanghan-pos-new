import { httpsOrigin } from '../src/api';

try {
  const value = process.env.EXPO_PUBLIC_KANGHAN_API_ORIGIN;
  if (!value) throw new Error('Missing API origin');
  httpsOrigin(value);
  console.log('Kanghan POS API origin is configured.');
} catch {
  console.error('Set EXPO_PUBLIC_KANGHAN_API_ORIGIN to the Worker HTTPS origin before building.');
  process.exitCode = 1;
}
