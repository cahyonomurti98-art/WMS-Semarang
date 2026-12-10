# Security Specification — GudangFlow WMS FIFO

## 1. Data Invariants
- Every document in `products`, `stockBatches`, and `movements` MUST belong to a verified authenticated user (`ownerId == request.auth.uid` and `request.auth.token.email_verified == true`).
- `rackCode` MUST strictly match the physical warehouse topology: `A1–A16`, `B1–B20`, `C1–C19`, `D1–D16`, `E1–E16`, `F1–F11`, `G1–G5`, `H1–H12`, and its first character MUST equal `warehouse`.
- `StockBatch` creation MUST reference an existing (or same-batch `existsAfter`) `Product` owned by the same user.
- `StockBatch` `remainingQty` MUST satisfy `0 <= remainingQty <= initialQty`. When `status == 'depleted'`, `remainingQty` MUST be `0` and the batch is locked against further deductions (terminal state).
- `Movement` documents are immutable audit trails (no client updates or deletes; append-only `create` only) and MUST reference an existing (or same-batch `existsAfter`) `StockBatch` owned by the same user.
- All `createdAt` and `updatedAt` timestamps MUST equal `request.time`. `ownerId`, `createdAt`, `productId`, `batchCode`, `initialQty`, and `receivedAtMs` are immutable after creation.
- Bootstrapped admin (`cahyonomurti98@gmail.com`) is only recognized when `request.auth.token.email_verified == true`.

## 2. The "Dirty Dozen" Payloads (Expected: PERMISSION_DENIED)
1. **Unauthenticated read** on `/products` or `/stockBatches`.
2. **Identity spoofing**: Creating a `Product` with `ownerId: "victim_uid"`.
3. **Unverified email write**: Creating a `Product` when `email_verified == false`.
4. **Shadow field injection**: Creating a `Product` with extra key `isVerified: true`.
5. **Invalid rack topology**: Creating a `StockBatch` with `warehouse: "G", rackCode: "G9"` (Gudang G only has G1–G5).
6. **Warehouse/rack mismatch**: Creating a `StockBatch` with `warehouse: "A", rackCode: "B1"`.
7. **Orphan batch creation**: Creating a `StockBatch` referencing a non-existent `productId`.
8. **Negative or overflow quantity**: Updating `remainingQty` to `-5` or `> initialQty`.
9. **Terminal state bypass**: Deducting or transferring a `StockBatch` whose existing `status == 'depleted'`.
10. **Immutable audit tampering**: Updating or deleting a `/movements/{id}` document.
11. **Client timestamp forgery**: Creating a `Movement` with a backdated client timestamp instead of `request.time`.
12. **ID poisoning / DoW**: Creating a document with a 500-character ID or invalid characters (`../admin`).
