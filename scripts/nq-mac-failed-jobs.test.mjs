// The Mac failure issue must name the cause: a job that got no GitHub machine ends as `cancelled`, not `failure`.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('nq-mac-failed-jobs.sh', import.meta.url))
const step = (name, conclusion) => ({ name, conclusion })
const job = (name, conclusion, steps = [], run_attempt = 1) => ({ name, conclusion, steps, run_attempt })
const list = (...pages) => {
  const input = pages.map((jobs) => JSON.stringify({ jobs })).join('\n')
  const { status, stdout, stderr } = spawnSync('bash', [script], { input, encoding: 'utf8' })
  assert.equal(status, 0, stderr)
  return stdout
}

test('names a job that got no machine, with its attempt, next to the jobs that failed after it', () => {
  // Modelled on run 51290576155: no machine for the Intel build and for the check of the published app.
  const out = list(
    [
      job('plan', 'success', [step('Set up job', 'success')], 1),
      job('updater', 'skipped'),
      job('build (x64)', 'cancelled', [], 2),
      job('build (arm64)', 'success', [step('Set up job', 'success')])
    ],
    [
      job('vouch (x64)', 'failure', [step('Set up job', 'success'), step('Run actions/download-artifact', 'failure')], 2),
      job('verify-release', 'cancelled', [], 2)
    ]
  )
  assert.equal(
    out,
    '- **build (x64)** → got no GitHub machine in attempt 2, so none of its steps ran\n' +
      '- **vouch (x64)** → step: Run actions/download-artifact\n' +
      '- **verify-release** → got no GitHub machine in attempt 2, so none of its steps ran\n'
  )
})

test('a job that was stopped while it ran did have a machine', () => {
  assert.equal(list([job('build (x64)', 'cancelled', [step('Build the app', 'cancelled')])]), '')
})

test('a run without failures names nothing', () => {
  assert.equal(list([job('plan', 'success', [step('Set up job', 'success')]), job('updater', 'skipped')]), '')
})

test('unreadable job data is an error, not an empty list', () => {
  assert.notEqual(spawnSync('bash', [script], { input: 'not json', encoding: 'utf8' }).status, 0)
})
