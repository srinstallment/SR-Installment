export const DEFAULT_ANDROID_AGENT_COMPONENT_NAME =
  "app.instashops.deviceguard/.MyDeviceAdminReceiver";

const LEGACY_ANDROID_AGENT_APK_URL =
  "https://instashop-production-b72bfc65.up.railway.app/LockGuardAgent.apk";

export type AndroidAgentQrSettings = {
  apkUrl: string;
  componentName: string;
  signatureChecksum: string;
};

export type AndroidProvisioningPayload = {
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME": string;
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM": string;
  "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION": string;
  "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true;
  "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
    server_url: string;
    device_token: string;
  };
};

export function isHttpsUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return (
      url.protocol === "https:" &&
      Boolean(url.hostname) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
}

export function isAndroidComponentName(value: string): boolean {
  return /^[A-Za-z0-9_.]+\/[A-Za-z0-9_.$]+$/.test(value);
}

export function normalizeAndroidSignatureChecksum(
  value: string,
): string | null {
  const checksum = value.trim();
  if (!checksum) return null;
  if (/^[a-f\d]{64}$/i.test(checksum)) {
    return Buffer.from(checksum, "hex").toString("base64url");
  }

  const base64Url = checksum
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
  if (!/^[A-Za-z0-9_-]{43}$/.test(base64Url)) return null;
  return Buffer.from(base64Url, "base64url").byteLength === 32
    ? base64Url
    : null;
}

export function validateAndroidAgentQrSettings(
  settings: Pick<
    AndroidAgentQrSettings,
    "apkUrl" | "componentName" | "signatureChecksum"
  >,
): string | null {
  if (!settings.componentName || !isAndroidComponentName(settings.componentName)) {
    return "Enter a valid Android package/component name.";
  }
  if (settings.apkUrl && !isHttpsUrl(settings.apkUrl)) {
    return "The LockGuard APK download URL must use HTTPS.";
  }
  if (
    settings.signatureChecksum &&
    !normalizeAndroidSignatureChecksum(settings.signatureChecksum)
  ) {
    return "Enter a 64-character SHA-256 hex digest or a 32-byte Base64URL signing-certificate checksum.";
  }
  return null;
}

export function getAndroidAgentQrSettings(
  settings: Record<string, unknown>,
): AndroidAgentQrSettings | null {
  const config = {
    apkUrl:
      typeof settings.androidAgentApkUrl === "string"
        ? settings.androidAgentApkUrl.trim()
        : "",
    componentName:
      typeof settings.androidAgentComponentName === "string"
        ? settings.androidAgentComponentName.trim()
        : "",
    signatureChecksum:
      typeof settings.androidAgentSignatureChecksum === "string"
        ? settings.androidAgentSignatureChecksum.trim()
        : "",
  };
  if (validateAndroidAgentQrSettings(config)) return null;
  const signatureChecksum = normalizeAndroidSignatureChecksum(
    config.signatureChecksum,
  );
  if (!config.apkUrl || !signatureChecksum) return null;
  return { ...config, signatureChecksum };
}

export function createAndroidProvisioningPayload(
  settings: AndroidAgentQrSettings,
  serverUrl: string,
  deviceToken: string,
): AndroidProvisioningPayload {
  const signatureChecksum = normalizeAndroidSignatureChecksum(
    settings.signatureChecksum,
  );
  if (!signatureChecksum) {
    throw new Error("Android signing-certificate checksum is invalid.");
  }
  let apkUrl = settings.apkUrl;
  if (apkUrl === LEGACY_ANDROID_AGENT_APK_URL) {
    try {
      const currentAppUrl = new URL(serverUrl);
      if (currentAppUrl.protocol === "https:") {
        apkUrl = new URL("/LockGuardAgent.apk", currentAppUrl).toString();
      }
    } catch {
      // Preserve the configured URL if the request does not provide a valid
      // public app URL. The QR will continue to use the saved setting.
    }
  }
  return {
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_COMPONENT_NAME":
      settings.componentName,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_SIGNATURE_CHECKSUM":
      signatureChecksum,
    "android.app.extra.PROVISIONING_DEVICE_ADMIN_PACKAGE_DOWNLOAD_LOCATION":
      apkUrl,
    "android.app.extra.PROVISIONING_SKIP_ENCRYPTION": true,
    "android.app.extra.PROVISIONING_ADMIN_EXTRAS_BUNDLE": {
      server_url: serverUrl,
      device_token: deviceToken,
    },
  };
}
