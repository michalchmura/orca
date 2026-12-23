// A made-up model for a real Codex CLI, so its limits can be simulated: answers over the Responses API,
// runs a `run: <command>` line of the last message, and is limited until the time in <limit file>.
//   node nq-codex-model-stub.mjs <port file> <request log> <limit file>
// {task} and {dispatch} in the command are the ones the message names.
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
const [portFile, log, limitFile] = process.argv.slice(2)
createServer((request, response) => {
  let text = ''
  request.on('data', (chunk) => (text += chunk))
  request.on('end', () => {
    if (!request.url.includes('/responses')) { response.writeHead(404).end('{}'); return }
    const body = text ? JSON.parse(text) : {}
    const until = existsSync(limitFile) ? Number(readFileSync(limitFile, 'utf8')) : 0
    const limited = Date.now() / 1000 < until
    appendFileSync(log, `${JSON.stringify({ limited, input: body.input, tools: (body.tools ?? []).map((t) => t.name ?? t.type) })}\n`)
    if (limited) {
      response.writeHead(429, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ error: { type: 'usage_limit_reached', message: 'The usage limit has been reached', plan_type: 'pro', resets_at: until } }))
      return
    }
    const last = body.input?.at(-1)
    const said = last?.role === 'user' ? (last.content ?? []).map((part) => part.text ?? '').join('\n') : ''
    const command = /^\s*run: (.*)$/m
      .exec(said)?.[1]
      .replace('{task}', /\btask_\w+/.exec(said)?.[0] ?? '')
      .replace('{dispatch}', /\bctx_\w+/.exec(said)?.[0] ?? '')
    const id = `r${Date.now()}`
    const item = command
      ? { type: 'function_call', id: `f${id}`, call_id: `c${id}`, name: 'exec_command', arguments: JSON.stringify({ cmd: command }) }
      : { type: 'message', id: `m${id}`, role: 'assistant', content: [{ type: 'output_text', text: 'codex answered' }] }
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    const send = (event) => response.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`)
    send({ type: 'response.created', response: { id } })
    send({ type: 'response.output_item.done', output_index: 0, item })
    send({ type: 'response.completed', response: { id, usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } })
    response.end()
  })
}).listen(0, '127.0.0.1', function () { writeFileSync(portFile, String(this.address().port)) })
