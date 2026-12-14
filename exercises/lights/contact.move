// Disposable Trial 04 service. No Frontier asset or directory.
module beacon::contact;

public struct Contact has key {
    id: UID,
    controller: address,
    generation: u64,
    key_bytes: vector<u8>,
    port: u16,
    fingerprint: vector<u8>,
}

fun validate(key_bytes: &vector<u8>, port: u16, fingerprint: &vector<u8>) {
    assert!(key_bytes.length() == 32 && port > 0 && fingerprint.length() == 32, 1);
}

public fun create(key_bytes: vector<u8>, port: u16, fingerprint: vector<u8>, ctx: &mut TxContext) {
    validate(&key_bytes, port, &fingerprint);
    transfer::share_object(Contact {
        id: object::new(ctx), controller: ctx.sender(), generation: 0, key_bytes, port, fingerprint,
    });
}

public fun handover(
    c: &mut Contact, expected: u64, next: address, key_bytes: vector<u8>,
    port: u16, fingerprint: vector<u8>, ctx: &TxContext,
) {
    assert!(c.controller == ctx.sender(), 2);
    assert!(c.generation == expected && next != @0x0, 3);
    validate(&key_bytes, port, &fingerprint);
    c.controller = next;
    c.generation = expected + 1;
    c.key_bytes = key_bytes;
    c.port = port;
    c.fingerprint = fingerprint;
}
