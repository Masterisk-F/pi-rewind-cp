import { getBooleanField, getRecordField } from "./guards";

export interface CheckpointConfig {
  enabled: boolean;
  autoCheckpoint: boolean;
}

const defaultConfig: CheckpointConfig = {
  enabled: true,
  autoCheckpoint: true,
};

export function loadConfig(settings: Record<string, unknown>): CheckpointConfig {
  const cpSettings = getRecordField(settings, "pi-rewind-cp") ?? {};
  return {
    enabled: getBooleanField(cpSettings, "enabled") ?? defaultConfig.enabled,
    autoCheckpoint: getBooleanField(cpSettings, "autoCheckpoint") ?? defaultConfig.autoCheckpoint,
  };
}
