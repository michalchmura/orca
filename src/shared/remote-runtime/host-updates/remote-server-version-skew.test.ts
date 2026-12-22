import { expect, it } from 'vitest'
import type { RuntimeStatus } from '../session-graph/runtime-session-contracts'
import {
  REMOTE_SERVER_UPDATE_CAPABILITY,
  type RemoteServerUpdateSupport
} from '../host-catalog/remote-server-update'
import { inspectRemoteServerUpdate } from './remote-server-update-coordinator'
import type { RemoteServerUpdateTransport } from './remote-server-update-entry'
import {
  getRemoteServerNewerThanClientVersion,
  isRemoteServerCurrentButOlderThanClient,
  isRemoteServerOlderThanClientVersion
} from './remote-server-version-skew'

const ORDER = [
  '1.4.316-rc.1+nq.9',
  '1.4.316',
  '1.4.316+nq.1',
  '1.4.316+nq.2',
  '1.4.316+nq.10',
  '1.4.317',
  '1.4.317+nq.1'
]

it('orders fork builds by release first, then by nq number', () => {
  for (const [serverIndex, currentVersion] of ORDER.entries()) {
    for (const [clientIndex, clientVersion] of ORDER.entries()) {
      const pair = `${currentVersion} on ${clientVersion}`
      expect(isRemoteServerOlderThanClientVersion(currentVersion, clientVersion), pair).toBe(
        serverIndex < clientIndex
      )
      expect(getRemoteServerNewerThanClientVersion({ currentVersion, clientVersion }), pair).toBe(
        serverIndex > clientIndex ? clientVersion : null
      )
    }
  }
})

it('ignores build metadata that is not an nq build', () => {
  expect(isRemoteServerOlderThanClientVersion('1.4.316+abc', '1.4.316+def')).toBe(false)
  expect(isRemoteServerOlderThanClientVersion('1.4.316', '1.4.316+nq.x')).toBe(false)
})

const unused = async (): Promise<never> => {
  throw new Error('not used by this check')
}

async function inspect(
  serverVersion: string,
  support: RemoteServerUpdateSupport,
  managed?: Pick<RemoteServerUpdateTransport, 'getManagedStatus' | 'updateManaged'>
) {
  const status: RuntimeStatus = {
    runtimeId: 'runtime-1',
    rendererGraphEpoch: 0,
    graphStatus: 'ready',
    authoritativeWindowId: null,
    liveTabCount: 0,
    liveLeafCount: 0,
    appVersion: serverVersion,
    capabilities: [REMOTE_SERVER_UPDATE_CAPABILITY],
    remoteUpdateSupport: support
  }
  return inspectRemoteServerUpdate(
    {
      id: 'env-1',
      name: 'server',
      createdAt: 0,
      updatedAt: 0,
      lastUsedAt: null,
      runtimeId: null,
      endpoints: [],
      preferredEndpointId: 'endpoint-1',
      ...(managed
        ? {
            orcadDeployment: {
              sshTargetId: 'ssh-1',
              sshTargetGeneration: 1,
              localPort: 41001,
              remotePort: 41002
            }
          }
        : {})
    },
    '1.4.316+nq.24',
    {
      getRuntimeStatus: async () => status,
      getUpdaterStatus: unused,
      check: unused,
      download: unused,
      install: unused,
      wait: unused,
      ...managed
    }
  )
}

const manual: RemoteServerUpdateSupport = {
  installMode: 'unsupported-headless-serve',
  automatic: false,
  reason: 'updater-unavailable',
  manualOnly: true
}
const selfUpdating: RemoteServerUpdateSupport = {
  installMode: 'supervised-headless-serve',
  automatic: true,
  reason: 'available'
}

// The official releases a server's own updater installs have no nq builds to offer.
it.each([manual, selfUpdating])(
  'calls a server behind by nq builds only older, without offering an update (automatic: $automatic)',
  async (support) => {
    const entry = await inspect('1.4.316+nq.21', support)
    expect(entry).toMatchObject({ phase: 'current', targetVersion: '1.4.316+nq.21' })
    expect(isRemoteServerCurrentButOlderThanClient(entry)).toBe(true)
  }
)

it('still asks for a manual update across releases', async () => {
  expect(await inspect('1.4.315+nq.30', manual)).toMatchObject({
    phase: 'manual',
    targetVersion: '1.4.316+nq.24'
  })
})

it.each([manual, selfUpdating])(
  'offers this app’s newer nq build to a server it manages over SSH (automatic: $automatic)',
  async (support) => {
    const managed = {
      getManagedStatus: async () => ({
        environmentId: 'env-1',
        sshTargetId: 'ssh-1',
        activeVersion: 'build-21',
        previousVersion: null,
        activatedAt: null,
        rollbackAvailable: false,
        recovery: null,
        terminals: { liveSessions: 0, startedSinceActivation: 0, daemonProtocolVersion: null },
        migration: null,
        deferredUpdate: null,
        availableUpdate: 'build-24'
      }),
      updateManaged: unused
    }
    const offered = { phase: 'available', targetVersion: '1.4.316+nq.24' }
    expect(await inspect('1.4.316+nq.21', support, managed)).toMatchObject(offered)
    expect(await inspect('1.4.316+nq.24', support, managed)).toMatchObject({ phase: 'current' })
    expect(await inspect('1.4.316+nq.25', support, managed)).toMatchObject({ phase: 'current' })
  }
)
