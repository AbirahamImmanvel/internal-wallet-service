const pool = require('../config/database');
const { v4: uuidv4 } = require('uuid');

class WalletService {
    async getWallet(userId, assetCode) {
        const query = `
            SELECT w.id, w.user_id, w.balance, w.is_system, a.code as asset_code, a.name as asset_name
            FROM wallets w
            JOIN asset_types a ON w.asset_type_id = a.id
            WHERE w.user_id = $1 AND a.code = $2
        `;
        const result = await pool.query(query, [userId, assetCode]);
        return result.rows[0] || null;
    }

    async getBalance(userId, assetCode) {
        const wallet = await this.getWallet(userId, assetCode);
        if (!wallet) {
            throw new Error(`Wallet not found for user ${userId} and asset ${assetCode}`);
        }
        return {
            userId: wallet.user_id,
            assetCode: wallet.asset_code,
            assetName: wallet.asset_name,
            balance: parseFloat(wallet.balance)
        };
    }

    async getTransactions(userId, assetCode, limit = 20, offset = 0) {
        const wallet = await this.getWallet(userId, assetCode);
        if (!wallet) {
            throw new Error(`Wallet not found for user ${userId} and asset ${assetCode}`);
        }

        const query = `
            SELECT t.id, t.type, t.amount, t.balance_before, t.balance_after,
                   t.reference_id, t.metadata, t.created_at, t.idempotency_key
            FROM transactions t
            WHERE t.wallet_id = $1
            ORDER BY t.created_at DESC
            LIMIT $2 OFFSET $3
        `;
        const result = await pool.query(query, [wallet.id, limit, offset]);
        return result.rows;
    }

    async checkIdempotency(client, idempotencyKey) {
        if (!idempotencyKey) return null;
        
        const query = `
            SELECT t.id, t.type, t.amount, t.balance_before, t.balance_after,
                   t.reference_id, t.metadata, t.created_at,
                   w.user_id, a.code as asset_code
            FROM transactions t
            JOIN wallets w ON t.wallet_id = w.id
            JOIN asset_types a ON w.asset_type_id = a.id
            WHERE t.idempotency_key = $1
        `;
        const result = await client.query(query, [idempotencyKey]);
        return result.rows[0] || null;
    }

    async lockWalletsInOrder(client, walletIds) {
        const sortedIds = [...walletIds].sort();
        const wallets = {};
        
        for (const id of sortedIds) {
            const result = await client.query(
                'SELECT id, balance FROM wallets WHERE id = $1 FOR UPDATE',
                [id]
            );
            if (result.rows.length === 0) {
                throw new Error(`Wallet ${id} not found`);
            }
            wallets[id] = result.rows[0];
        }
        
        return wallets;
    }

    async getWalletIds(client, userId, assetTypeId) {
        const userQuery = `
            SELECT id FROM wallets WHERE user_id = $1 AND asset_type_id = $2
        `;
        const userResult = await client.query(userQuery, [userId, assetTypeId]);
        
        const treasuryQuery = `
            SELECT id FROM wallets WHERE user_id = 'TREASURY' AND asset_type_id = $1
        `;
        const treasuryResult = await client.query(treasuryQuery, [assetTypeId]);
        
        return {
            userId: userResult.rows[0]?.id || null,
            treasuryId: treasuryResult.rows[0]?.id || null
        };
    }

    async topUp(userId, assetCode, amount, referenceId, idempotencyKey) {
        if (amount <= 0) {
            throw new Error('Amount must be positive');
        }

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const existingTx = await this.checkIdempotency(client, idempotencyKey);
            if (existingTx) {
                await client.query('COMMIT');
                return {
                    ...existingTx,
                    idempotent: true,
                    message: 'Transaction already processed'
                };
            }

            const assetQuery = 'SELECT id FROM asset_types WHERE code = $1';
            const assetResult = await client.query(assetQuery, [assetCode]);
            if (assetResult.rows.length === 0) {
                throw new Error(`Asset type ${assetCode} not found`);
            }
            const assetTypeId = assetResult.rows[0].id;

            let userWallet = await this.ensureUserWallet(client, userId, assetTypeId);
            const walletIds = await this.getWalletIds(client, userId, assetTypeId);
            
            if (!walletIds.treasuryId) {
                throw new Error(`Treasury wallet not found for asset ${assetCode}`);
            }

            const lockedWallets = await this.lockWalletsInOrder(client, [userWallet.id, walletIds.treasuryId]);
            
            const treasury = lockedWallets[walletIds.treasuryId];
            userWallet = lockedWallets[userWallet.id];
            
            const treasuryBalanceBefore = parseFloat(treasury.balance);
            const userBalanceBefore = parseFloat(userWallet.balance);

            if (treasuryBalanceBefore < amount) {
                throw new Error('Treasury has insufficient balance');
            }

            await client.query(
                'UPDATE wallets SET balance = balance - $1 WHERE id = $2',
                [amount, treasury.id]
            );

            await client.query(
                'UPDATE wallets SET balance = balance + $1 WHERE id = $2',
                [amount, userWallet.id]
            );

            const txId = uuidv4();
            const userBalanceAfter = userBalanceBefore + amount;
            await client.query(`
                INSERT INTO transactions 
                (id, idempotency_key, wallet_id, type, amount, balance_before, balance_after, reference_id, counterparty_wallet_id, metadata)
                VALUES ($1, $2, $3, 'TOPUP', $4, $5, $6, $7, $8, $9)
            `, [txId, idempotencyKey, userWallet.id, amount, userBalanceBefore, userBalanceAfter, referenceId, treasury.id, JSON.stringify({ source: 'purchase' })]);

            await client.query(`
                INSERT INTO transactions 
                (id, wallet_id, type, amount, balance_before, balance_after, reference_id, counterparty_wallet_id, metadata)
                VALUES ($1, $2, 'TRANSFER_OUT', $3, $4, $5, $6, $7, $8)
            `, [uuidv4(), treasury.id, amount, treasuryBalanceBefore, treasuryBalanceBefore - amount, referenceId, userWallet.id, JSON.stringify({ destination: userId, type: 'TOPUP' })]);

            await client.query('COMMIT');

            return {
                transactionId: txId,
                userId,
                assetCode,
                type: 'TOPUP',
                amount,
                balanceBefore: userBalanceBefore,
                balanceAfter: userBalanceAfter,
                referenceId
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async issueBonus(userId, assetCode, amount, reason, idempotencyKey) {
        if (amount <= 0) {
            throw new Error('Amount must be positive');
        }

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const existingTx = await this.checkIdempotency(client, idempotencyKey);
            if (existingTx) {
                await client.query('COMMIT');
                return {
                    ...existingTx,
                    idempotent: true,
                    message: 'Transaction already processed'
                };
            }

            const assetQuery = 'SELECT id FROM asset_types WHERE code = $1';
            const assetResult = await client.query(assetQuery, [assetCode]);
            if (assetResult.rows.length === 0) {
                throw new Error(`Asset type ${assetCode} not found`);
            }
            const assetTypeId = assetResult.rows[0].id;

            let userWallet = await this.ensureUserWallet(client, userId, assetTypeId);
            const walletIds = await this.getWalletIds(client, userId, assetTypeId);
            
            if (!walletIds.treasuryId) {
                throw new Error(`Treasury wallet not found for asset ${assetCode}`);
            }

            const lockedWallets = await this.lockWalletsInOrder(client, [userWallet.id, walletIds.treasuryId]);
            
            const treasury = lockedWallets[walletIds.treasuryId];
            userWallet = lockedWallets[userWallet.id];
            
            const treasuryBalanceBefore = parseFloat(treasury.balance);
            const userBalanceBefore = parseFloat(userWallet.balance);

            if (treasuryBalanceBefore < amount) {
                throw new Error('Treasury has insufficient balance for bonus');
            }

            await client.query(
                'UPDATE wallets SET balance = balance - $1 WHERE id = $2',
                [amount, treasury.id]
            );

            await client.query(
                'UPDATE wallets SET balance = balance + $1 WHERE id = $2',
                [amount, userWallet.id]
            );

            const txId = uuidv4();
            const userBalanceAfter = userBalanceBefore + amount;
            await client.query(`
                INSERT INTO transactions 
                (id, idempotency_key, wallet_id, type, amount, balance_before, balance_after, counterparty_wallet_id, metadata)
                VALUES ($1, $2, $3, 'BONUS', $4, $5, $6, $7, $8)
            `, [txId, idempotencyKey, userWallet.id, amount, userBalanceBefore, userBalanceAfter, treasury.id, JSON.stringify({ reason })]);

            await client.query(`
                INSERT INTO transactions 
                (id, wallet_id, type, amount, balance_before, balance_after, counterparty_wallet_id, metadata)
                VALUES ($1, $2, 'TRANSFER_OUT', $3, $4, $5, $6, $7)
            `, [uuidv4(), treasury.id, amount, treasuryBalanceBefore, treasuryBalanceBefore - amount, userWallet.id, JSON.stringify({ destination: userId, type: 'BONUS', reason })]);

            await client.query('COMMIT');

            return {
                transactionId: txId,
                userId,
                assetCode,
                type: 'BONUS',
                amount,
                balanceBefore: userBalanceBefore,
                balanceAfter: userBalanceAfter,
                reason
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async spend(userId, assetCode, amount, itemId, idempotencyKey) {
        if (amount <= 0) {
            throw new Error('Amount must be positive');
        }

        const client = await pool.connect();
        try {
            await client.query('BEGIN');

            const existingTx = await this.checkIdempotency(client, idempotencyKey);
            if (existingTx) {
                await client.query('COMMIT');
                return {
                    ...existingTx,
                    idempotent: true,
                    message: 'Transaction already processed'
                };
            }

            const assetQuery = 'SELECT id FROM asset_types WHERE code = $1';
            const assetResult = await client.query(assetQuery, [assetCode]);
            if (assetResult.rows.length === 0) {
                throw new Error(`Asset type ${assetCode} not found`);
            }
            const assetTypeId = assetResult.rows[0].id;

            const walletIds = await this.getWalletIds(client, userId, assetTypeId);
            
            if (!walletIds.userId) {
                throw new Error(`Wallet not found for user ${userId} and asset ${assetCode}`);
            }
            if (!walletIds.treasuryId) {
                throw new Error(`Treasury wallet not found for asset ${assetCode}`);
            }

            const lockedWallets = await this.lockWalletsInOrder(client, [walletIds.userId, walletIds.treasuryId]);
            
            const userWallet = lockedWallets[walletIds.userId];
            const treasury = lockedWallets[walletIds.treasuryId];
            
            const userBalanceBefore = parseFloat(userWallet.balance);
            const treasuryBalanceBefore = parseFloat(treasury.balance);

            if (userBalanceBefore < amount) {
                throw new Error(`Insufficient balance. Available: ${userBalanceBefore}, Required: ${amount}`);
            }

            await client.query(
                'UPDATE wallets SET balance = balance - $1 WHERE id = $2',
                [amount, userWallet.id]
            );

            await client.query(
                'UPDATE wallets SET balance = balance + $1 WHERE id = $2',
                [amount, treasury.id]
            );

            const txId = uuidv4();
            const userBalanceAfter = userBalanceBefore - amount;
            await client.query(`
                INSERT INTO transactions 
                (id, idempotency_key, wallet_id, type, amount, balance_before, balance_after, reference_id, counterparty_wallet_id, metadata)
                VALUES ($1, $2, $3, 'SPEND', $4, $5, $6, $7, $8, $9)
            `, [txId, idempotencyKey, userWallet.id, amount, userBalanceBefore, userBalanceAfter, itemId, treasury.id, JSON.stringify({ itemId })]);

            await client.query(`
                INSERT INTO transactions 
                (id, wallet_id, type, amount, balance_before, balance_after, reference_id, counterparty_wallet_id, metadata)
                VALUES ($1, $2, 'TRANSFER_IN', $3, $4, $5, $6, $7, $8)
            `, [uuidv4(), treasury.id, amount, treasuryBalanceBefore, treasuryBalanceBefore + amount, itemId, userWallet.id, JSON.stringify({ source: userId, type: 'SPEND', itemId })]);

            await client.query('COMMIT');

            return {
                transactionId: txId,
                userId,
                assetCode,
                type: 'SPEND',
                amount,
                balanceBefore: userBalanceBefore,
                balanceAfter: userBalanceAfter,
                itemId
            };
        } catch (error) {
            await client.query('ROLLBACK');
            throw error;
        } finally {
            client.release();
        }
    }

    async ensureUserWallet(client, userId, assetTypeId) {
        const existingQuery = 'SELECT id, balance FROM wallets WHERE user_id = $1 AND asset_type_id = $2';
        const existingResult = await client.query(existingQuery, [userId, assetTypeId]);
        
        if (existingResult.rows.length > 0) {
            return existingResult.rows[0];
        }

        const insertQuery = `
            INSERT INTO wallets (user_id, asset_type_id, balance, is_system)
            VALUES ($1, $2, 0, FALSE)
            RETURNING id, balance
        `;
        const insertResult = await client.query(insertQuery, [userId, assetTypeId]);
        return insertResult.rows[0];
    }
}

module.exports = new WalletService();
