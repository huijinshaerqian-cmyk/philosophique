import { registerPlugin, Capacitor } from '@capacitor/core';

export interface EmbeddedWebViewPlugin {
  open(options: {
    url: string;
    x: number;
    y: number;
    width: number;
    height: number;
  }): Promise<void>;
  setBounds(options: {
    x: number;
    y: number;
    width: number;
    height: number;
  }): Promise<void>;
  loadUrl(options: { url: string }): Promise<void>;
  goBack(): Promise<void>;
  goForward(): Promise<void>;
  reload(): Promise<void>;
  setVisible(options: { visible: boolean }): Promise<void>;
  close(): Promise<void>;
  grabSelection(): Promise<{ text: string; html?: string; url?: string }>;
}

const EmbeddedWebView = registerPlugin<EmbeddedWebViewPlugin>('EmbeddedWebView');

export function isNativeAndroidRuntime(): boolean {
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export const nativeEmbeddedBrowser = EmbeddedWebView;
