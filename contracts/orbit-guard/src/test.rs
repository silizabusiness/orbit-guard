#![cfg(test)]

use super::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::{Client as TokenClient, StellarAssetClient},
    Address, Env, String,
};

struct TestFixture<'a> {
    env: Env,
    owner: Address,
    agent: Address,
    merchant: Address,
    rogue: Address,
    token_id: Address,
    contract_id: Address,
    _marker: core::marker::PhantomData<&'a ()>,
}

fn setup_vault(max_per_tx: i128, daily_limit: i128, initial_deposit: i128) -> TestFixture<'static> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().with_mut(|li| {
        li.timestamp = 1_798_386_000; // Dec 27, 2026
    });

    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let rogue = Address::generate(&env);

    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let token_id = sac.address();

    let stellar_asset = StellarAssetClient::new(&env, &token_id);
    stellar_asset.mint(&owner, &(initial_deposit * 2));

    let contract_id = env.register(
        OrbitGuardContract,
        (&owner, &agent, &token_id, &max_per_tx, &daily_limit),
    );

    let client = OrbitGuardContractClient::new(&env, &contract_id);
    if initial_deposit > 0 {
        client.deposit(&owner, &initial_deposit);
    }

    TestFixture {
        env,
        owner,
        agent,
        merchant,
        rogue,
        token_id,
        contract_id,
        _marker: core::marker::PhantomData,
    }
}

#[test]
fn test_constructor_and_deposit() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);

    let cfg = client.get_config();
    assert_eq!(cfg.owner, f.owner);
    assert_eq!(cfg.agent, f.agent);
    assert_eq!(cfg.token, f.token_id);
    assert_eq!(cfg.policy.max_per_tx, 10_000_000);
    assert_eq!(cfg.policy.daily_limit, 30_000_000);
    assert!(!cfg.paused);

    let status = client.get_status();
    assert_eq!(status.balance, 100_000_000);
    assert_eq!(status.daily_spent, 0);
    assert_eq!(status.daily_remaining, 30_000_000);
    assert_eq!(status.receipt_count, 0);
}

#[test]
fn test_agent_pay_happy_path_and_receipt() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);

    client.set_merchant(
        &f.merchant,
        &String::from_str(&f.env, "AlphaFeed x402 API"),
        &true,
        &0,
    );

    let receipt = client.agent_pay(
        &f.merchant,
        &5_000_000,
        &String::from_str(&f.env, "x402:/api/v1/stellar-alpha"),
    );

    assert_eq!(receipt.id, 1);
    assert_eq!(receipt.merchant, f.merchant);
    assert_eq!(receipt.amount, 5_000_000);
    assert_eq!(token.balance(&f.merchant), 5_000_000);
    assert_eq!(token.balance(&f.contract_id), 95_000_000);

    let stored = client.get_receipt(&1);
    assert_eq!(stored, receipt);

    let status = client.get_status();
    assert_eq!(status.daily_spent, 5_000_000);
    assert_eq!(status.daily_remaining, 25_000_000);
    assert_eq!(status.total_spent, 5_000_000);
    assert_eq!(status.receipt_count, 1);
}

#[test]
fn test_blocks_unapproved_merchant() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);

    let res = client.try_agent_pay(
        &f.rogue,
        &1_000_000,
        &String::from_str(&f.env, "x402:/evil-drain"),
    );
    assert_eq!(res, Err(Ok(Error::MerchantNotApproved)));
}

#[test]
fn test_blocks_revoked_merchant() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);

    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &false, &0);

    let res = client.try_agent_pay(
        &f.merchant,
        &1_000_000,
        &String::from_str(&f.env, "x402:/api/v1"),
    );
    assert_eq!(res, Err(Ok(Error::MerchantNotApproved)));
}

#[test]
fn test_blocks_exceeds_per_tx_limit() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);

    let res = client.try_agent_pay(
        &f.merchant,
        &10_000_001,
        &String::from_str(&f.env, "x402:/too-big"),
    );
    assert_eq!(res, Err(Ok(Error::ExceedsPerTxLimit)));
}

#[test]
fn test_blocks_exceeds_daily_limit_and_resets_next_day() {
    let f = setup_vault(15_000_000, 25_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);

    // Spend 15M + 10M = 25M (at exact daily cap)
    client.agent_pay(&f.merchant, &15_000_000, &String::from_str(&f.env, "x402:/req-1"));
    client.agent_pay(&f.merchant, &10_000_000, &String::from_str(&f.env, "x402:/req-2"));

    // Next 1 stroop on same UTC day must fail
    let res = client.try_agent_pay(&f.merchant, &1, &String::from_str(&f.env, "x402:/req-3"));
    assert_eq!(res, Err(Ok(Error::ExceedsDailyLimit)));

    // Advance ledger by 24 hours -> daily budget automatically resets via temporary storage bucket
    f.env.ledger().with_mut(|li| {
        li.timestamp += 86_400;
    });

    let status = client.get_status();
    assert_eq!(status.daily_spent, 0);
    assert_eq!(status.daily_remaining, 25_000_000);

    let r3 = client.agent_pay(&f.merchant, &12_000_000, &String::from_str(&f.env, "x402:/day-2"));
    assert_eq!(r3.id, 3);
}

#[test]
fn test_blocks_exceeds_per_merchant_cap() {
    let f = setup_vault(10_000_000, 50_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "CappedAPI"), &true, &15_000_000);

    client.agent_pay(&f.merchant, &10_000_000, &String::from_str(&f.env, "x402:/1"));
    let res = client.try_agent_pay(&f.merchant, &6_000_000, &String::from_str(&f.env, "x402:/2"));
    assert_eq!(res, Err(Ok(Error::ExceedsMerchantCap)));

    // Remaining 5M still succeeds
    client.agent_pay(&f.merchant, &5_000_000, &String::from_str(&f.env, "x402:/3"));
}

#[test]
fn test_emergency_kill_switch_pause_and_unpause() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);

    client.set_paused(&true);
    let blocked = client.try_agent_pay(&f.merchant, &1_000_000, &String::from_str(&f.env, "x402:/paused"));
    assert_eq!(blocked, Err(Ok(Error::VaultPaused)));

    client.set_paused(&false);
    let r = client.agent_pay(&f.merchant, &1_000_000, &String::from_str(&f.env, "x402:/resumed"));
    assert_eq!(r.id, 1);
}

#[test]
fn test_owner_withdraw_and_insufficient_balance() {
    let f = setup_vault(10_000_000, 30_000_000, 20_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    let token = TokenClient::new(&f.env, &f.token_id);

    let before_owner = token.balance(&f.owner);
    let remaining = client.withdraw(&f.owner, &15_000_000);
    assert_eq!(remaining, 5_000_000);
    assert_eq!(token.balance(&f.owner), before_owner + 15_000_000);

    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);
    let res = client.try_agent_pay(&f.merchant, &6_000_000, &String::from_str(&f.env, "x402:/low-bal"));
    assert_eq!(res, Err(Ok(Error::InsufficientVaultBalance)));
}

#[test]
fn test_rotate_agent_and_update_policy() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    let new_agent = Address::generate(&f.env);

    client.rotate_agent(&new_agent);
    client.update_policy(&20_000_000, &60_000_000);

    let cfg = client.get_config();
    assert_eq!(cfg.agent, new_agent);
    assert_eq!(cfg.policy.max_per_tx, 20_000_000);
    assert_eq!(cfg.policy.daily_limit, 60_000_000);
}

#[test]
fn test_invalid_amounts_and_policies_rejected() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);

    assert_eq!(
        client.try_deposit(&f.owner, &0),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_agent_pay(&f.merchant, &-5, &String::from_str(&f.env, "x402:/neg")),
        Err(Ok(Error::InvalidAmount))
    );
    assert_eq!(
        client.try_update_policy(&50_000_000, &30_000_000),
        Err(Ok(Error::InvalidPolicy))
    );
}

#[test]
fn test_preflight_check_payment() {
    let f = setup_vault(10_000_000, 30_000_000, 100_000_000);
    let client = OrbitGuardContractClient::new(&f.env, &f.contract_id);
    client.set_merchant(&f.merchant, &String::from_str(&f.env, "API"), &true, &0);

    assert!(client.check_payment(&f.merchant, &5_000_000));
    assert_eq!(
        client.try_check_payment(&f.merchant, &15_000_000),
        Err(Ok(Error::ExceedsPerTxLimit))
    );
    assert_eq!(
        client.try_check_payment(&f.rogue, &1_000_000),
        Err(Ok(Error::MerchantNotApproved))
    );
}

#[test]
#[should_panic]
fn test_unauthorized_non_owner_cannot_pause() {
    let env = Env::default();
    // Do NOT call mock_all_auths() -> strict authorization check!
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let contract_id = env.register(
        OrbitGuardContract,
        (&owner, &agent, &sac.address(), &10_000_000_i128, &30_000_000_i128),
    );
    let client = OrbitGuardContractClient::new(&env, &contract_id);
    // Calling set_paused without owner auth must panic with HostError(Auth)
    client.set_paused(&true);
}

#[test]
#[should_panic]
fn test_unauthorized_non_agent_cannot_pay() {
    let env = Env::default();
    let owner = Address::generate(&env);
    let agent = Address::generate(&env);
    let merchant = Address::generate(&env);
    let token_admin = Address::generate(&env);
    let sac = env.register_stellar_asset_contract_v2(token_admin);
    let contract_id = env.register(
        OrbitGuardContract,
        (&owner, &agent, &sac.address(), &10_000_000_i128, &30_000_000_i128),
    );
    let client = OrbitGuardContractClient::new(&env, &contract_id);
    // Calling agent_pay without agent auth must panic with HostError(Auth)
    client.agent_pay(&merchant, &1_000_000, &String::from_str(&env, "x402:/unauth"));
}
