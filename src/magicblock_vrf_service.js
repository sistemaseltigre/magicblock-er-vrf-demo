const {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    Transaction,
    TransactionInstruction,
    sendAndConfirmTransaction,
    SYSVAR_SLOT_HASHES_PUBKEY,
} = require('@solana/web3.js');
const crypto = require('crypto');
const PVP_DEBUG = (process.env.PVP_DEBUG || 'false').toLowerCase() === 'true';
const fs = require('fs');
const mysql = require('mysql2/promise');
require('dotenv').config();

/**
 * MagicBlock VRF Service - Production Ready
 * 
 * Handles real VRF requests to MagicBlock on Solana devnet
 * - Requests VRF every 50 global kills
 * - Waits for oracle callback
 * - Derives random numbers deterministically
 * - Saves all data to database
 */

class MagicBlockVRFService {
    constructor(db = null) {
        // Database connection
        this.db = db;

        // Solana connection
        this.connection = new Connection(
            process.env.SOLANA_RPC || 'https://gablegu-solanad-fb07.devnet.rpcpool.com/74c55f2d-1b60-431e-9fd4-4843baeea58d',
            'confirmed'
        );

        // Program IDs
        this.PROGRAM_ID = new PublicKey(process.env.VRF_PROGRAM_ID || '5noZYmNbF6Y9btiFijLtacZTdLTNCoZ5yfbPKamHzTqA');
        this.ORACLE_QUEUE = new PublicKey(process.env.VRF_ORACLE_QUEUE || 'Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh');
        this.VRF_PROGRAM_ID = new PublicKey(process.env.VRF_PROGRAM || 'Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz');
        this.REQ_ROOT_IX = process.env.VRF_REQ_ROOT_IX || 'req_root';
        this.REQ_ROOT_LAYOUT = process.env.VRF_REQ_ROOT_LAYOUT || 'current';

        // Load payer keypair
        let payerPath = process.env.PAYER_KEYPAIR_PATH || `${process.env.HOME}/.config/solana/id.json`;

        // Expand tilde if present
        if (payerPath.startsWith('~')) {
            payerPath = payerPath.replace('~', process.env.HOME);
        }

        this.payer = Keypair.fromSecretKey(
            Uint8Array.from(JSON.parse(fs.readFileSync(payerPath, 'utf8')))
        );

        // Seeds
        this.PLAYER_SEED = Buffer.from('player');
        this.IDENTITY_SEED = Buffer.from('identity');

        console.log('✅ MagicBlock VRF Service initialized');
        console.log(`   Program: ${this.PROGRAM_ID.toBase58()}`);
        console.log(`   Payer: ${this.payer.publicKey.toBase58()}`);
    }

    /**
     * SHA256 hash
     */
    sha256(buf) {
        return crypto.createHash('sha256').update(buf).digest();
    }

    /**
     * Anchor instruction discriminator
     */
    ixDiscriminator(ixName) {
        return this.sha256(Buffer.from(`global:${ixName}`)).subarray(0, 8);
    }

    /**
     * Find Player PDA
     */
    findPlayerPda(owner) {
        return PublicKey.findProgramAddressSync(
            [this.PLAYER_SEED, owner.toBytes()],
            this.PROGRAM_ID
        )[0];
    }

    /**
     * Find Program Identity PDA
     */
    findProgramIdentityPda() {
        return PublicKey.findProgramAddressSync(
            [this.IDENTITY_SEED],
            this.PROGRAM_ID
        )[0];
    }

    /**
     * Build caller seed for VRF request
     */
    buildCallerSeed(owner, tag = 'vrf-game') {
        const h = crypto.createHash('sha256');
        h.update(owner.toBytes());
        h.update(Buffer.from(tag));
        h.update(Buffer.from(Date.now().toString()));
        return h.digest(); // 32 bytes
    }

    /**
     * Decode Player account data
     */
    decodePlayer(data) {
        const buf = Buffer.from(data);
        if (buf.length < 80) throw new Error(`Player data too short: ${buf.length}`);

        const owner = new PublicKey(buf.subarray(8, 40));
        const root = buf.subarray(40, 72);
        const rootVersion = buf.readUInt32LE(72);
        const deriveCounter = buf.readUInt32LE(76);

        return { owner, root, rootVersion, deriveCounter };
    }

    /**
     * Fetch Player account
     */
    async fetchPlayer(pda) {
        const acc = await this.connection.getAccountInfo(pda, 'processed');
        if (!acc?.data) return null;
        return this.decodePlayer(acc.data);
    }

    /**
     * Wait for VRF callback (root_version to increment)
     */
    async waitForCallback(pda, prevVersion, timeoutMs = 60000) {
        const start = Date.now();
        console.log(`⏳ Waiting for VRF callback (prev version: ${prevVersion})...`);

        while (Date.now() - start < timeoutMs) {
            const p = await this.fetchPlayer(pda);
            if (p && p.rootVersion > prevVersion) {
                console.log(`✅ Callback received! New version: ${p.rootVersion}`);
                return p;
            }
            await new Promise(r => setTimeout(r, 1000));
        }

        throw new Error('Timeout waiting for VRF callback');
    }

    /**
     * Initialize player (if not exists)
     */
    async initPlayer(ownerPubkey) {
        const pda = this.findPlayerPda(ownerPubkey);

        // Check if exists
        const existing = await this.fetchPlayer(pda);
        if (existing) {
            console.log(`Player already initialized (version: ${existing.rootVersion})`);
            return pda;
        }

        console.log('Initializing player...');

        const data = Buffer.concat([this.ixDiscriminator('init_player')]);
        const keys = [
            { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
            { pubkey: ownerPubkey, isSigner: true, isWritable: false },
            { pubkey: pda, isSigner: false, isWritable: true },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ];

        const ix = new TransactionInstruction({
            programId: this.PROGRAM_ID,
            keys,
            data
        });

        await sendAndConfirmTransaction(
            this.connection,
            new Transaction().add(ix),
            [this.payer],
            { commitment: 'confirmed' }
        );

        console.log(`✅ Player initialized at ${pda.toBase58()}`);
        return pda;
    }

    /**
     * Request new VRF root randomness
     * Returns: { signature, rootVersion, rootRandomness }
     */
    async requestNewRoot(killCount, batchNumber) {
        if (!this.db) {
            throw new Error('Database connection is required for requestNewRoot.');
        }
        console.log(`\n🎲 Requesting VRF for kill ${killCount} (batch ${batchNumber})`);

        const owner = this.payer.publicKey;
        const pda = this.findPlayerPda(owner);
        const programIdentityPda = this.findProgramIdentityPda();

        // Ensure player is initialized
        await this.initPlayer(owner);

        // Get current version
        const before = await this.fetchPlayer(pda);
        const prevVersion = before?.rootVersion ?? 0;

        // Build instruction
        const callerSeed = this.buildCallerSeed(owner);
        const data = Buffer.concat([
            this.ixDiscriminator(this.REQ_ROOT_IX),
            Buffer.from(callerSeed)
        ]);

        const keys = this.REQ_ROOT_LAYOUT === 'legacy'
            ? [
                { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                { pubkey: owner, isSigner: true, isWritable: false },
                { pubkey: pda, isSigner: false, isWritable: true },
                { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ]
            : this.REQ_ROOT_LAYOUT === 'legacy2'
                ? [
                    { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                    { pubkey: owner, isSigner: true, isWritable: false },
                    { pubkey: pda, isSigner: false, isWritable: true },
                    { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                    { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                    { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                    { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
                ]
                : [
                    { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                    { pubkey: owner, isSigner: true, isWritable: false },
                    { pubkey: pda, isSigner: false, isWritable: true },
                    { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                    { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                    { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                    { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
                ];

        const ix = new TransactionInstruction({
            programId: this.PROGRAM_ID,
            keys,
            data
        });
        if (process.env.VRF_DEBUG_KEYS === '1') {
            console.log('🔎 req_root keys:', keys.map((k) => k.pubkey.toBase58()).join(','));
        }

        // Send transaction
        const signature = await sendAndConfirmTransaction(
            this.connection,
            new Transaction().add(ix),
            [this.payer],
            { commitment: 'confirmed' }
        );

        console.log(`📡 VRF request sent: ${signature}`);

        // Save to database (pending) - using queryAsync helper
        const queryAsync = (sql, params) => {
            return new Promise((resolve, reject) => {
                this.db.query(sql, params, (err, results) => {
                    if (err) reject(err);
                    else resolve(results);
                });
            });
        };


        // Check if this batch already exists to avoid duplicates
        const existing = await queryAsync(
            "SELECT id FROM vrf_requests WHERE batch_number = ?",
            [batchNumber]
        );

        if (existing && existing.length > 0) {
            console.log(`⚠️ Batch ${batchNumber} already exists in DB, skipping INSERT`);
        } else {
            await queryAsync(
                `INSERT INTO vrf_requests 
                (kill_count, batch_number, signature, status, created_at) 
                VALUES (?, ?, ?, 'pending', NOW())`,
                [killCount, batchNumber, signature]
            );
        }

        // Wait for callback
        const after = await this.waitForCallback(pda, prevVersion);

        const rootRandomness = after.root.toString('hex');
        const rootVersion = after.rootVersion;

        console.log(`✅ VRF fulfilled!`);
        console.log(`   Version: ${rootVersion}`);
        console.log(`   Randomness: ${rootRandomness.substring(0, 32)}...`);

        // Update database (fulfilled) - using queryAsync helper
        await queryAsync(
            `UPDATE vrf_requests 
            SET root_version = ?, root_randomness = ?, status = 'fulfilled', fulfilled_at = NOW() 
            WHERE signature = ?`,
            [rootVersion, rootRandomness, signature]
        );

        return {
            signature,
            rootVersion,
            rootRandomness
        };
    }

    /**
     * Request a one-off VRF root without touching the database (PvP base mode).
     */
    async requestPvpRoot(tag = 'pvp') {
        const owner = this.payer.publicKey;
        const pda = this.findPlayerPda(owner);
        const programIdentityPda = this.findProgramIdentityPda();

        await this.initPlayer(owner);

        const before = await this.fetchPlayer(pda);
        const prevVersion = before?.rootVersion ?? 0;
        const callerSeed = this.buildCallerSeed(owner, tag);

        const data = Buffer.concat([
            this.ixDiscriminator(this.REQ_ROOT_IX),
            Buffer.from(callerSeed)
        ]);

        const keys = this.REQ_ROOT_LAYOUT === 'legacy'
            ? [
                { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                { pubkey: owner, isSigner: true, isWritable: false },
                { pubkey: pda, isSigner: false, isWritable: true },
                { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ]
            : this.REQ_ROOT_LAYOUT === 'legacy2'
                ? [
                    { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                    { pubkey: owner, isSigner: true, isWritable: false },
                    { pubkey: pda, isSigner: false, isWritable: true },
                    { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                    { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                    { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                    { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
                ]
                : [
                    { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                    { pubkey: owner, isSigner: true, isWritable: false },
                    { pubkey: pda, isSigner: false, isWritable: true },
                    { pubkey: this.ORACLE_QUEUE, isSigner: false, isWritable: true },
                    { pubkey: this.VRF_PROGRAM_ID, isSigner: false, isWritable: false },
                    { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                    { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                    { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
                ];

        const ix = new TransactionInstruction({
            programId: this.PROGRAM_ID,
            keys,
            data
        });
        if (process.env.VRF_DEBUG_KEYS === '1') {
            if (PVP_DEBUG) {
                console.log('🔎 req_root keys (pvp):', keys.map((k) => k.pubkey.toBase58()).join(','));
            }
        }

        await sendAndConfirmTransaction(
            this.connection,
            new Transaction().add(ix),
            [this.payer],
            { commitment: 'confirmed' }
        );

        const after = await this.waitForCallback(pda, prevVersion);
        return {
            rootVersion: after.rootVersion,
            rootRandomness: after.root
        };
    }

    /**
     * Derive random roll from root randomness
     * @param {string} rootRandomness - Hex string
     * @param {number} index - Index for this kill (0-49 within batch)
     * @param {number} min - Min value (default 1)
     * @param {number} max - Max value (default 100)
     * @returns {number} Random number between min and max
     */
    deriveRoll(rootRandomness, index, min = 1, max = 100) {
        const h = crypto.createHash('sha256');
        h.update(Buffer.from(rootRandomness, 'hex'));

        const indexBuf = Buffer.alloc(4);
        indexBuf.writeUInt32LE(index, 0);
        h.update(indexBuf);
        h.update(Buffer.from('kill'));

        const digest = h.digest();
        const x = digest.readBigUInt64LE(0);
        const range = BigInt(max - min + 1);
        const roll = Number(x % range) + min;

        return roll;
    }

    /**
     * Calculate drop based on roll
     * @param {number} roll - Random roll (1-100)
     * @returns {{ playDrop: boolean, solDrop: boolean, playRoll: number, solRoll: number }}
     */
    calculateDrop(roll) {
        // Get drop rates from environment
        const playDropRate = parseInt(process.env.PLAY_DROP_RATE || '20');
        const solDropRate = parseFloat(process.env.SOL_DROP_RATE || '0.05');

        // PLAY drop check
        const playDrop = roll <= playDropRate;

        // SOL drop check (0.05% = 5 in 10000)
        const solRoll = Math.random() * 10000;
        const solDrop = solRoll <= (solDropRate * 100); // Convert 0.05 to 5

        return {
            playDrop,
            solDrop,
            playRoll: roll,
            solRoll: solRoll / 100 // Convert to percentage
        };
    }
}

module.exports = MagicBlockVRFService;
