// Local-only Wrangler entrypoint. Excluded from the production module graph.
import { Operations } from '../relay/operations.js'
export { default, Radio } from '../relay/worker.js'
export class Fixture extends Operations {
  webSocketMessage(ws, raw) {
    super.webSocketMessage(ws, raw)
    if (this.env.RECOVERY_TEST === 'yes' && typeof raw === 'string') {
      const msg = JSON.parse(raw)
      // Simulate a transport retry of identical encrypted bytes.
      if (
        msg.type === 'frame' &&
        this.read().channels[msg.channel]?.name === 'Another'
      )
        super.webSocketMessage(ws, raw)
    }
  }
  send(ws, body) {
    if (
      this.env.RECOVERY_TEST === 'yes' &&
      body.type === 'frame' &&
      body.seq === 1 &&
      this.read().channels[body.channel]?.name === 'Another'
    ) {
      ws.close(1011, 'Simulated lost acknowledgement')
      return
    }
    super.send(ws, body)
  }
  async discord(code, redirect) {
    if (
      new URL(redirect).hostname !== '127.0.0.1' ||
      !['101', '202', '303'].includes(code)
    )
      throw Error()
    return { id: code, username: 'Pilot' + code }
  }
}
