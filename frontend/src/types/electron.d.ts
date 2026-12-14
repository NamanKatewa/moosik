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
      getPendingUpdate?: () => Promise<{ version: string; url: string; kind: string } | null>;
      checkForUpdates?: () => Promise<{
        available: boolean;
        currentVersion: string;
        version?: string;
        url?: string;
        kind?: string;
        message?: string;
        error?: string;
      }>;
      onUpdateAvailable: (callback: (info: { version: string; url: string; kind: string }) => void) => () => void;
    };
  }
}
