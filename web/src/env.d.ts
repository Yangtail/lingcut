export {};

declare global {
  interface Window {
    lingcutDesktop?: {
      isDesktop: boolean;
      pickMedia: () => Promise<string[]>;
      getPathForFile: (file: File) => string;
      showInFolder: (filePath: string) => Promise<void>;
      openPath: (filePath: string) => Promise<string>;
    };
  }
}
