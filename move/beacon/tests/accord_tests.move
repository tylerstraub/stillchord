#[test_only]
module beacon::accord_tests;

// Small executable model for Sui Clock and linear resources. This entire
// module, including the simulated warehouse, is excluded from publication.
use sui::balance::{Self, Balance};
use sui::clock::{Self, Clock};
use sui::test_scenario;

const EDeadline: u64 = 1;
const EClosed: u64 = 2;
const EActor: u64 = 3;
const ELot: u64 = 4;

public struct TestUnit has drop {}
public struct TestAlloy has drop {}
public struct Order {
    held: Balance<TestUnit>,
    stored: Balance<TestAlloy>,
    due: u64,
    accepted: bool,
}

fun open(clock: &Clock): Order {
    Order {
        held: balance::create_for_testing(15),
        stored: balance::zero(),
        due: clock.timestamp_ms() + 600000,
        accepted: false,
    }
}

fun accept(o: &mut Order, clock: &Clock, ctx: &TxContext) {
    assert!(ctx.sender() == @0x17, EActor);
    assert!(!o.accepted && o.held.value() > 0, EClosed);
    assert!(clock.timestamp_ms() < o.due, EDeadline);
    o.accepted = true;
    o.due = clock.timestamp_ms() + 10800000;
}

fun deposit(o: &mut Order, lot: Balance<TestAlloy>, clock: &Clock, ctx: &TxContext): Balance<TestUnit> {
    assert!(ctx.sender() == @0x17, EActor);
    assert!(o.accepted && o.held.value() > 0, EClosed);
    assert!(clock.timestamp_ms() < o.due, EDeadline);
    assert!(lot.value() == 100, ELot);
    o.stored.join(lot);
    o.held.withdraw_all()
}

fun close(o: &mut Order, clock: &Clock): Balance<TestUnit> {
    assert!(clock.timestamp_ms() >= o.due, EDeadline);
    assert!(o.held.value() > 0, EClosed);
    o.held.withdraw_all()
}

fun finish(o: Order, stored_units: u64) {
    let Order { held, stored, .. } = o;
    held.destroy_zero();
    assert!(stored.destroy_for_testing() == stored_units);
}

#[test]
fun paid() {
    let mut s = test_scenario::begin(@0x17);
    let mut o = open(clock::borrow());
    let builder = s.ctx_builder().increment_clock_timestamp(599999);
    s.next_with_context(builder);
    accept(&mut o, clock::borrow(), s.ctx());
    let builder = s.ctx_builder().increment_clock_timestamp(10799999);
    s.next_with_context(builder);
    let reward = deposit(&mut o, balance::create_for_testing(100), clock::borrow(), s.ctx());
    assert!(reward.destroy_for_testing() == 15);
    finish(o, 100);
    s.end();
}

#[test]
fun recovered() {
    let mut s = test_scenario::begin(@0x17);
    let mut o = open(clock::borrow());
    accept(&mut o, clock::borrow(), s.ctx());
    let builder = s.ctx_builder().increment_clock_timestamp(10800000);
    s.next_with_context(builder);
    let refund = close(&mut o, clock::borrow());
    assert!(refund.destroy_for_testing() == 15);
    finish(o, 0);
    s.end();
}

#[test, expected_failure(abort_code = EDeadline)]
fun acceptance_cutoff() {
    let mut s = test_scenario::begin(@0x17);
    let mut o = open(clock::borrow());
    let builder = s.ctx_builder().increment_clock_timestamp(600000);
    s.next_with_context(builder);
    accept(&mut o, clock::borrow(), s.ctx());
    abort 99
}

#[test, expected_failure(abort_code = EDeadline)]
fun delivery_cutoff() {
    let mut s = test_scenario::begin(@0x17);
    let mut o = open(clock::borrow());
    accept(&mut o, clock::borrow(), s.ctx());
    let builder = s.ctx_builder().increment_clock_timestamp(10800000);
    s.next_with_context(builder);
    let _reward = deposit(&mut o, balance::create_for_testing(100), clock::borrow(), s.ctx());
    abort 99
}

#[test, expected_failure(abort_code = EClosed)]
fun duplicate() {
    let mut s = test_scenario::begin(@0x17);
    let mut o = open(clock::borrow());
    accept(&mut o, clock::borrow(), s.ctx());
    let _reward = deposit(&mut o, balance::create_for_testing(100), clock::borrow(), s.ctx());
    let _again = deposit(&mut o, balance::create_for_testing(100), clock::borrow(), s.ctx());
    abort 99
}
