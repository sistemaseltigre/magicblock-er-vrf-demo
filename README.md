# magiblock-demo

Minimal demo package for MagicBlock ER + VRF using the current Gable Guardians code.

## Contents
- `solana-vrf-program/` - Solana program source (Anchor) used for VRF.
- `src/magicblock_er_service.js` - ER session + VRF request helper.
- `src/magicblock_vrf_service.js` - Base VRF helper (non-ER).
- `src/demo_er_vrf.js` - ER + VRF demo script.
- `src/demo_vrf_root.js` - Base VRF demo script.
- `gable_vrf_idl.json` - Program IDL for reference.
- `.env` - Copied from the main backend (devnet values). Treat as sensitive.

## Quick Start
1) Install deps
```
npm install
```

2) Ensure your payer keypair is available
- Default: `~/.config/solana/id.json`
- Or set `PAYER_KEYPAIR_PATH` in `.env`

3) Run the ER + VRF demo
```
npm run demo:er
```

4) Run the base VRF demo
```
npm run demo:vrf
```

5) Run the ER multi-hit test (session open -> hits -> close)
```
npm test
```

## Environment
The demo reads from `.env`. The most important vars:
- `SOLANA_RPC`
- `PVP_VRF_PROGRAM_ID` / `VRF_PROGRAM_ID`
- `PVP_VRF_PROGRAM` / `VRF_PROGRAM`
- `PVP_VRF_ORACLE_QUEUE` / `VRF_ORACLE_QUEUE`
- `MAGICBLOCK_ROUTER_RPC`
- `MAGICBLOCK_VALIDATOR_RPC`
- `MAGICBLOCK_VALIDATOR_ID`
- `PAYER_KEYPAIR_PATH`

## Notes
- Requires Node 18+ for native `fetch`.
- ER flow uses MagicBlock router endpoints, so make sure those are reachable and set in `.env`.
- The `.env` file contains secrets. Share only after scrubbing.
