import { SuiGrpcClient } from '@mysten/sui/grpc'
import type { NoticeSource } from './clients.js'
import { isNotice, type Assembly } from './notice.js'

const address = /^0x[0-9a-f]{64}$/

function integer(value: unknown): number {
  if (typeof value !== 'string' || !/^(0|[1-9][0-9]*)$/.test(value) ||
      !Number.isSafeInteger(Number(value))) throw new Error('Invalid Beacon integer')
  return Number(value)
}

// The object ID identifies a standalone bulletin. Never resolve it by display name.
export function localnetSource(chain: string, packageId: string, id: string): NoticeSource {
  if (!address.test(packageId) || !address.test(id)) throw new Error('Expected full object IDs')
  const client = new SuiGrpcClient({ network: 'localnet', baseUrl: 'http://127.0.0.1:9000' })
  return {
    async current(scope: Assembly) {
      if (scope.network !== chain || scope.tenant !== 'standalone' || scope.assembly !== id)
        return undefined
      const { chainIdentifier } = await client.getChainIdentifier()
      if (chainIdentifier !== chain) throw new Error('Wrong Localnet genesis')
      const { object } = await client.getObject({ objectId: id, include: { json: true } })
      const fields = object.json
      if (object.objectId !== id || object.owner.$kind !== 'Shared' ||
          object.type !== packageId + '::beacon::Beacon' || fields?.id !== id ||
          typeof fields.controller !== 'string' || !address.test(fields.controller))
        throw new Error('Unexpected Beacon object')
      const expires_ms = integer(fields.expires_ms)
      if (expires_ms === 0) return undefined
      const record = {
        ...scope, protocol: 'stillchord/0.1-draft', kind: 'market.notice',
        publisher: fields.controller, revision: integer(fields.revision),
        issued_ms: integer(fields.issued_ms), expires_ms,
        language: 'en', title: fields.title, body: fields.body, services: fields.services
      }
      if (!isNotice(record)) throw new Error('Unsupported notice content')
      return { controller: fields.controller, record }
    }
  }
}
