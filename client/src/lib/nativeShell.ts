// True inside the Capacitor native shell. Read from the injected global so
// this costs no import and is trivially testable; false on the web,
// including when the Capacitor web runtime is present.
export function isNativeShell(): boolean {
  try {
    const cap = typeof window !== 'undefined'
      ? (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
      : undefined;
    return !!cap?.isNativePlatform?.();
  } catch {
    return false;
  }
}
