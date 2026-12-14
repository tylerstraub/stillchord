// Trial-only controls. Never compiled into the ordinary Beacon package.
module beacon::cost;

use sui::clock::Clock;
use sui::coin::Coin;
use sui::balance::Balance;
use sui::sui::SUI;

public struct Binding has key {
    id: UID,
    controller: address,
    generation: u64,
    public_key: vector<u8>,
}

public struct Directory has key { id: UID, entries: vector<ID> }
public struct Packet has key { id: UID, data: vector<u8> }
public struct Refund has key { id: UID, funds: Balance<SUI>, recipient: address, due: u64 }

fun binding(public_key: vector<u8>, ctx: &mut TxContext): Binding {
    assert!(public_key.length() == 32, 1);
    Binding { id: object::new(ctx), controller: ctx.sender(), generation: 0, public_key }
}

public fun register(public_key: vector<u8>, ctx: &mut TxContext) {
    transfer::share_object(binding(public_key, ctx));
}

public fun directory(ctx: &mut TxContext) {
    transfer::share_object(Directory { id: object::new(ctx), entries: vector[] });
}

public fun indexed(d: &mut Directory, public_key: vector<u8>, ctx: &mut TxContext) {
    let b = binding(public_key, ctx);
    d.entries.push_back(object::id(&b));
    transfer::share_object(b);
}

public fun rotate(b: &mut Binding, expected: u64, next: vector<u8>, ctx: &TxContext) {
    assert!(ctx.sender() == b.controller, 2);
    assert!(b.generation == expected, 3);
    assert!(next.length() == 32, 1);
    b.public_key = next;
    b.generation = expected + 1;
}

public fun store(data: vector<u8>, ctx: &mut TxContext) {
    transfer::transfer(Packet { id: object::new(ctx), data }, ctx.sender());
}

public fun remove(packet: Packet) {
    let Packet { id, data: _ } = packet;
    id.delete();
}

public fun hold(funds: Coin<SUI>, clock: &Clock, ctx: &mut TxContext) {
    transfer::share_object(Refund {
        id: object::new(ctx), funds: funds.into_balance(), recipient: ctx.sender(), due: clock.timestamp_ms() + 3000,
    });
}

public fun recover(r: Refund, clock: &Clock, ctx: &mut TxContext) {
    assert!(clock.timestamp_ms() >= r.due, 4);
    let Refund { id, funds, recipient, due: _ } = r;
    id.delete();
    transfer::public_transfer(funds.into_coin(ctx), recipient);
}

// Give each genesis gas coin a previous storage rebate before comparing calls.
public fun warm() {}
