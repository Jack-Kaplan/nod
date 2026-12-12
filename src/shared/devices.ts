export interface PairedDevice {
  id: string;
  label: string;
  createdAt: string;
  lastSeenAt: string;
  pushEnabled: boolean;
  showPreview: boolean;
}

export interface DeviceListResponse {
  currentDeviceId: string | null;
  devices: PairedDevice[];
  desktopRemote?: boolean;
}

export interface PairingCodeResponse {
  url: string;
  shortCode: string;
  expiresAt: string;
}

export interface PushConfigResponse {
  supported: boolean;
  reason?: string;
  publicKey?: string;
  subscribed: boolean;
  showPreview: boolean;
  deviceId: string | null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  showPreview?: boolean;
}

export interface PresenceReport {
  clientId: string;
  visible: boolean;
  focused: boolean;
  botId: string | null;
}
