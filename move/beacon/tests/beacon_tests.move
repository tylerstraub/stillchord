#[test_only]
module beacon::beacon_tests;

use beacon::beacon::{Self, Beacon};
use sui::clock::{Self, Clock};
use std::unit_test::destroy;
use sui::test_scenario;

fun announce(b: &mut Beacon, rev: u64, clock: &Clock, ctx: &TxContext) {
    beacon::publish(b, rev, b"Terminal 59".to_string(), b"Open".to_string(),
        vector[b"market.buy_orders".to_string()], 100, clock, ctx);
}

#[test]
fun lifecycle() {
    let mut ctx = tx_context::dummy();
    let mut scenario = test_scenario::begin(@0x0);
    let mut b = beacon::fixture(&mut ctx);
    assert!(!b.is_active(clock::borrow()));
    announce(&mut b, 0, clock::borrow(), &ctx);
    assert!(b.is_active(clock::borrow()));
    let builder = scenario.ctx_builder().increment_clock_timestamp(99);
    scenario.next_with_context(builder);
    assert!(b.is_active(clock::borrow()));
    let builder = scenario.ctx_builder().increment_clock_timestamp(1);
    scenario.next_with_context(builder);
    assert!(!b.is_active(clock::borrow()));
    announce(&mut b, 1, clock::borrow(), &ctx);
    assert!(b.is_active(clock::borrow()));
    b.withdraw(2, &ctx);
    assert!(!b.is_active(clock::borrow()) && b.revision() == 3);
    destroy(b);
    scenario.end();
}

#[test]
fun round_trip() {
    let mut scenario = test_scenario::begin(@0x59);
    let mut b = beacon::fixture(scenario.ctx());
    announce(&mut b, 0, clock::borrow(), scenario.ctx());
    b.handover(1, @0x60, scenario.ctx());
    scenario.next_tx(@0x60);
    assert!(!b.is_active(clock::borrow()));
    announce(&mut b, 2, clock::borrow(), scenario.ctx());
    b.handover(3, @0x59, scenario.ctx());
    scenario.next_tx(@0x59);
    assert!(!b.is_active(clock::borrow()));
    announce(&mut b, 4, clock::borrow(), scenario.ctx());
    assert!(b.revision() == 5 && b.is_active(clock::borrow()));
    destroy(b);
    scenario.end();
}

#[test, expected_failure(abort_code = beacon::EController)]
fun revoked() {
    let mut ctx = tx_context::dummy();
    let mut b = beacon::fixture(&mut ctx);
    b.handover(0, @0x60, &ctx);
    announce(&mut b, 1, clock::borrow(), &ctx);
    abort 99
}

#[test, expected_failure(abort_code = beacon::ERevision)]
fun stale() {
    let mut ctx = tx_context::dummy();
    let mut b = beacon::fixture(&mut ctx);
    announce(&mut b, 0, clock::borrow(), &ctx);
    announce(&mut b, 0, clock::borrow(), &ctx);
    abort 99
}

#[test, expected_failure(abort_code = beacon::ELifetime)]
fun zero_lifetime() {
    let mut ctx = tx_context::dummy();
    let mut b = beacon::fixture(&mut ctx);
    b.publish(0, b"T".to_string(), b"B".to_string(), vector[], 0, clock::borrow(), &ctx);
    abort 99
}

#[test, expected_failure(abort_code = beacon::EContent)]
fun duplicate_services() {
    let mut ctx = tx_context::dummy();
    let mut b = beacon::fixture(&mut ctx);
    b.publish(0, b"T".to_string(), b"B".to_string(),
        vector[b"x".to_string(), b"x".to_string()], 1, clock::borrow(), &ctx);
    abort 99
}
