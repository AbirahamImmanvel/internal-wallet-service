const walletService = require('../services/walletService');

class WalletController {
    async getBalance(req, res, next) {
        try {
            const { userId } = req.params;
            const { assetCode } = req.query;

            if (!assetCode) {
                return res.status(400).json({
                    success: false,
                    error: 'assetCode query parameter is required'
                });
            }

            const balance = await walletService.getBalance(userId, assetCode);
            res.json({
                success: true,
                data: balance
            });
        } catch (error) {
            next(error);
        }
    }

    async getTransactions(req, res, next) {
        try {
            const { userId } = req.params;
            const { assetCode, limit = 20, offset = 0 } = req.query;

            if (!assetCode) {
                return res.status(400).json({
                    success: false,
                    error: 'assetCode query parameter is required'
                });
            }

            const transactions = await walletService.getTransactions(
                userId, 
                assetCode, 
                parseInt(limit), 
                parseInt(offset)
            );
            res.json({
                success: true,
                data: {
                    userId,
                    assetCode,
                    transactions,
                    limit: parseInt(limit),
                    offset: parseInt(offset)
                }
            });
        } catch (error) {
            next(error);
        }
    }

    async topUp(req, res, next) {
        try {
            const { userId } = req.params;
            const { assetCode, amount, referenceId } = req.body;
            const idempotencyKey = req.headers['idempotency-key'];

            if (!assetCode) {
                return res.status(400).json({
                    success: false,
                    error: 'assetCode is required'
                });
            }
            if (!amount || amount <= 0) {
                return res.status(400).json({
                    success: false,
                    error: 'amount must be a positive number'
                });
            }
            if (!idempotencyKey) {
                return res.status(400).json({
                    success: false,
                    error: 'Idempotency-Key header is required'
                });
            }

            const result = await walletService.topUp(
                userId,
                assetCode,
                parseFloat(amount),
                referenceId,
                idempotencyKey
            );

            const statusCode = result.idempotent ? 200 : 201;
            res.status(statusCode).json({
                success: true,
                data: result
            });
        } catch (error) {
            next(error);
        }
    }

    async issueBonus(req, res, next) {
        try {
            const { userId } = req.params;
            const { assetCode, amount, reason } = req.body;
            const idempotencyKey = req.headers['idempotency-key'];

            if (!assetCode) {
                return res.status(400).json({
                    success: false,
                    error: 'assetCode is required'
                });
            }
            if (!amount || amount <= 0) {
                return res.status(400).json({
                    success: false,
                    error: 'amount must be a positive number'
                });
            }
            if (!idempotencyKey) {
                return res.status(400).json({
                    success: false,
                    error: 'Idempotency-Key header is required'
                });
            }

            const result = await walletService.issueBonus(
                userId,
                assetCode,
                parseFloat(amount),
                reason || 'Bonus',
                idempotencyKey
            );

            const statusCode = result.idempotent ? 200 : 201;
            res.status(statusCode).json({
                success: true,
                data: result
            });
        } catch (error) {
            next(error);
        }
    }

    async spend(req, res, next) {
        try {
            const { userId } = req.params;
            const { assetCode, amount, itemId } = req.body;
            const idempotencyKey = req.headers['idempotency-key'];

            if (!assetCode) {
                return res.status(400).json({
                    success: false,
                    error: 'assetCode is required'
                });
            }
            if (!amount || amount <= 0) {
                return res.status(400).json({
                    success: false,
                    error: 'amount must be a positive number'
                });
            }
            if (!idempotencyKey) {
                return res.status(400).json({
                    success: false,
                    error: 'Idempotency-Key header is required'
                });
            }

            const result = await walletService.spend(
                userId,
                assetCode,
                parseFloat(amount),
                itemId,
                idempotencyKey
            );

            const statusCode = result.idempotent ? 200 : 201;
            res.status(statusCode).json({
                success: true,
                data: result
            });
        } catch (error) {
            next(error);
        }
    }
}

module.exports = new WalletController();
