import { compareAppVersions, isValidAppVersion } from '../../app-lifecycle/identity/app-version'

/** The fork's build number in `1.4.316+nq.24`; 0 for an official build. */
export function forkBuildNumber(version: string): number {
  return Number(version.match(/\+nq\.(\d+)$/)?.[1] ?? 0)
}

/** Semver order, then the fork's `+nq.N`, which semver and compareAppVersions ignore. */
export function compareServerSkew(left: string, right: string): number {
  return compareAppVersions(left, right) || forkBuildNumber(left) - forkBuildNumber(right)
}

/** Whether the remote host runs an older Orca version than this client. */
export function isRemoteServerOlderThanClientVersion(
  hostVersion: string | null | undefined,
  clientVersion: string | null | undefined
): boolean {
  const currentVersion = hostVersion?.trim() || null
  const localVersion = clientVersion?.trim() || null
  return (
    currentVersion !== null &&
    localVersion !== null &&
    isValidAppVersion(currentVersion) &&
    isValidAppVersion(localVersion) &&
    compareServerSkew(currentVersion, localVersion) < 0
  )
}

/** Behind this app only by fork builds of one release, which no official update can close. */
export function isRemoteServerOlderForkBuild(
  hostVersion: string | null,
  clientVersion: string
): boolean {
  return (
    hostVersion !== null &&
    isRemoteServerOlderThanClientVersion(hostVersion, clientVersion) &&
    compareAppVersions(hostVersion, clientVersion) === 0
  )
}

/** How a server with nothing to install reads: its phase and the version it is heading to. */
export function restingRemoteServerVersion(entry: {
  currentVersion: string | null
  clientVersion?: string | null
}): { phase: 'current' | 'manual'; targetVersion: string | null } {
  const { currentVersion, clientVersion } = entry
  if (
    !currentVersion ||
    !clientVersion ||
    !isValidAppVersion(currentVersion) ||
    !isValidAppVersion(clientVersion)
  ) {
    return { phase: 'manual', targetVersion: null }
  }
  if (compareAppVersions(currentVersion, clientVersion) < 0) {
    return { phase: 'manual', targetVersion: clientVersion }
  }
  return {
    phase: 'current',
    // A newer server is not heading to this app's version; offering it would read as a downgrade.
    // One behind only by fork builds has no official release to head to.
    targetVersion:
      compareServerSkew(currentVersion, clientVersion) === 0 ? clientVersion : currentVersion
  }
}

/** This app's version when the server runs a newer one; updating the server can't close that gap. */
export function getRemoteServerNewerThanClientVersion(entry: {
  currentVersion: string | null
  clientVersion?: string | null
}): string | null {
  const { currentVersion, clientVersion } = entry
  return currentVersion &&
    clientVersion &&
    isValidAppVersion(currentVersion) &&
    isValidAppVersion(clientVersion) &&
    compareServerSkew(currentVersion, clientVersion) > 0
    ? clientVersion
    : null
}

/** A server whose own check found nothing while it is behind this app: at rest, but not "up to date". */
export function isRemoteServerCurrentButOlderThanClient(entry: {
  phase: string
  currentVersion: string | null
  clientVersion?: string | null
}): boolean {
  return (
    entry.phase === 'current' &&
    isRemoteServerOlderThanClientVersion(entry.currentVersion, entry.clientVersion)
  )
}
