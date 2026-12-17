export {};

declare global {
  interface Window {
    moosik?: {
      apiBase: string;
      platform: string;
      isDesktop: true;
      isPackaged: boolean;
      openDataFolder: () => Promise<void>;
      connectYtm: () => Promise<{ success: boolean; message?: string }>;
      toggleMiniWidget?: () => Promise<boolean>;
      sendMiniWidgetMessage?: (message: unknown) => void;
      onMiniWidgetMessage?: (callback: (message: any) => void) => () => void;
      requestMiniWidgetSnapshot?: () => void;
      onMiniWidgetClosed?: (callback: () => void) => () => void;
      getMinimizeToTray: () => Promise<boolean>;
      setMinimizeToTray: (enabled: boolean) => Promise<boolean>;
      getPlayerState: () => Promise<unknown>;
      savePlayerState: (state: unknown) => Promise<boolean>;
      minimizeWindow: () => void;
      closeWindow: () => void;
      toggleMaximizeWindow: () => Promise<boolean>;
      isWindowMaximized: () => Promise<boolean>;
      onWindowMaximized: (callback: (isMaximized: boolean) => void) => () => void;
      openRelease: (url: string) => Promise<void>;
      getPendingUpdate?: () => Promise<DesktopUpdateInfo | null>;
      downloadUpdate?: () => Promise<{ started: boolean; downloaded?: boolean; reason?: string }>;
      installUpdate?: () => Promise<boolean>;
      checkForUpdates?: () => Promise<{
        available: boolean;
        currentVersion: string;
        version?: string;
        canAutoInstall?: boolean;
        url?: string;
        kind?: string;
        message?: string;
        error?: string;
      }>;
      onUpdateAvailable: (callback: (info: DesktopUpdateInfo) => void) => () => void;
    };
  }
}

export interface DesktopUpdateInfo {
  status?: "available" | "downloading" | "downloaded" | "error";
  version: string;
  canAutoInstall?: boolean;
  percent?: number;
  transferred?: number;
  total?: number;
  url: string;
  kind: string;
  error?: string;
}
