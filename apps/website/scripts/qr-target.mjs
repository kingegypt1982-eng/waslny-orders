/**
 * Target encoded in the download QR code.
 *
 * The QR must open the APK directly (not the /download redirect page), so the
 * link is kept here as a single source of truth for both the QR generator and
 * the build verification. Override it with DOWNLOAD_QR_URL when the APK moves.
 */
export const DEFAULT_DOWNLOAD_QR_URL =
  'https://nqgfnwsildzmzoadwhii.supabase.co/storage/v1/object/public/downloads/app-arm64-v8a-release%20(1).apk?download=waslny-orders.apk';

export const DOWNLOAD_QR_URL = (process.env.DOWNLOAD_QR_URL || DEFAULT_DOWNLOAD_QR_URL).trim();
