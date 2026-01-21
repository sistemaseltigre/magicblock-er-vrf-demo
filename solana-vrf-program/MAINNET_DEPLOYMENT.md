# Mainnet Deployment Guide

## 💰 Estimated Costs

### Deployment to Mainnet:
- **Program Deployment**: ~2.5 SOL (for 217KB program)
- **Account Rent**: ~0.5 SOL (for program data account)
- **Transaction Fees**: ~0.1 SOL (for deployment transactions)
- **Safety Buffer**: ~0.5 SOL (for unexpected costs)

**TOTAL ESTIMATED: ~3.6 SOL** (≈ $720 USD at $200/SOL)

### Ongoing Costs:
- **VRF Request**: ~0.000005 SOL per request
- **Per 1000 kills**: ~0.0005 SOL (batched strategy)
- **Monthly (10K kills)**: ~0.005 SOL (≈ $1 USD)

---

## 🔐 Secure Deployment Process

### Step 1: Prepare Your Wallet

You'll need a Solana wallet with:
- **Minimum**: 4 SOL (to be safe)
- **Recommended**: 5 SOL (includes buffer)

### Step 2: Get Your Private Key

From your Solana wallet (Phantom, Solflare, etc.):
1. Export your private key
2. It will be in format: `[1,2,3,4,...,64]` (array of 64 numbers)
3. **KEEP THIS SECURE** - Never share or commit to git

### Step 3: Run Deployment Script

```bash
cd backend/solana-vrf-program
node deploy_mainnet.js
```

The script will:
1. Show estimated costs
2. Ask for confirmation
3. **Securely** request your private key (input is hidden)
4. Verify wallet balance
5. Deploy to mainnet
6. Show final costs and program ID

### Step 4: Update Configuration

After successful deployment, update `backend/.env`:

```env
# Change from devnet to mainnet
SOLANA_RPC=https://api.mainnet-beta.solana.com

# Update with your deployed program ID
VRF_PROGRAM_ID=<YOUR_PROGRAM_ID>

# Get mainnet oracle queue from MagicBlock
VRF_ORACLE_QUEUE=<MAINNET_ORACLE_QUEUE>
```

---

## 🔒 Security Features

The deployment script:
- ✅ **Never stores** your private key to disk
- ✅ **Hides input** when typing private key
- ✅ **Clears memory** after use
- ✅ **Requires confirmation** before deploying
- ✅ **Shows all costs** before proceeding

---

## 📋 Pre-Deployment Checklist

- [ ] Program compiled (`anchor build` completed)
- [ ] Program tested on devnet
- [ ] Wallet has sufficient SOL (≥4 SOL)
- [ ] Private key ready (JSON array format)
- [ ] Mainnet oracle queue address obtained
- [ ] Backup of program keypair saved

---

## ⚠️ Important Notes

### Program Upgrades:
- The program authority is your deployer wallet
- You can upgrade the program later with the same authority
- Keep your deployer keypair safe for future upgrades

### Oracle Queue:
- Devnet queue: `GKE6d7iv8kCBrsxr78W3xVdjGLLLJnxsGiuzrsZCGEvb`
- Mainnet queue: Check [MagicBlock Docs](https://docs.magicblock.gg/)
- Different queues may have different costs

### Cost Optimization:
- Current batching (10 kills) is optimal
- Individual VRF would cost 10x more
- Monitor actual costs in `vrf_requests` table

---

## 🚨 Troubleshooting

### "Insufficient funds" error:
- Add more SOL to your wallet
- Minimum 4 SOL recommended

### "Program deployment failed":
- Check Solana network status
- Verify program size (should be ~217KB)
- Ensure program keypair exists

### "Invalid private key":
- Must be JSON array: `[1,2,3,...,64]`
- Exactly 64 numbers
- No spaces or formatting issues

---

## 📊 Cost Comparison

### Devnet (Testing):
- Deployment: FREE (use airdrop)
- VRF requests: FREE
- Perfect for testing

### Mainnet (Production):
- Deployment: ~3.6 SOL (one-time)
- VRF requests: ~0.000005 SOL each
- Batched (10 kills): ~0.0000005 SOL per kill
- **Profitable** with 0.000001 SOL player fee

---

## 🎯 After Deployment

1. **Test immediately** with small transactions
2. **Monitor logs** for any errors
3. **Track costs** in `vrf_requests` table
4. **Verify drops** are working correctly
5. **Scale gradually** as player count grows

---

## 💡 Tips

- Deploy during low network activity (cheaper fees)
- Keep ~1 SOL in deployer wallet for future upgrades
- Monitor Solana network status before deploying
- Save deployment transaction signature
- Document your program ID securely

---

## 📞 Support

If deployment fails:
1. Check Solana Explorer for transaction details
2. Verify network status: https://status.solana.com/
3. Review error messages carefully
4. Try again during off-peak hours

---

**Ready to deploy? Run `node deploy_mainnet.js` when you have your private key ready!**
