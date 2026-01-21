const { Keypair, PublicKey } = require('@solana/web3.js');
const MagicblockERService = require('./magicblock_er_service');
require('dotenv').config();

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
    const service = new MagicblockERService();

    if (!process.env.MAGICBLOCK_ROUTER_RPC) {
        throw new Error('MAGICBLOCK_ROUTER_RPC is required for ER demo.');
    }

    const pvpId = process.env.PVP_ID || `demo-${Date.now()}`;
    const playerA = process.env.PVP_PLAYER_A
        ? new PublicKey(process.env.PVP_PLAYER_A)
        : service.payer.publicKey;
    const playerB = process.env.PVP_PLAYER_B
        ? new PublicKey(process.env.PVP_PLAYER_B)
        : Keypair.generate().publicKey;

    const hitCount = Number(process.env.PVP_HITS || 6);
    const hitDelayMs = Number(process.env.PVP_HIT_DELAY_MS || 800);

    console.log('🧪 ER session test (multi-hit)');
    console.log(`   pvpId: ${pvpId}`);
    console.log(`   playerA: ${playerA.toBase58()}`);
    console.log(`   playerB: ${playerB.toBase58()}`);
    console.log(`   hits: ${hitCount}`);

    const { sessionSeed, sessionPda, rngPda } = await service.openSession(
        pvpId,
        playerA,
        playerB
    );

    console.log('✅ Session opened');
    console.log(`   sessionPda: ${sessionPda.toBase58()}`);
    console.log(`   rngPda: ${rngPda.toBase58()}`);

    const { rngState, signature } = await service.requestNextPvpRandomness(sessionSeed, 0);
    console.log('✅ Initial VRF requested');
    console.log(`   signature: ${signature}`);
    console.log(`   rootVersion: ${rngState.rootVersion}`);
    console.log(`   rootRandomness: ${Buffer.from(rngState.rootRandomness).toString('hex').slice(0, 32)}...`);

    for (let i = 0; i < hitCount; i += 1) {
        const event = {
            type: 'hit',
            index: i + 1,
            ts: Date.now(),
            attacker: playerA.toBase58(),
            defender: playerB.toBase58(),
            damage: 5 + i,
        };
        const eventBytes = Buffer.from(JSON.stringify(event), 'utf8');
        await service.recordEvent(sessionSeed, eventBytes);
        console.log(`⚔️  Hit ${i + 1}/${hitCount} recorded`);
        if (i < hitCount - 1) {
            await sleep(hitDelayMs);
        }
    }

    const closeSig = await service.commitAndUndelegate(sessionSeed);
    console.log('✅ Session closed');
    console.log(`   signature: ${closeSig}`);
}

main().catch((err) => {
    console.error('❌ ER session test failed:', err?.message || err);
    process.exit(1);
});
