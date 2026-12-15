// A connected client has no MLS state or network lifecycle of its own.
import schema from '../stillchord_contract/commands.json' with { type: 'json' }
import { validate, fail } from './args.mjs'
import { choose, registry, root } from './store.mjs'
import { errorResult, exchange, invoke } from './ipc.mjs'

export function select(as = process.env.STILLCHORD_CHARACTER, home) {
  if (as !== undefined && (typeof as !== 'string' || !as.trim()))
    fail('invalid_arguments', 'Invalid character binding')
  return choose(registry(root(home)), as, { character: true })
}

export class RadioError extends Error {
  constructor(response) {
    super(response.error.message)
    this.name = 'RadioError'
    this.code = response.error.code
    this.response = response
  }
}

function transportError(op, error) {
  return new RadioError(errorResult(op, error))
}

// One response is one bounded page. Iteration never follows a cursor or
// acknowledges any item. Metadata remains accessible even on empty pages.
class Result {
  constructor(response) {
    this.response = response
    this.data = response.data
    this.page = response.page
    this.coverage = response.coverage
    this.items = response.data.items ?? []
  }

  get length() {
    return this.items.length
  }

  [Symbol.iterator]() {
    return this.items[Symbol.iterator]()
  }
}

export class Radio {
  #binding
  #consumer

  constructor({ character, consumer = 'primary', home } = {}) {
    try {
      validate('status', { consumer })
      this.#binding = select(character, home)
      this.#consumer = consumer
    } catch (error) {
      throw transportError('select', error)
    }
  }

  get character() {
    return this.#binding.id
  }
  get consumer() {
    return this.#consumer
  }

  // Application failures retain their wire envelope. Transport failures
  // throw because the caller never received an authoritative result.
  async request(op, args = {}) {
    try {
      if (['owner', 'stream'].includes(schema.commands[op]?.kind))
        fail('invalid_arguments', 'Expected a finite connected operation.')
      validate(op, args)
      if (schema.commands[op].options.includes('consumer'))
        args = { consumer: this.#consumer, ...args }
    } catch (error) {
      return errorResult(op, error)
    }
    try {
      return await invoke(this.#binding, op, args)
    } catch (error) {
      throw transportError(op, error)
    }
  }

  async #result(op, args) {
    const result = await this.request(op, args)
    if (!result.ok) throw new RadioError(result)
    return new Result(result)
  }

  status(options) {
    return this.#result('status', options)
  }
  channels(options) {
    return this.#result('channels', options)
  }
  roster(channel, options) {
    if (channel?.cursor && options === undefined)
      return this.#result('roster', channel)
    return this.#result('roster', { ...options, channel })
  }
  inbox(options) {
    return this.#result('inbox', options)
  }
  history(channel, options) {
    if (channel?.cursor && options === undefined)
      return this.#result('history', channel)
    return this.#result('history', { ...options, channel })
  }
  message(channel, id, options) {
    if (channel?.cursor && id === undefined && options === undefined)
      return this.#result('message', channel)
    return this.#result('message', { ...options, channel, id })
  }
  ack(channel, options) {
    return this.#result('ack', { ...options, channel })
  }
  broadcast(channel, text, options) {
    return this.#result('broadcast', { ...options, channel, text })
  }
  hail(channel, to, text, options) {
    return this.#result('hail', {
      ...options,
      channel,
      to: typeof to === 'string' ? [to] : to,
      text,
    })
  }
  reply(channel, id, text, options) {
    const args = { ...options, channel, id, text }
    if (typeof args.to === 'string') args.to = [args.to]
    return this.#result('reply', args)
  }
  receipt(operation_id, options) {
    if (operation_id?.cursor && options === undefined)
      return this.#result('receipt', operation_id)
    return this.#result('receipt', { ...options, operation_id })
  }
  receipts(options) {
    return this.#result('receipts', options)
  }
  setStatus(text, options) {
    return this.#result('status.set', { ...options, text })
  }
  clearStatus(options) {
    return this.#result('status.clear', options)
  }

  // Support cancellation while waiting for the next notification, including
  // iterator.return() from a different task while the radio is quiet.
  events(args = {}, { signal } = {}) {
    const stop = new AbortController()
    const cancel = signal ? AbortSignal.any([stop.signal, signal]) : stop.signal
    const source = exchange(this.#binding, 'events', args, cancel)
    let started = false
    let pending = false
    return {
      [Symbol.asyncIterator]() {
        return this
      },
      async next() {
        if (pending)
          throw transportError('events', {
            code: 'busy',
            message: 'Await the current event first.',
          })
        pending = true
        try {
          if (!started) {
            validate('events', args)
            started = true
          }
          const record = await source.next()
          if (record.value?.ok === false) {
            await source.return()
            throw new RadioError(record.value)
          }
          return record
        } catch (error) {
          if (error instanceof RadioError) throw error
          throw transportError('events', error)
        } finally {
          pending = false
        }
      },
      return() {
        stop.abort()
        return source.return()
      },
    }
  }
}
