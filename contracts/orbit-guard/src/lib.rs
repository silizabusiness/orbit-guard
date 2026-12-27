#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, Env, String,
};

/// Ledger TTL constants (~5s per ledger on Stellar)
/// 1 day ≈ 17,280 ledgers | 2 days ≈ 34,560 ledgers | 30 days ≈ 518,400 ledgers
const DAY_IN_SECONDS: u64 = 86_400;
const INSTANCE_TTL_THRESHOLD: u32 = 120_960; // ~7 days
const INSTANCE_TTL_BUMP: u32 = 518_400; // ~30 days
const PERSISTENT_TTL_THRESHOLD: u32 = 120_960;
const PERSISTENT_TTL_BUMP: u32 = 518_400;
const TEMPORARY_DAILY_TTL: u32 = 34_560; // ~48 hours (auto-expires after day ends)

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidPolicy = 2,
    VaultPaused = 3,
    MerchantNotApproved = 4,
    ExceedsPerTxLimit = 5,
    ExceedsDailyLimit = 6,
    ExceedsMerchantCap = 7,
    InsufficientVaultBalance = 8,
    ReceiptNotFound = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum DataKey {
    // Instance storage (bounded vault config & global counters)
    Owner,
    Agent,
    Token,
    Policy,
    Paused,
    TotalSpent,
    ReceiptCount,
    // Persistent storage (unbounded per-merchant allowlist & immutable receipts)
    Merchant(Address),
    Receipt(u64),
    // Temporary storage (ephemeral 24h spend buckets, cheap rent, auto-expiring)
    DailySpent(u64),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct SpendingPolicy {
    pub max_per_tx: i128,
    pub daily_limit: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantRule {
    pub merchant: Address,
    pub label: String,
    pub active: bool,
    /// Optional lifetime cap per merchant (0 = unlimited within vault policy)
    pub max_total_spend: i128,
    pub total_spent: i128,
    pub tx_count: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentReceipt {
    pub id: u64,
    pub merchant: Address,
    pub amount: i128,
    pub resource: String,
    pub timestamp: u64,
    pub day_bucket: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultConfig {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub policy: SpendingPolicy,
    pub paused: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultStatus {
    pub balance: i128,
    pub total_spent: i128,
    pub receipt_count: u64,
    pub day_bucket: u64,
    pub daily_spent: i128,
    pub daily_remaining: i128,
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultCreated {
    pub owner: Address,
    pub agent: Address,
    pub token: Address,
    pub max_per_tx: i128,
    pub daily_limit: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Deposited {
    pub from: Address,
    pub amount: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct MerchantUpdated {
    pub merchant: Address,
    pub label: String,
    pub active: bool,
    pub max_total_spend: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyUpdated {
    pub max_per_tx: i128,
    pub daily_limit: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentPaid {
    pub receipt_id: u64,
    pub agent: Address,
    pub merchant: Address,
    pub amount: i128,
    pub resource: String,
    pub daily_spent_after: i128,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct VaultPauseChanged {
    pub paused: bool,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AgentRotated {
    pub old_agent: Address,
    pub new_agent: Address,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Withdrawn {
    pub to: Address,
    pub amount: i128,
}

#[contract]
pub struct OrbitGuardContract;

#[contractimpl]
impl OrbitGuardContract {
    /// Atomic constructor executed once at deployment time (Protocol 22+ / 30).
    pub fn __constructor(
        env: Env,
        owner: Address,
        agent: Address,
        token: Address,
        max_per_tx: i128,
        daily_limit: i128,
    ) -> Result<(), Error> {
        if max_per_tx <= 0 || daily_limit <= 0 || max_per_tx > daily_limit {
            return Err(Error::InvalidPolicy);
        }

        let inst = env.storage().instance();
        inst.set(&DataKey::Owner, &owner);
        inst.set(&DataKey::Agent, &agent);
        inst.set(&DataKey::Token, &token);
        inst.set(
            &DataKey::Policy,
            &SpendingPolicy {
                max_per_tx,
                daily_limit,
            },
        );
        inst.set(&DataKey::Paused, &false);
        inst.set(&DataKey::TotalSpent, &0_i128);
        inst.set(&DataKey::ReceiptCount, &0_u64);
        inst.extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);

        VaultCreated {
            owner,
            agent,
            token,
            max_per_tx,
            daily_limit,
        }
        .publish(&env);

        Ok(())
    }

    /// Fund the vault with any SEP-41 / Stellar Asset Contract (XLM SAC, USDC, EURC, etc.).
    pub fn deposit(env: Env, from: Address, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        from.require_auth();

        let token_addr = Self::token_addr(&env);
        let vault_addr = env.current_contract_address();
        let client = token::TokenClient::new(&env, &token_addr);
        client.transfer(&from, &vault_addr, &amount);

        Self::bump_instance(&env);
        Deposited { from, amount }.publish(&env);

        Ok(client.balance(&vault_addr))
    }

    /// Owner approves or updates a merchant in persistent storage.
    /// Set `max_total_spend = 0` for no separate lifetime merchant cap (vault limits still apply).
    pub fn set_merchant(
        env: Env,
        merchant: Address,
        label: String,
        active: bool,
        max_total_spend: i128,
    ) -> Result<MerchantRule, Error> {
        if max_total_spend < 0 {
            return Err(Error::InvalidPolicy);
        }
        Self::require_owner(&env);

        let key = DataKey::Merchant(merchant.clone());
        let existing: Option<MerchantRule> = env.storage().persistent().get(&key);
        let (total_spent, tx_count) = match existing {
            Some(rule) => (rule.total_spent, rule.tx_count),
            None => (0_i128, 0_u64),
        };

        let rule = MerchantRule {
            merchant: merchant.clone(),
            label: label.clone(),
            active,
            max_total_spend,
            total_spent,
            tx_count,
        };

        env.storage().persistent().set(&key, &rule);
        env.storage()
            .persistent()
            .extend_ttl(&key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);
        Self::bump_instance(&env);

        MerchantUpdated {
            merchant,
            label,
            active,
            max_total_spend,
        }
        .publish(&env);

        Ok(rule)
    }

    /// Owner updates per-transaction and rolling 24h daily spending limits.
    pub fn update_policy(env: Env, max_per_tx: i128, daily_limit: i128) -> Result<SpendingPolicy, Error> {
        if max_per_tx <= 0 || daily_limit <= 0 || max_per_tx > daily_limit {
            return Err(Error::InvalidPolicy);
        }
        Self::require_owner(&env);

        let policy = SpendingPolicy {
            max_per_tx,
            daily_limit,
        };
        env.storage().instance().set(&DataKey::Policy, &policy);
        Self::bump_instance(&env);

        PolicyUpdated {
            max_per_tx,
            daily_limit,
        }
        .publish(&env);

        Ok(policy)
    }

    /// Emergency kill-switch: owner can freeze or resume agent payments in 1 ledger (~5s).
    pub fn set_paused(env: Env, paused: bool) {
        Self::require_owner(&env);
        env.storage().instance().set(&DataKey::Paused, &paused);
        Self::bump_instance(&env);
        VaultPauseChanged { paused }.publish(&env);
    }

    /// Owner rotates the delegated AI agent key without moving funds or redeploying.
    pub fn rotate_agent(env: Env, new_agent: Address) {
        Self::require_owner(&env);
        let old_agent: Address = env.storage().instance().get(&DataKey::Agent).unwrap();
        env.storage().instance().set(&DataKey::Agent, &new_agent);
        Self::bump_instance(&env);
        AgentRotated {
            old_agent,
            new_agent,
        }
        .publish(&env);
    }

    /// Owner withdraws unused funds back to any address at any time.
    pub fn withdraw(env: Env, to: Address, amount: i128) -> Result<i128, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        Self::require_owner(&env);

        let token_addr = Self::token_addr(&env);
        let vault_addr = env.current_contract_address();
        let client = token::TokenClient::new(&env, &token_addr);
        let bal = client.balance(&vault_addr);
        if bal < amount {
            return Err(Error::InsufficientVaultBalance);
        }
        client.transfer(&vault_addr, &to, &amount);

        Self::bump_instance(&env);
        Withdrawn { to, amount }.publish(&env);

        Ok(client.balance(&vault_addr))
    }

    /// Core delegated payment executed by the AI agent (e.g., for x402 / MPP API settlement).
    /// Enforces all guardrails atomically on-chain before moving a single stroop.
    pub fn agent_pay(
        env: Env,
        merchant: Address,
        amount: i128,
        resource: String,
    ) -> Result<PaymentReceipt, Error> {
        let agent: Address = env.storage().instance().get(&DataKey::Agent).unwrap();
        agent.require_auth();

        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let paused: bool = env.storage().instance().get(&DataKey::Paused).unwrap_or(false);
        if paused {
            return Err(Error::VaultPaused);
        }

        // 1. Verify merchant allowlist in persistent storage
        let merchant_key = DataKey::Merchant(merchant.clone());
        let mut rule: MerchantRule = env
            .storage()
            .persistent()
            .get(&merchant_key)
            .ok_or(Error::MerchantNotApproved)?;
        if !rule.active {
            return Err(Error::MerchantNotApproved);
        }

        // 2. Verify per-tx limit
        let policy: SpendingPolicy = env.storage().instance().get(&DataKey::Policy).unwrap();
        if amount > policy.max_per_tx {
            return Err(Error::ExceedsPerTxLimit);
        }

        // 3. Verify optional per-merchant lifetime cap
        let new_merchant_total = rule
            .total_spent
            .checked_add(amount)
            .ok_or(Error::ExceedsMerchantCap)?;
        if rule.max_total_spend > 0 && new_merchant_total > rule.max_total_spend {
            return Err(Error::ExceedsMerchantCap);
        }

        // 4. Verify rolling 24h daily budget in temporary storage
        let now = env.ledger().timestamp();
        let day_bucket = now / DAY_IN_SECONDS;
        let daily_key = DataKey::DailySpent(day_bucket);
        let daily_spent: i128 = env.storage().temporary().get(&daily_key).unwrap_or(0);
        let new_daily_spent = daily_spent
            .checked_add(amount)
            .ok_or(Error::ExceedsDailyLimit)?;
        if new_daily_spent > policy.daily_limit {
            return Err(Error::ExceedsDailyLimit);
        }

        // 5. Verify vault token balance
        let token_addr = Self::token_addr(&env);
        let vault_addr = env.current_contract_address();
        let client = token::TokenClient::new(&env, &token_addr);
        if client.balance(&vault_addr) < amount {
            return Err(Error::InsufficientVaultBalance);
        }

        // 6. Execute SEP-41 token transfer from vault -> merchant
        client.transfer(&vault_addr, &merchant, &amount);

        // 7. Commit state updates across all three Soroban storage tiers
        // Temporary: 24h daily counter (auto-expires after 48h)
        env.storage().temporary().set(&daily_key, &new_daily_spent);
        env.storage()
            .temporary()
            .extend_ttl(&daily_key, TEMPORARY_DAILY_TTL, TEMPORARY_DAILY_TTL);

        // Persistent: merchant stats & immutable x402 payment receipt
        rule.total_spent = new_merchant_total;
        rule.tx_count += 1;
        env.storage().persistent().set(&merchant_key, &rule);
        env.storage()
            .persistent()
            .extend_ttl(&merchant_key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);

        let receipt_id: u64 = env
            .storage()
            .instance()
            .get(&DataKey::ReceiptCount)
            .unwrap_or(0)
            + 1;
        let receipt = PaymentReceipt {
            id: receipt_id,
            merchant: merchant.clone(),
            amount,
            resource: resource.clone(),
            timestamp: now,
            day_bucket,
        };
        let receipt_key = DataKey::Receipt(receipt_id);
        env.storage().persistent().set(&receipt_key, &receipt);
        env.storage()
            .persistent()
            .extend_ttl(&receipt_key, PERSISTENT_TTL_THRESHOLD, PERSISTENT_TTL_BUMP);

        // Instance: global counters
        let total_spent: i128 = env
            .storage()
            .instance()
            .get(&DataKey::TotalSpent)
            .unwrap_or(0)
            + amount;
        env.storage().instance().set(&DataKey::TotalSpent, &total_spent);
        env.storage().instance().set(&DataKey::ReceiptCount, &receipt_id);
        Self::bump_instance(&env);

        AgentPaid {
            receipt_id,
            agent,
            merchant,
            amount,
            resource,
            daily_spent_after: new_daily_spent,
        }
        .publish(&env);

        Ok(receipt)
    }

    // ──────────────────────── Read-Only View Methods ────────────────────────

    pub fn get_config(env: Env) -> VaultConfig {
        let inst = env.storage().instance();
        VaultConfig {
            owner: inst.get(&DataKey::Owner).unwrap(),
            agent: inst.get(&DataKey::Agent).unwrap(),
            token: inst.get(&DataKey::Token).unwrap(),
            policy: inst.get(&DataKey::Policy).unwrap(),
            paused: inst.get(&DataKey::Paused).unwrap_or(false),
        }
    }

    pub fn get_status(env: Env) -> VaultStatus {
        let inst = env.storage().instance();
        let token_addr: Address = inst.get(&DataKey::Token).unwrap();
        let policy: SpendingPolicy = inst.get(&DataKey::Policy).unwrap();
        let vault_addr = env.current_contract_address();
        let balance = token::TokenClient::new(&env, &token_addr).balance(&vault_addr);
        let day_bucket = env.ledger().timestamp() / DAY_IN_SECONDS;
        let daily_spent: i128 = env
            .storage()
            .temporary()
            .get(&DataKey::DailySpent(day_bucket))
            .unwrap_or(0);
        let daily_remaining = if policy.daily_limit > daily_spent {
            policy.daily_limit - daily_spent
        } else {
            0
        };

        VaultStatus {
            balance,
            total_spent: inst.get(&DataKey::TotalSpent).unwrap_or(0),
            receipt_count: inst.get(&DataKey::ReceiptCount).unwrap_or(0),
            day_bucket,
            daily_spent,
            daily_remaining,
            paused: inst.get(&DataKey::Paused).unwrap_or(false),
        }
    }

    pub fn get_merchant(env: Env, merchant: Address) -> Option<MerchantRule> {
        env.storage().persistent().get(&DataKey::Merchant(merchant))
    }

    pub fn get_receipt(env: Env, receipt_id: u64) -> Result<PaymentReceipt, Error> {
        env.storage()
            .persistent()
            .get(&DataKey::Receipt(receipt_id))
            .ok_or(Error::ReceiptNotFound)
    }

    pub fn get_daily_spent(env: Env, day_bucket: u64) -> i128 {
        env.storage()
            .temporary()
            .get(&DataKey::DailySpent(day_bucket))
            .unwrap_or(0)
    }

    /// Read-only policy pre-flight check for AI agents & UI before submitting a transaction.
    pub fn check_payment(env: Env, merchant: Address, amount: i128) -> Result<bool, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if env.storage().instance().get(&DataKey::Paused).unwrap_or(false) {
            return Err(Error::VaultPaused);
        }
        let rule: MerchantRule = env
            .storage()
            .persistent()
            .get(&DataKey::Merchant(merchant))
            .ok_or(Error::MerchantNotApproved)?;
        if !rule.active {
            return Err(Error::MerchantNotApproved);
        }
        let policy: SpendingPolicy = env.storage().instance().get(&DataKey::Policy).unwrap();
        if amount > policy.max_per_tx {
            return Err(Error::ExceedsPerTxLimit);
        }
        if rule.max_total_spend > 0 && rule.total_spent + amount > rule.max_total_spend {
            return Err(Error::ExceedsMerchantCap);
        }
        let day_bucket = env.ledger().timestamp() / DAY_IN_SECONDS;
        let daily_spent: i128 = env
            .storage()
            .temporary()
            .get(&DataKey::DailySpent(day_bucket))
            .unwrap_or(0);
        if daily_spent + amount > policy.daily_limit {
            return Err(Error::ExceedsDailyLimit);
        }
        let token_addr = Self::token_addr(&env);
        let balance =
            token::TokenClient::new(&env, &token_addr).balance(&env.current_contract_address());
        if balance < amount {
            return Err(Error::InsufficientVaultBalance);
        }
        Ok(true)
    }

    // ──────────────────────── Internal Helpers ────────────────────────

    fn require_owner(env: &Env) {
        let owner: Address = env.storage().instance().get(&DataKey::Owner).unwrap();
        owner.require_auth();
    }

    fn token_addr(env: &Env) -> Address {
        env.storage().instance().get(&DataKey::Token).unwrap()
    }

    fn bump_instance(env: &Env) {
        env.storage()
            .instance()
            .extend_ttl(INSTANCE_TTL_THRESHOLD, INSTANCE_TTL_BUMP);
    }
}

#[cfg(test)]
mod test;
