import { getWalletOverview } from '../services/walletLedger.js';

const fail = (res, status, code, message, hint) => res.status(status).json({
  success: false,
  error: { code, message, hint },
});

// GET /api/advising-students/me/wallet
// The router supplies the owner from req.auth.id; this controller never accepts
// a client-selected student identifier.
export const getMyWallet = async (req, res) => {
  try {
    const { balance, transactions } = await getWalletOverview(req.auth.id);
    res.json({
      balance,
      transactions: transactions.map((transaction) => ({
        id: transaction._id.toString(),
        direction: transaction.direction,
        amount: transaction.amount,
        date: transaction.occurredAt,
        related: {
          type: transaction.sourceType,
          reference: transaction.sourceReference,
        },
        balanceAfter: transaction.balanceAfter,
      })),
    });
  } catch (error) {
    console.error(`Error while trying to load the wallet: ${error.message}`);
    return fail(res, 500, 'SERVER_ERROR',
      'Something went wrong on the server and we could not load your wallet.',
      'Please try again in a moment. If the problem continues, contact support.');
  }
};
