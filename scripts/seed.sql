CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

CREATE TABLE asset_types (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(50) UNIQUE NOT NULL,
    name VARCHAR(100) NOT NULL,
    description TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE wallets (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    user_id VARCHAR(100) NOT NULL,
    asset_type_id UUID NOT NULL REFERENCES asset_types(id),
    balance DECIMAL(18, 2) NOT NULL DEFAULT 0.00,
    is_system BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(user_id, asset_type_id),
    CONSTRAINT positive_balance CHECK (balance >= 0)
);

CREATE INDEX idx_wallets_user_id ON wallets(user_id);
CREATE INDEX idx_wallets_asset_type ON wallets(asset_type_id);

CREATE TABLE transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    idempotency_key VARCHAR(255) UNIQUE,
    wallet_id UUID NOT NULL REFERENCES wallets(id),
    type VARCHAR(20) NOT NULL CHECK (type IN ('TOPUP', 'BONUS', 'SPEND', 'TRANSFER_IN', 'TRANSFER_OUT')),
    amount DECIMAL(18, 2) NOT NULL,
    balance_before DECIMAL(18, 2) NOT NULL,
    balance_after DECIMAL(18, 2) NOT NULL,
    reference_id VARCHAR(255),
    counterparty_wallet_id UUID REFERENCES wallets(id),
    metadata JSONB DEFAULT '{}',
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_transactions_wallet_id ON transactions(wallet_id);
CREATE INDEX idx_transactions_idempotency_key ON transactions(idempotency_key);
CREATE INDEX idx_transactions_created_at ON transactions(created_at);
CREATE INDEX idx_transactions_type ON transactions(type);

INSERT INTO asset_types (id, code, name, description) VALUES
    ('a1000000-0000-0000-0000-000000000001', 'GOLD_COINS', 'Gold Coins', 'Primary in-game currency for purchasing items'),
    ('a1000000-0000-0000-0000-000000000002', 'DIAMONDS', 'Diamonds', 'Premium currency for exclusive items'),
    ('a1000000-0000-0000-0000-000000000003', 'LOYALTY_POINTS', 'Loyalty Points', 'Reward points earned through gameplay');

INSERT INTO wallets (id, user_id, asset_type_id, balance, is_system) VALUES
    ('00000000-0000-0000-0000-000000000001', 'TREASURY', 'a1000000-0000-0000-0000-000000000001', 1000000.00, TRUE),
    ('00000000-0000-0000-0000-000000000002', 'TREASURY', 'a1000000-0000-0000-0000-000000000002', 1000000.00, TRUE),
    ('00000000-0000-0000-0000-000000000003', 'TREASURY', 'a1000000-0000-0000-0000-000000000003', 1000000.00, TRUE);

INSERT INTO wallets (id, user_id, asset_type_id, balance, is_system) VALUES
    ('10000000-0000-0000-0000-000000000001', 'user_001', 'a1000000-0000-0000-0000-000000000001', 500.00, FALSE),
    ('10000000-0000-0000-0000-000000000002', 'user_001', 'a1000000-0000-0000-0000-000000000002', 100.00, FALSE),
    ('20000000-0000-0000-0000-000000000001', 'user_002', 'a1000000-0000-0000-0000-000000000003', 1000.00, FALSE);

CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = CURRENT_TIMESTAMP;
    RETURN NEW;
END;
$$ language 'plpgsql';

CREATE TRIGGER update_wallets_updated_at
    BEFORE UPDATE ON wallets
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();
