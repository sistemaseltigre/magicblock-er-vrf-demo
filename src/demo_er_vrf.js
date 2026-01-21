const { Keypair, PublicKey } = require('@solana/web3.js');
const MagicblockERService = require('./magicblock_er_service');
require('dotenv').config();

async function main() {
    const service = new MagicblockERService();

    const pvpId = process.env.PVP_ID || `demo-${Date.now()}`;
    const playerA = process.env.PVP_PLAYER_A
        ? new PublicKey(process.env.PVP_PLAYER_A)
        : service.payer.publicKey;
    const playerB = process.env.PVP_PLAYER_B
        ? new PublicKey(process.env.PVP_PLAYER_B)
        : Keypair.generate().publicKey;

    console.log('🧪 ER+VRF demo');
    console.log(`   pvpId: ${pvpId}`);
    console.log(`   playerA: ${playerA.toBase58()}`);
    console.log(`   playerB: ${playerB.toBase58()}`);

    const { sessionSeed, sessionPda, rngPda } = await service.openSession(
        pvpId,
        playerA,
        playerB
    );

    console.log('✅ Session opened');
    console.log(`   sessionPda: ${sessionPda.toBase58()}`);
    console.log(`   rngPda: ${rngPda.toBase58()}`);

    const { rngState, signature } = await service.requestNextPvpRandomness(sessionSeed, 0);
    console.log('✅ VRF requested');
    console.log(`   signature: ${signature}`);
    console.log(`   rootVersion: ${rngState.rootVersion}`);
    console.log(`   rootRandomness: ${Buffer.from(rngState.rootRandomness).toString('hex').slice(0, 32)}...`);

    const closeSig = await service.commitAndUndelegate(sessionSeed);
    console.log('✅ Session closed');
    console.log(`   signature: ${closeSig}`);
}

main().catch((err) => {
    console.error('❌ ER+VRF demo failed:', err?.message || err);
    process.exit(1);
});
