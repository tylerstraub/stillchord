// Draft notice scope. The assembly field is a fixture slug or standalone Beacon ID.
// No binding to a Frontier Assembly, Section or Entity has been established.
export interface Assembly {
  network: string
  tenant: string
  assembly: string
}

export interface Notice extends Assembly {
  protocol: 'stillchord/0.1-draft'
  kind: 'market.notice'
  publisher: string
  revision: number
  issued_ms: number
  expires_ms: number
  language: string
  title: string
  body: string
  services: string[]
}

const identifier = /^[a-zA-Z0-9._:-]{1,128}$/
const fields = ['protocol', 'kind', 'network', 'tenant', 'assembly', 'publisher',
  'revision', 'issued_ms', 'expires_ms', 'language', 'title', 'body', 'services']

function plain(value: unknown, maxBytes: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 &&
    !/[\p{Cc}\p{Cs}\p{Bidi_Control}]/u.test(value) &&
    new TextEncoder().encode(value).length <= maxBytes
}

export function isNotice(value: unknown): value is Notice {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const n = value as Record<string, unknown>
  const integer = (v: unknown): v is number =>
    typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
  return Object.keys(n).length === fields.length && fields.every(k => Object.hasOwn(n, k)) &&
    n.protocol === 'stillchord/0.1-draft' && n.kind === 'market.notice' &&
    [n.network, n.tenant, n.assembly, n.publisher].every(v =>
      typeof v === 'string' && identifier.test(v)) &&
    integer(n.revision) && n.revision > 0 &&
    integer(n.issued_ms) && integer(n.expires_ms) && n.issued_ms < n.expires_ms &&
    typeof n.language === 'string' && /^[a-z]{2,3}(-[a-zA-Z0-9]{1,8})*$/.test(n.language) &&
    plain(n.title, 120) && plain(n.body, 1024) &&
    Array.isArray(n.services) && n.services.length <= 16 &&
    new Set(n.services).size === n.services.length &&
    [...n.services].every(v => typeof v === 'string' && identifier.test(v))
}

export function scopeKey(s: Assembly): string {
  return JSON.stringify([s.network, s.tenant, s.assembly])
}
