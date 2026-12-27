export interface DesktopPluginModelServiceConnection {
  readonly id: string;
  readonly displayName: string;
  readonly endpoint: string;
  readonly state: "connected" | "unavailable" | "unauthorized";
}

export interface DesktopPluginModelServiceConnectOptions {
  readonly id: string;
  readonly displayName?: string;
  readonly endpoint: string;
  readonly token: string;
  /** Replaces a connection that has another id. Ask the user first. */
  readonly replace?: boolean;
}

/** The `code` on the error a rejected `connect` or `disconnect` carries. */
export type DesktopPluginModelServiceErrorCode =
  | "unauthorized"
  | "unavailable"
  | "anotherConnection"
  | "invalidConnection"
  | "notConnected";

/** The model service connection of the computer Desktop runs on, whichever project is in front. */
export interface DesktopPluginModelService {
  get(): Promise<DesktopPluginModelServiceConnection | null>;
  connect(options: DesktopPluginModelServiceConnectOptions): Promise<DesktopPluginModelServiceConnection>;
  disconnect(id: string): Promise<void>;
}
