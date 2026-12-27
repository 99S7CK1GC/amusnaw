import {
  api,
  type UpdateCheckResult,
  type UpdateInstallResult,
  type UpdateProgressEvent,
} from './ipc';

interface AndroidUpdaterBridge {
  getVersion(): string;
  checkForUpdate(currentVersion: string): void;
  downloadAndInstall(assetUrl: string, assetName: string, sha256Url: string): void;
  installCachedApk(): void;
}

type AndroidUpdatePayload =
  | ({ type: 'check_result' } & UpdateCheckResult)
  | { type: 'check_error'; message: string }
  | ({ type: 'progress' } & UpdateProgressEvent)
  | ({ type: 'install_result' } & UpdateInstallResult)
  | { type: 'install_error'; message: string };

declare global {
  interface Window {
    AmusnawUpdater?: AndroidUpdaterBridge;
  }
}

export function isAndroidUpdater(): boolean {
  return typeof window !== 'undefined' && Boolean(window.AmusnawUpdater);
}

export async function getAppVersion(): Promise<string> {
  try {
    return await api.appVersion();
  } catch {
    return window.AmusnawUpdater?.getVersion() ?? '0.0.0';
  }
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const bridge = window.AmusnawUpdater;
  if (!bridge) {
    return api.updateCheck();
  }

  const currentVersion = await getAppVersion();
  return new Promise<UpdateCheckResult>((resolve, reject) => {
    const timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error('Update check timed out.'));
    }, 15_000);

    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<AndroidUpdatePayload>).detail;
      if (!detail) return;
      if (detail.type === 'check_result') {
        cleanup();
        resolve({
          current_version: detail.current_version,
          latest_version: detail.latest_version,
          has_update: detail.has_update,
          asset_name: detail.asset_name,
          asset_url: detail.asset_url,
          asset_size: detail.asset_size,
          sha256_url: detail.sha256_url,
          release_url: detail.release_url,
          notes: detail.notes,
          install_kind: detail.install_kind,
        });
      } else if (detail.type === 'check_error') {
        cleanup();
        reject(new Error(detail.message));
      }
    };

    const cleanup = () => {
      window.clearTimeout(timeout);
      window.removeEventListener('amusnaw:update', onEvent);
    };

    window.addEventListener('amusnaw:update', onEvent);
    bridge.checkForUpdate(currentVersion);
  });
}

export async function installUpdate(
  update: UpdateCheckResult,
  onProgress?: (ev: UpdateProgressEvent) => void,
): Promise<UpdateInstallResult> {
  if (!update.asset_url || !update.asset_name) {
    throw new Error('No compatible installer was found in this release.');
  }

  const bridge = window.AmusnawUpdater;
  if (!bridge) {
    const unlisten = onProgress ? await api.onUpdateProgress(onProgress) : null;
    try {
      return await api.updateInstall(
        update.asset_url,
        update.asset_name,
        update.sha256_url,
      );
    } finally {
      unlisten?.();
    }
  }

  return new Promise<UpdateInstallResult>((resolve, reject) => {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<AndroidUpdatePayload>).detail;
      if (!detail) return;
      if (detail.type === 'progress') {
        onProgress?.({
          stage: detail.stage,
          downloaded: detail.downloaded,
          total: detail.total ?? null,
          percent: detail.percent ?? null,
          message: detail.message,
        });
      } else if (detail.type === 'install_result') {
        window.removeEventListener('amusnaw:update', onEvent);
        resolve({
          status: detail.status,
          message: detail.message,
          saved_path: detail.saved_path ?? null,
        });
      } else if (detail.type === 'install_error') {
        window.removeEventListener('amusnaw:update', onEvent);
        reject(new Error(detail.message));
      }
    };

    window.addEventListener('amusnaw:update', onEvent);
    bridge.downloadAndInstall(
      update.asset_url!,
      update.asset_name!,
      update.sha256_url ?? '',
    );
  });
}

export async function installCachedAndroidApk(): Promise<UpdateInstallResult> {
  const bridge = window.AmusnawUpdater;
  if (!bridge) {
    throw new Error('Cached APK installer is only available on Android.');
  }
  return new Promise<UpdateInstallResult>((resolve, reject) => {
    const onEvent = (e: Event) => {
      const detail = (e as CustomEvent<AndroidUpdatePayload>).detail;
      if (!detail) return;
      if (detail.type === 'install_result') {
        window.removeEventListener('amusnaw:update', onEvent);
        resolve({
          status: detail.status,
          message: detail.message,
          saved_path: detail.saved_path ?? null,
        });
      } else if (detail.type === 'install_error') {
        window.removeEventListener('amusnaw:update', onEvent);
        reject(new Error(detail.message));
      }
    };
    window.addEventListener('amusnaw:update', onEvent);
    bridge.installCachedApk();
  });
}

export async function restartApp(): Promise<void> {
  await api.updateRestart();
}
