import type { z } from 'zod'
import type { ApprovalAnswerParams } from '#shared/rpc-contract/orchestration/orchestration-approval-answer-params'
import { OrchestrationError } from '../../../../orchestration/orchestration-error'
import { isAgentRpcCaller } from '../../../callers/rpc-caller-identity'
import { ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY } from '#shared/orchestration/orchestration-runtime-capabilities'
import type { OrchestrationAccessRuleInput } from './orchestration-method-access'
import type { RpcContext } from '../../../core'
import { activeCreatorDispatch } from '../../../../orchestration/workers/reports/dispatch-report-mailbox'
import { currentRunCoordinatorOrcaSessionId } from '../../../../orchestration/db/runs/run-coordinator-orca-session'
import { runBoundToCoordinator } from '../../../../orchestration/addressing/orchestration-caller-identity'
import { getRemoteDispatch } from '../../../../orchestration/db/remote-owned/remote-dispatch-records'
import { isEquivalentPaneKey } from '../../../../orchestration/db/pane-key-match'
import { parseOrcaSessionAddress } from '../../../../../../shared/agent-session/identity/orca-session-address'

/** A person, proven by the transport: the desktop app's own IPC, a phone's pairing, or a paired
 *  window that says so; never the orca CLI, an agent session, or a paired Orca's forwarded call. */
export function isPersonCaller(
  ctx: Pick<RpcContext, 'caller' | 'orchestrationCaller' | 'clientKind' | 'clientCapabilities'>
): boolean {
  return (
    ctx.caller?.kind === 'desktop' ||
    (ctx.caller?.kind === 'paired-device' &&
      !isAgentRpcCaller(ctx.caller) &&
      ctx.orchestrationCaller === undefined &&
      // Only the phone app holds a phone's pairing; a paired window says it is one.
      (ctx.clientKind === 'mobile' ||
        ctx.clientCapabilities?.includes(ORCHESTRATION_PERSON_APPROVALS_CLIENT_CAPABILITY) ===
          true))
  )
}

export type WorkerApprovalAccess = { answeredBy: 'person' | 'coordinator'; reason: string | null }

/** Approve once requires a person, or an agent caller when the user's setting is on (here, or on
 *  the paired computer coordinating this Run); allow for this session always requires a person;
 *  deny allows an agent or a person. A person is proven by the transport: the desktop app's own
 *  IPC, a phone's pairing, or a paired window that says so; the orca CLI never does, so an older
 *  CLI fails closed. An agent session and a paired Orca's forwarded call are agents. */
export function workerApprovalAccess({
  params,
  ctx
}: OrchestrationAccessRuleInput<z.infer<typeof ApprovalAnswerParams>>): WorkerApprovalAccess {
  const person = isPersonCaller(ctx)
  if (params.decision === 'allowForSession' && !person) {
    throw new OrchestrationError(
      'approval_requires_person',
      `Only a person can allow ${params.prompt} for this session, from Orca or the worker itself. You can allow it once or deny it with a reason, or leave it for the person.`,
      { effectsApplied: false }
    )
  }
  const reason = params.reason?.trim() || null
  const coordinatorAllowed =
    ctx.runtime.parts.orchestration.coordinatorApprovalsEnabled() ||
    (!isAgentRpcCaller(ctx.caller) &&
      ctx.orchestrationCaller?.kind === 'peer' &&
      ctx.orchestrationCaller.coordinatorApprovalsEnabled === true)
  // Without a reason it is not a coordinator's approve.
  if (params.decision === 'allow' && !person && !(reason && coordinatorAllowed)) {
    throw new OrchestrationError(
      'approval_requires_person',
      `Only a person can allow ${params.prompt}, from Orca or the worker itself. You can deny it with a reason, or leave it for the person.`,
      { effectsApplied: false }
    )
  }
  if (params.decision === 'allow' && !person && !isProvenCoordinatorOf(ctx, params.dispatch)) {
    throw new OrchestrationError(
      'approval_requires_person',
      `Only this worker's coordinator, from its own chat, or a person can allow ${params.prompt}. You can deny it with a reason, or leave it for the person.`,
      { effectsApplied: false }
    )
  }
  if (!person && !reason) {
    throw new OrchestrationError(
      'invalid_argument',
      'Missing --reason: tell the worker what to do instead.',
      { effectsApplied: false }
    )
  }
  return { answeredBy: person ? 'person' : 'coordinator', reason }
}

/** A paired Orca is held to the Run it coordinates here by its pairing. A local agent must be the
 *  dispatch's coordinator, never its worker, proven by its own launch secret: a chat's spawn token
 *  or a terminal's launch token, never a session id or handle alone. */
function isProvenCoordinatorOf(ctx: RpcContext, dispatchId: string): boolean {
  const caller = ctx.orchestrationCaller
  if (caller?.kind === 'peer') {
    return true
  }
  const terminal = ctx.orchestrationCompatibilityCallerAuthority
  const proven = caller?.launchProven
    ? {
        handles: [caller.address, caller.terminalHandle],
        orcaSessionId: caller.orcaSessionId,
        paneKey: caller.paneKey
      }
    : !caller && terminal
      ? { handles: [terminal.terminalHandle], orcaSessionId: null, paneKey: terminal.paneKey }
      : null
  if (!proven) {
    return false
  }
  const db = ctx.runtime.parts.orchestration.getOrchestrationDb()
  const dispatch = db.dispatches.getDispatchContextById(dispatchId)
  // A worker a paired server owns runs there; this Orca keeps only the Run it belongs to.
  const remoteRunId = dispatch ? undefined : getRemoteDispatch(db, dispatchId)?.run_id
  if (!dispatch?.assignee_handle && !remoteRunId) {
    return false
  }
  const names = (handle: string | null | undefined, paneKey?: string | null): boolean =>
    !!handle &&
    (proven.handles.includes(handle) ||
      (proven.orcaSessionId !== null && parseOrcaSessionAddress(handle) === proven.orcaSessionId) ||
      (!!paneKey && proven.paneKey !== null && isEquivalentPaneKey(paneKey, proven.paneKey)))
  if (dispatch && names(dispatch.assignee_handle, dispatch.assignee_pane_key)) {
    return false
  }
  const creator = dispatch && activeCreatorDispatch(db, dispatch)
  if (creator) {
    return names(creator.assignee_handle, creator.assignee_pane_key)
  }
  const run = db.runs.getRun(dispatch?.run_id ?? remoteRunId ?? '')
  return (
    !!run &&
    run.legacy !== 1 &&
    (runBoundToCoordinator(run, {
      terminalHandle: proven.handles[0] ?? null,
      paneKey: proven.paneKey,
      orcaSessionId: proven.orcaSessionId
    }) ||
      names(run.coordinator_handle) ||
      (proven.orcaSessionId !== null &&
        currentRunCoordinatorOrcaSessionId(run) === proven.orcaSessionId))
  )
}
