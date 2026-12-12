export const TERMINAL_MIN_API_LEVEL = 26;
export const TERMINAL_MIN_RAM_BYTES = 2 * 1024 * 1024 * 1024;

export interface TerminalCapabilityInput {
  platformOS: string;
  apiLevel: number | null;
  osVersion?: string | null;
  totalRamBytes: number | null;
  nativeAvailable: boolean;
}

export interface TerminalCapability {
  supported: boolean;
  statusLabel: 'রেডি' | 'আনসাপোর্টেড';
  reasons: string[];
  osLabel: string;
  ramLabel: string;
}

export function formatRamLabel(totalRamBytes: number | null): string {
  if (totalRamBytes === null || !Number.isFinite(totalRamBytes) || totalRamBytes <= 0) return 'অজানা';
  const gb = totalRamBytes / (1024 * 1024 * 1024);
  if (gb >= 1) return `${gb.toFixed(1).replace(/\.0$/, '')} GB`;
  return `${Math.round(totalRamBytes / (1024 * 1024))} MB`;
}

export function evaluateTerminalCapability(input: TerminalCapabilityInput): TerminalCapability {
  const reasons: string[] = [];

  if (input.platformOS !== 'android') {
    reasons.push('Terminal engine শুধু Android-এ চলে।');
  }
  if (input.platformOS === 'android') {
    if (input.apiLevel === null || !Number.isFinite(input.apiLevel)) {
      reasons.push('ডিভাইসের Android version পাওয়া যায়নি।');
    } else if (input.apiLevel < TERMINAL_MIN_API_LEVEL) {
      reasons.push(`Android 8 (API ${TERMINAL_MIN_API_LEVEL}) বা নতুন version দরকার।`);
    }
    if (input.totalRamBytes === null || !Number.isFinite(input.totalRamBytes) || input.totalRamBytes <= 0) {
      reasons.push('ডিভাইসের RAM-এর তথ্য পাওয়া যায়নি।');
    } else if (input.totalRamBytes < TERMINAL_MIN_RAM_BYTES) {
      reasons.push('কমপক্ষে 2 GB RAM দরকার।');
    }
  }
  if (!input.nativeAvailable) {
    reasons.push('এই app build-এ native terminal library নেই।');
  }

  const supported = reasons.length === 0;
  return {
    supported,
    statusLabel: supported ? 'রেডি' : 'আনসাপোর্টেড',
    reasons,
    osLabel: input.osVersion?.trim()
      ? `Android ${input.osVersion.trim()}`
      : input.apiLevel !== null && Number.isFinite(input.apiLevel)
        ? `API ${input.apiLevel}`
        : 'অজানা',
    ramLabel: formatRamLabel(input.totalRamBytes),
  };
}
