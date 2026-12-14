/// A standalone STILLCHORD bulletin identified by its own shared object ID.
/// The controller speaks for this bulletin only, never for a Frontier asset.
module beacon::beacon;

use std::string::String;
use sui::clock::Clock;

const EController: u64 = 0;
const ERevision: u64 = 1;
const ELifetime: u64 = 2;
const EContent: u64 = 3;
const ERecipient: u64 = 4;

public struct Beacon has key {
    id: UID,
    controller: address,
    revision: u64,
    issued_ms: u64,
    expires_ms: u64,
    title: String,
    body: String,
    services: vector<String>,
}

fun new(ctx: &mut TxContext): Beacon {
    Beacon {
        id: object::new(ctx),
        controller: ctx.sender(),
        revision: 0,
        issued_ms: 0,
        expires_ms: 0,
        title: b"".to_string(),
        body: b"".to_string(),
        services: vector[],
    }
}

public fun create(ctx: &mut TxContext) {
    transfer::share_object(new(ctx));
}

fun authorize(b: &Beacon, expected: u64, ctx: &TxContext) {
    assert!(ctx.sender() == b.controller, EController);
    assert!(expected == b.revision, ERevision);
}

public fun publish(
    b: &mut Beacon,
    expected: u64,
    title: String,
    body: String,
    services: vector<String>,
    ttl_ms: u64,
    clock: &Clock,
    ctx: &TxContext,
) {
    authorize(b, expected, ctx);
    let now = clock.timestamp_ms();
    assert!(ttl_ms > 0 && ttl_ms <= 9007199254740991 - now, ELifetime);
    assert!(title.length() > 0 && title.length() <= 120, EContent);
    assert!(body.length() > 0 && body.length() <= 1024, EContent);
    assert!(services.length() <= 16, EContent);
    let mut i = 0;
    while (i < services.length()) {
        assert!(services[i].length() > 0 && services[i].length() <= 128, EContent);
        let mut j = 0;
        while (j < i) {
            assert!(services[j] != services[i], EContent);
            j = j + 1;
        };
        i = i + 1;
    };
    b.revision = expected + 1;
    b.issued_ms = now;
    b.expires_ms = now + ttl_ms;
    b.title = title;
    b.body = body;
    b.services = services;
}

public fun withdraw(b: &mut Beacon, expected: u64, ctx: &TxContext) {
    authorize(b, expected, ctx);
    b.revision = expected + 1;
    b.issued_ms = 0;
    b.expires_ms = 0;
    b.title = b"".to_string();
    b.body = b"".to_string();
    b.services = vector[];
}

public fun handover(b: &mut Beacon, expected: u64, next: address, ctx: &TxContext) {
    assert!(next != @0x0 && next != b.controller, ERecipient);
    withdraw(b, expected, ctx);
    b.controller = next;
}

public fun is_active(b: &Beacon, clock: &Clock): bool {
    let now = clock.timestamp_ms();
    b.issued_ms <= now && now < b.expires_ms
}

public fun revision(b: &Beacon): u64 { b.revision }

#[test_only]
public fun fixture(ctx: &mut TxContext): Beacon { new(ctx) }
