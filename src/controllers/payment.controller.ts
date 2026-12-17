import type { Request, Response } from "express";
import { Transaction } from "../models/transaction.model";

export const getMyPayments = async (
  req: Request,
  res: Response
): Promise<void> => {
  if (!req.user) {
    res.status(401).json({
      status: "error",
      message: "Authentication required.",
    });
    return;
  }

  try {
    const transactions = await Transaction.find({ patient: req.user._id }).sort(
      { createdAt: -1 }
    );

    res.status(200).json({
      status: "ok",
      transactions: transactions.map((tx) => ({
        id: String(tx._id),
        ...(tx.appointment ? { appointment: String(tx.appointment) } : {}),
        amount: tx.amount,
        method: tx.method,
        transactionId: tx.transactionId,
        status: tx.status,
        date: tx.createdAt,
        createdAt: tx.createdAt,
      })),
    });
  } catch {
    res.status(500).json({
      status: "error",
      message: "Failed to load payment history.",
    });
  }
};
