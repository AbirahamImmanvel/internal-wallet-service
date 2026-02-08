const express = require('express');
const router = express.Router();
const walletController = require('../controllers/walletController');

router.get('/:userId/balance', (req, res, next) => walletController.getBalance(req, res, next));
router.get('/:userId/transactions', (req, res, next) => walletController.getTransactions(req, res, next));
router.post('/:userId/topup', (req, res, next) => walletController.topUp(req, res, next));
router.post('/:userId/bonus', (req, res, next) => walletController.issueBonus(req, res, next));
router.post('/:userId/spend', (req, res, next) => walletController.spend(req, res, next));

module.exports = router;
