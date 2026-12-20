import { useEffect } from 'react'
import { installWorkspaceScreenRecorder } from './workspace-screen-recorder'

export function WorkspaceScreenRecorderGate(): null {
  useEffect(() => installWorkspaceScreenRecorder(), [])
  return null
}
