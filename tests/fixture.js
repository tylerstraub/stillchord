// Local-only network fixture. Never included in the production Worker graph.
import { Operations } from '../relay/operations.js'
export { default } from '../relay/worker.js'

export class Fixture extends Operations {
  async discord(code, redirect) {
    if (
      new URL(redirect).hostname !== '127.0.0.1' ||
      !['101', '202'].includes(code)
    )
      throw Error('Fixture identity unavailable')
    return { id: code, username: 'Pilot' + code }
  }
}
