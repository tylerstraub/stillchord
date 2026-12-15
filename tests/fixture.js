// Local-only Wrangler entrypoint. Excluded from the production module graph.
import { Operations } from '../relay/operations.js'
export { default, Radio } from '../relay/worker.js'
export class Fixture extends Operations {
  async discord(code, redirect) {
    if (
      new URL(redirect).hostname !== '127.0.0.1' ||
      !['101', '202', '303'].includes(code)
    )
      throw Error()
    return { id: code, username: 'Pilot' + code }
  }
}
