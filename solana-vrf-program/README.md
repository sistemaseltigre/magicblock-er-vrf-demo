# GableGuardians VRF Program

Solana program for verifiable randomness using MagicBlock VRF.

## Quick Start

### 1. Build
```bash
cd backend/solana-vrf-program
rm -f Cargo.lock
cargo build
anchor build
```

### 2. Get Program ID
```bash
solana address -k target/deploy/gable_vrf-keypair.json
```

### 3. Update Program ID
Edit `programs/gable_vrf/src/lib.rs` line 10:
```rust
declare_id!("YOUR_PROGRAM_ID_HERE");
```

### 4. Rebuild
```bash
anchor build
```

### 5. Deploy to Devnet
```bash
solana config set --url devnet
solana airdrop 2  # If needed
anchor deploy
```

### 6. Copy IDL
```bash
cp target/idl/gable_vrf.json ../gable_vrf_idl.json
```

### 7. Update Backend .env
```bash
VRF_PROGRAM_ID=<YOUR_PROGRAM_ID>
VRF_ORACLE_QUEUE=GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb
```

### 8. Test
```bash
cd ..
node test_vrf.js
```

## Program Functions

### `request_randomness(kill_count: u64)`
- Requests VRF from MagicBlock oracle
- Called by backend every 10 kills
- Stores seed based on kill_count

### `consume_randomness(randomness: [u8; 32])`
- Callback from VRF oracle
- Stores randomness in PDA
- Auto-called by oracle

### `mark_consumed()`
- Marks randomness as used
- Called by backend after processing drops

## Architecture

```
Backend → request_randomness() → MagicBlock Oracle
                                       ↓
                                 consume_randomness()
                                       ↓
Backend ← fetch PDA ← RandomnessState PDA
```

## Troubleshooting

### Cargo.lock version error
```bash
rm -f Cargo.lock
cargo generate-lockfile
```

### Build fails
```bash
anchor clean
cargo clean
anchor build
```

### Deployment fails
```bash
# Check balance
solana balance

# Check cluster
solana config get

# Increase compute units if needed
solana program deploy --max-len 200000 target/deploy/gable_vrf.so
```

## Oracle Queues

- **Devnet**: `GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb`
- **Mainnet**: Check MagicBlock docs

## Costs

- Devnet: Free (use airdrop)
- Mainnet: ~2-5 SOL for deployment
- Per VRF request: ~0.00001 SOL

## Next Steps

1. Deploy to devnet
2. Test with `test_vrf.js`
3. Integrate with `enemy_manager.js`
4. Test drop rates
5. Deploy to mainnet
