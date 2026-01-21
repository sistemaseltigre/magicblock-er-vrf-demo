const MagicBlockVRFService = require('./magicblock_vrf_service');
require('dotenv').config();

async function main() {
    const service = new MagicBlockVRFService(null);
    const tag = process.env.PVP_TAG || 'demo';

    console.log('🧪 Base VRF demo');
    const result = await service.requestPvpRoot(tag);

    const rootHex = Buffer.from(result.rootRandomness).toString('hex');
    console.log('✅ VRF fulfilled');
    console.log(`   rootVersion: ${result.rootVersion}`);
    console.log(`   rootRandomness: ${rootHex.slice(0, 32)}...`);

    const roll = service.deriveRoll(rootHex, 0, 1, 100);
    console.log(`   sample roll: ${roll}`);
}

main().catch((err) => {
    console.error('❌ VRF demo failed:', err?.message || err);
    process.exit(1);
});
