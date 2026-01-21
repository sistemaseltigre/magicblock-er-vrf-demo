# MagicBlock VRF Deployment Guide

## Step 1: Build the Program

```bash
cd backend/solana-vrf-program
anchor build
```

## Step 2: Get Program ID

```bash
solana address -k target/deploy/gable_vrf-keypair.json
```

Copy this address and update:
- `lib.rs` line 9: `declare_id!("YOUR_PROGRAM_ID_HERE");`
- `Anchor.toml` programs sections

## Step 3: Rebuild with Correct ID

```bash
anchor build
```

## Step 4: Deploy to Devnet

```bash
# Set cluster to devnet
solana config set --url devnet

# Airdrop SOL for deployment (if needed)
solana airdrop 2

# Deploy
anchor deploy
```

## Step 5: Get IDL

```bash
# IDL is generated at target/idl/gable_vrf.json
cp target/idl/gable_vrf.json ../../gable_vrf_idl.json
```

## Step 6: Update Backend .env

```bash
# Add to backend/.env
VRF_PROGRAM_ID=<YOUR_DEPLOYED_PROGRAM_ID>
VRF_ORACLE_QUEUE=GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb
```

## Step 7: Test on Devnet

```bash
cd ../..
node test_vrf.js
```

## Step 8: Deploy to Mainnet (After Testing)

```bash
cd solana-vrf-program

# Switch to mainnet
solana config set --url mainnet-beta

# Deploy (costs ~2-5 SOL)
anchor deploy

# Update .env with mainnet program ID
```

## Important Notes

1. **Oracle Queue**: 
   - Devnet: `GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb`
   - Mainnet: Check MagicBlock docs for mainnet queue

2. **Costs**:
   - Devnet: Free (use airdrop)
   - Mainnet: ~2-5 SOL for deployment

3. **Testing**:
   - Always test on devnet first
   - Verify VRF responses before mainnet

## Troubleshooting

### Build Errors
```bash
# Update Rust
rustup update

# Clean and rebuild
anchor clean
anchor build
```

### Deployment Fails
```bash
# Check balance
solana balance

# Check cluster
solana config get
```

### VRF Not Responding
- Verify oracle queue address
- Check program logs: `solana logs <PROGRAM_ID>`
- Ensure sufficient SOL for rent

## Next Steps

After successful devnet deployment:
1. Update backend .env with program ID
2. Run integration tests
3. Verify drop rates
4. Deploy to mainnet
