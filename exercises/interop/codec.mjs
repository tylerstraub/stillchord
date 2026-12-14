// Isolated experiment. Only resolve two preconfigured did:example identities.
import { Message } from 'didcomm-node';

function document(x) {
  const id = 'did:example:' + Buffer.from(x, 'base64url').toString('hex');
  const method = id + '#key-1';
  return {
    id, authentication: [method], keyAgreement: [], service: [],
    verificationMethod: [{
      id: method, type: 'JsonWebKey2020', controller: id,
      publicKeyJwk: { kty: 'OKP', crv: 'Ed25519', x },
    }],
  };
}

const resolver = doc => ({ resolve: async id => id === doc.id ? doc : null });
const noSecrets = { get_secret: async () => null, find_secrets: async () => [] };

export async function pack(object, key) {
  const privateKeyJwk = key.export({ format: 'jwk' });
  const doc = document(privateKeyJwk.x);
  const id = doc.authentication[0];
  const secrets = {
    get_secret: async name => name === id ? { id, type: 'JsonWebKey2020', privateKeyJwk } : null,
    find_secrets: async names => names.filter(name => name === id),
  };
  const msg = new Message(object);
  try {
    const [wire] = await msg.pack_signed(id, resolver(doc), secrets);
    return wire;
  } finally { msg.free(); }
}

export async function unpack(wire, peer) {
  const doc = document(peer);
  const [msg, meta] = await Message.unpack(wire, resolver(doc), noSecrets, {});
  try {
    if (!meta.non_repudiation || meta.sign_from !== doc.authentication[0])
      throw new Error('signature');
    return msg.as_value();
  } finally { msg.free(); }
}
