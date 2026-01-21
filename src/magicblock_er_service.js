const {
    Connection,
    Keypair,
    PublicKey,
    SystemProgram,
    Transaction,
    TransactionInstruction,
    SendTransactionError,
    sendAndConfirmTransaction,
    SYSVAR_SLOT_HASHES_PUBKEY,
} = require('@solana/web3.js');
const crypto = require('crypto');
const fs = require('fs');

const DELEGATION_PROGRAM_ID = new PublicKey(
    'DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh'
);
const MAGIC_PROGRAM_ID = new PublicKey(
    'Magic11111111111111111111111111111111111111'
);
const MAGIC_CONTEXT_ID = new PublicKey(
    'MagicContext1111111111111111111111111111111'
);
const PVP_DEBUG = (process.env.PVP_DEBUG || 'false').toLowerCase() === 'true';

function sha256(buf) {
    return crypto.createHash('sha256').update(buf).digest();
}

function ixDiscriminator(ixName) {
    return sha256(Buffer.from(`global:${ixName}`)).subarray(0, 8);
}

function accountDiscriminator(name) {
    return sha256(Buffer.from(`account:${name}`)).subarray(0, 8);
}

function parseIgnoredWritablePubkeys() {
    const raw = process.env.MAGICBLOCK_IGNORE_WRITABLE_PUBKEYS || '';
    return new Set(raw.split(',').map((s) => s.trim()).filter(Boolean));
}

function getWritableAccounts(transaction, opts = {}) {
    const writable = new Set();
    const ignored = parseIgnoredWritablePubkeys();
    const includeFeePayer = opts.includeFeePayer !== false;
    if (includeFeePayer && transaction.feePayer) {
        const addr = transaction.feePayer.toBase58();
        if (!ignored.has(addr)) {
            writable.add(addr);
        }
    }
    for (const instruction of transaction.instructions) {
        for (const key of instruction.keys) {
            if (key.isWritable) {
                const addr = key.pubkey.toBase58();
                if (!ignored.has(addr)) {
                    writable.add(addr);
                }
            }
        }
    }
    return Array.from(writable);
}

function getWritableAccountInfo(transaction, opts = {}) {
    const info = new Map();
    const ignored = parseIgnoredWritablePubkeys();
    const includeFeePayer = opts.includeFeePayer !== false;
    const add = (pubkey, label) => {
        const addr = typeof pubkey === 'string' ? pubkey : pubkey.toBase58();
        if (ignored.has(addr)) return;
        const entry = info.get(addr) || { addr, labels: [] };
        entry.labels.push(label);
        info.set(addr, entry);
    };
    if (includeFeePayer && transaction.feePayer) {
        add(transaction.feePayer, 'feePayer');
    }
    transaction.instructions.forEach((instruction, ixIndex) => {
        instruction.keys.forEach((key, keyIndex) => {
            if (key.isWritable) {
                add(key.pubkey, `ix${ixIndex}:key${keyIndex}`);
            }
        });
    });
    return Array.from(info.values());
}

class MagicRouterConnection extends Connection {
    constructor(endpoint, commitmentOrConfig, opts = {}) {
        super(endpoint, commitmentOrConfig);
        this._sendConnection = opts.sendConnection || null;
    }

    async getDelegationStatus(account) {
        const address = typeof account === 'string' ? account : account.toBase58();
        const debug = process.env.MAGICBLOCK_DEBUG_DELEGATION === '1';
        const res = await fetch(`${this.rpcEndpoint}/getDelegationStatus`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'getDelegationStatus',
                params: [address]
            })
        });
        let data;
        try {
            data = await res.json();
        } catch (err) {
            if (debug) {
                console.log('⚠️ Delegation status JSON parse failed:', {
                    status: res.status,
                    statusText: res.statusText,
                    address
                });
            }
            return undefined;
        }
        if (debug) {
            console.log('🔎 Delegation status raw response:', {
                status: res.status,
                statusText: res.statusText,
                address,
                error: data?.error,
                result: data?.result
            });
        }
        return data?.result;
    }

    async sendRawTransaction(rawTransaction, options) {
        if (this._sendConnection) {
            return this._sendConnection.sendRawTransaction(rawTransaction, options);
        }
        return super.sendRawTransaction(rawTransaction, options);
    }

    async confirmTransaction(strategy, commitment) {
        if (this._sendConnection) {
            return this._sendConnection.confirmTransaction(strategy, commitment);
        }
        return super.confirmTransaction(strategy, commitment);
    }

    async getTransaction(signature, config) {
        if (this._sendConnection) {
            return this._sendConnection.getTransaction(signature, config);
        }
        return super.getTransaction(signature, config);
    }

    async getSignatureStatuses(signatures, config) {
        if (this._sendConnection) {
            return this._sendConnection.getSignatureStatuses(signatures, config);
        }
        return super.getSignatureStatuses(signatures, config);
    }

    async getLatestBlockhashForTransaction(transaction) {
        const includeFeePayer = process.env.MAGICBLOCK_EXCLUDE_FEEPAYER !== '1';
        const writableAccounts = getWritableAccounts(transaction, { includeFeePayer });
        const res = await fetch(this.rpcEndpoint, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                jsonrpc: '2.0',
                id: 1,
                method: 'getBlockhashForAccounts',
                params: [writableAccounts]
            })
        });
        const data = await res.json();
        if (data?.error || !data?.result?.blockhash) {
            console.warn('⚠️  getBlockhashForAccounts failed; falling back to getLatestBlockhash.', {
                error: data?.error,
                endpoint: this.rpcEndpoint
            });
            return this.getLatestBlockhash();
        }
        return data.result;
    }

    async sendAndConfirmTransaction(transaction, signers, options = {}) {
        const blockhash = await this.getLatestBlockhashForTransaction(transaction);
        transaction.recentBlockhash = blockhash.blockhash;
        transaction.lastValidBlockHeight = blockhash.lastValidBlockHeight;

        if (Array.isArray(signers)) {
            transaction.sign(...signers);
        }
        const signature = await this.sendRawTransaction(transaction.serialize(), options);
        const status = (
            await this.confirmTransaction(
                {
                    signature,
                    blockhash: transaction.recentBlockhash,
                    lastValidBlockHeight: transaction.lastValidBlockHeight,
                },
                options.commitment
            )
        ).value;

        if (status.err != null) {
            throw new SendTransactionError({
                action: 'send',
                signature,
                transactionMessage: `Status: (${JSON.stringify(status)})`,
            });
        }
        return signature;
    }
}

class MagicblockERService {
    constructor() {
        this.baseRpc = process.env.MAGICBLOCK_BASE_RPC
            || process.env.MAGICBLOCK_VALIDATOR_RPC
            || process.env.SOLANA_RPC
            || 'https://api.mainnet-beta.solana.com';
        this.routerRpc = process.env.MAGICBLOCK_ROUTER_RPC || '';
        this.connection = new Connection(this.baseRpc, 'confirmed');
        this.validatorRpc = process.env.MAGICBLOCK_VALIDATOR_RPC || '';
        this.validatorConnection = this.validatorRpc
            ? new Connection(this.validatorRpc, 'confirmed')
            : null;
        this.routerConnection = this.routerRpc
            ? new MagicRouterConnection(this.routerRpc, 'confirmed', {
                sendConnection: this.validatorConnection
            })
            : null;

        const programId = process.env.PVP_VRF_PROGRAM_ID
            || process.env.VRF_PROGRAM_ID
            || '5noZYmNbF6Y9btiFijLtacZTdLTNCoZ5yfbPKamHzTqA';
        this.programId = new PublicKey(programId);
        this.vrfProgramId = new PublicKey(
            process.env.PVP_VRF_PROGRAM
            || process.env.VRF_PROGRAM
            || 'Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz'
        );
        this.oracleQueue = new PublicKey(
            process.env.PVP_VRF_ORACLE_QUEUE
            || process.env.VRF_ORACLE_QUEUE
            || 'Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh'
        );

        let payerPath = process.env.PAYER_KEYPAIR_PATH || `${process.env.HOME}/.config/solana/id.json`;
        if (payerPath.startsWith('~')) {
            payerPath = payerPath.replace('~', process.env.HOME);
        }
        this.payer = Keypair.fromSecretKey(
            Uint8Array.from(JSON.parse(fs.readFileSync(payerPath, 'utf8')))
        );

        let routerPayerPath = process.env.MAGICBLOCK_PAYER_KEYPAIR_PATH || payerPath;
        if (routerPayerPath.startsWith('~')) {
            routerPayerPath = routerPayerPath.replace('~', process.env.HOME);
        }
        this.routerPayer = Keypair.fromSecretKey(
            Uint8Array.from(JSON.parse(fs.readFileSync(routerPayerPath, 'utf8')))
        );

        this.commitFrequencyMs = Number(process.env.MAGICBLOCK_COMMIT_FREQUENCY_MS || 0xffffffff);
        console.log('✅ MagicBlock ER Service initialized');
        console.log(`   Program: ${this.programId.toBase58()}`);
        console.log(`   Oracle queue: ${this.oracleQueue.toBase58()}`);
        console.log(`   Router RPC: ${this.routerRpc || '(unset)'}`);
        if (process.env.MAGICBLOCK_DEBUG === '1') {
            console.log(`   Base RPC: ${this.baseRpc || '(unset)'}`);
            console.log(`   Validator RPC: ${this.validatorRpc || '(unset)'}`);
        }
    }

    ensureRouter() {
        if (!this.routerConnection) {
            throw new Error('MAGICBLOCK_ROUTER_RPC is not configured.');
        }
    }

    deriveSessionSeed(pvpId) {
        return sha256(Buffer.from(pvpId));
    }

    getProgramIdentityPda() {
        return PublicKey.findProgramAddressSync(
            [Buffer.from('identity')],
            this.programId
        )[0];
    }

    getPvpPdas(sessionSeed) {
        const sessionPda = PublicKey.findProgramAddressSync(
            [Buffer.from('ps'), sessionSeed],
            this.programId
        )[0];
        const rngPda = PublicKey.findProgramAddressSync(
            [Buffer.from('pr'), sessionSeed],
            this.programId
        )[0];
        return { sessionPda, rngPda };
    }

    decodePvpRngAccount(data) {
        if (!data || data.length < 8 + 32 + 32 + 4 + 4) return null;
        const expected = accountDiscriminator('PvpRng');
        const disc = data.subarray(0, 8);
        if (!disc.equals(expected)) return null;
        const sessionId = data.subarray(8, 40);
        const rootRandomness = data.subarray(40, 72);
        const rootVersion = data.readUInt32LE(72);
        const deriveCounter = data.readUInt32LE(76);
        return {
            sessionId,
            rootRandomness,
            rootVersion,
            deriveCounter,
        };
    }

    async fetchPvpRng(sessionSeed) {
        const { rngPda } = this.getPvpPdas(sessionSeed);
        const conn = this.routerConnection || this.connection;
        const acc = await conn.getAccountInfo(rngPda);
        if (!acc || !acc.data) return null;
        return this.decodePvpRngAccount(acc.data);
    }

    async waitForRngUpdate(sessionSeed, prevVersion, timeoutMs = 60000) {
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const state = await this.fetchPvpRng(sessionSeed);
            if (state && state.rootVersion > prevVersion) return state;
            await new Promise((r) => setTimeout(r, 1000));
        }
        throw new Error('Timeout waiting for PvP VRF update');
    }

    async waitForDelegation(sessionSeed, timeoutMs = 20000) {
        if (!this.routerConnection) return;
        const { sessionPda, rngPda } = this.getPvpPdas(sessionSeed);
        const debug = process.env.MAGICBLOCK_DEBUG_DELEGATION === '1';
        if (debug) {
            console.log('🔎 Delegation check start:', {
                sessionPda: sessionPda.toBase58(),
                rngPda: rngPda.toBase58(),
                timeoutMs,
            });
        }
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const sessStatus = await this.routerConnection.getDelegationStatus(sessionPda);
            const rngStatus = await this.routerConnection.getDelegationStatus(rngPda);
            if (debug) {
                console.log('🔎 Delegation status:', {
                    elapsedMs: Date.now() - start,
                    session: {
                        isDelegated: sessStatus?.isDelegated,
                        validator: sessStatus?.validator,
                        err: sessStatus?.err,
                    },
                    rng: {
                        isDelegated: rngStatus?.isDelegated,
                        validator: rngStatus?.validator,
                        err: rngStatus?.err,
                    },
                });
            }
            if (sessStatus?.isDelegated && rngStatus?.isDelegated) return;
            await new Promise((r) => setTimeout(r, 1000));
        }
        if (debug) {
            console.log('❌ Delegation check timeout:', {
                sessionPda: sessionPda.toBase58(),
                rngPda: rngPda.toBase58(),
            });
        }
        throw new Error('Timeout waiting for delegation status');
    }

    async waitForDelegationStatus(pubkey, timeoutMs = 10000) {
        if (!this.routerConnection) return;
        const address = typeof pubkey === 'string' ? pubkey : pubkey.toBase58();
        const debug = process.env.MAGICBLOCK_DEBUG_DELEGATION === '1';
        if (debug) {
            console.log('🔎 Delegation status check start:', {
                address,
                timeoutMs,
            });
        }
        const start = Date.now();
        while (Date.now() - start < timeoutMs) {
            const status = await this.routerConnection.getDelegationStatus(address);
            if (debug) {
                console.log('🔎 Delegation status:', {
                    elapsedMs: Date.now() - start,
                    address,
                    isDelegated: status?.isDelegated,
                    validator: status?.validator,
                    err: status?.err,
                });
            }
            if (status?.isDelegated) return;
            await new Promise((r) => setTimeout(r, 1000));
        }
        if (debug) {
            console.log('❌ Delegation status timeout:', { address });
        }
        throw new Error(`Timeout waiting for delegation status: ${address}`);
    }

    getDelegationPdas(delegatedAccount) {
        return this.getDelegationPdasForOwner(delegatedAccount, this.programId);
    }

    getDelegationPdasForOwner(delegatedAccount, ownerProgramId) {
        const bufferPda = PublicKey.findProgramAddressSync(
            [Buffer.from('buffer'), delegatedAccount.toBytes()],
            ownerProgramId
        )[0];
        const delegationRecord = PublicKey.findProgramAddressSync(
            [Buffer.from('delegation'), delegatedAccount.toBytes()],
            DELEGATION_PROGRAM_ID
        )[0];
        const delegationMetadata = PublicKey.findProgramAddressSync(
            [Buffer.from('delegation-metadata'), delegatedAccount.toBytes()],
            DELEGATION_PROGRAM_ID
        )[0];
        return { bufferPda, delegationRecord, delegationMetadata };
    }

    // Router fee payer should remain system-owned; delegation is only for PDAs.

    buildInitPvpSessionIx(sessionSeed, playerA, playerB) {
        const { sessionPda } = this.getPvpPdas(sessionSeed);
        const data = Buffer.concat([
            ixDiscriminator('init_sess'),
            Buffer.from(sessionSeed),
            playerA.toBuffer(),
            playerB.toBuffer(),
        ]);
        return new TransactionInstruction({
            programId: this.programId,
            keys: [
                { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                { pubkey: sessionPda, isSigner: false, isWritable: true },
                { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ],
            data,
        });
    }

    buildInitPvpRngIx(sessionSeed) {
        const { rngPda } = this.getPvpPdas(sessionSeed);
        const data = Buffer.concat([
            ixDiscriminator('init_rng'),
            Buffer.from(sessionSeed),
        ]);
        return new TransactionInstruction({
            programId: this.programId,
            keys: [
                { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
                { pubkey: rngPda, isSigner: false, isWritable: true },
                { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ],
            data,
        });
    }

    buildDelegatePvpSessionIx(sessionSeed, commitFrequencyMs) {
        const { sessionPda } = this.getPvpPdas(sessionSeed);
        const { bufferPda, delegationRecord, delegationMetadata } = this.getDelegationPdas(sessionPda);
        const data = Buffer.alloc(8 + 32 + 4);
        ixDiscriminator('del_pvp_sess').copy(data, 0);
        Buffer.from(sessionSeed).copy(data, 8);
        data.writeUInt32LE(commitFrequencyMs, 40);
        const keys = [
            { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
            { pubkey: sessionPda, isSigner: false, isWritable: true },
            { pubkey: bufferPda, isSigner: false, isWritable: true },
            { pubkey: delegationRecord, isSigner: false, isWritable: true },
            { pubkey: delegationMetadata, isSigner: false, isWritable: true },
            { pubkey: this.programId, isSigner: false, isWritable: false },
            { pubkey: DELEGATION_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ];
        if (process.env.MAGICBLOCK_VALIDATOR_ID) {
            keys.push({
                pubkey: new PublicKey(process.env.MAGICBLOCK_VALIDATOR_ID),
                isSigner: false,
                isWritable: false
            });
        }

        return new TransactionInstruction({
            programId: this.programId,
            keys,
            data,
        });
    }

    buildDelegatePvpRngIx(sessionSeed, commitFrequencyMs) {
        const { rngPda } = this.getPvpPdas(sessionSeed);
        const { bufferPda, delegationRecord, delegationMetadata } = this.getDelegationPdas(rngPda);
        const data = Buffer.alloc(8 + 32 + 4);
        ixDiscriminator('del_pvp_rng').copy(data, 0);
        Buffer.from(sessionSeed).copy(data, 8);
        data.writeUInt32LE(commitFrequencyMs, 40);
        const keys = [
            { pubkey: this.payer.publicKey, isSigner: true, isWritable: true },
            { pubkey: rngPda, isSigner: false, isWritable: true },
            { pubkey: bufferPda, isSigner: false, isWritable: true },
            { pubkey: delegationRecord, isSigner: false, isWritable: true },
            { pubkey: delegationMetadata, isSigner: false, isWritable: true },
            { pubkey: this.programId, isSigner: false, isWritable: false },
            { pubkey: DELEGATION_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
        ];
        if (process.env.MAGICBLOCK_VALIDATOR_ID) {
            keys.push({
                pubkey: new PublicKey(process.env.MAGICBLOCK_VALIDATOR_ID),
                isSigner: false,
                isWritable: false
            });
        }

        return new TransactionInstruction({
            programId: this.programId,
            keys,
            data,
        });
    }

    buildRequestPvpRootIx(sessionSeed, callerSeed, opts = {}) {
        const { rngPda } = this.getPvpPdas(sessionSeed);
        const programIdentityPda = this.getProgramIdentityPda();
        const oracleQueue = this.oracleQueue || new PublicKey(
            process.env.PVP_VRF_ORACLE_QUEUE
            || process.env.VRF_ORACLE_QUEUE
            || 'Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh'
        );
        const reqIx = process.env.VRF_REQ_PVP_ROOT_IX || 'req_pvp_root_er';
        const oracleQueueWritable = opts.oracleQueueWritable === true;
        const data = Buffer.concat([
            ixDiscriminator(reqIx),
            Buffer.from(sessionSeed),
            Buffer.from(callerSeed),
        ]);
        return new TransactionInstruction({
            programId: this.programId,
            keys: [
                { pubkey: this.routerPayer.publicKey, isSigner: true, isWritable: true },
                { pubkey: rngPda, isSigner: false, isWritable: true },
                { pubkey: oracleQueue, isSigner: false, isWritable: oracleQueueWritable },
                { pubkey: this.vrfProgramId, isSigner: false, isWritable: false },
                { pubkey: programIdentityPda, isSigner: false, isWritable: false },
                { pubkey: SYSVAR_SLOT_HASHES_PUBKEY, isSigner: false, isWritable: false },
                { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
            ],
            data,
        });
    }

    buildRecordEventIx(sessionSeed, eventBytes) {
        const { sessionPda } = this.getPvpPdas(sessionSeed);
        const eventLen = Buffer.alloc(4);
        eventLen.writeUInt32LE(eventBytes.length, 0);
        const data = Buffer.concat([
            ixDiscriminator('rec_evt'),
            Buffer.from(sessionSeed),
            eventLen,
            Buffer.from(eventBytes),
        ]);
        return new TransactionInstruction({
            programId: this.programId,
            keys: [
                { pubkey: this.routerPayer.publicKey, isSigner: true, isWritable: false },
                { pubkey: sessionPda, isSigner: false, isWritable: true },
            ],
            data,
        });
    }

    buildClosePvpSessionIx(sessionSeed) {
        const { sessionPda, rngPda } = this.getPvpPdas(sessionSeed);
        const data = Buffer.concat([
            ixDiscriminator('close_pvp_session'),
            Buffer.from(sessionSeed),
        ]);
        return new TransactionInstruction({
            programId: this.programId,
            keys: [
                { pubkey: this.routerPayer.publicKey, isSigner: true, isWritable: true },
                { pubkey: sessionPda, isSigner: false, isWritable: true },
                { pubkey: rngPda, isSigner: false, isWritable: true },
                { pubkey: MAGIC_CONTEXT_ID, isSigner: false, isWritable: true },
                { pubkey: MAGIC_PROGRAM_ID, isSigner: false, isWritable: false },
            ],
            data,
        });
    }

    async openSession(pvpId, playerA, playerB) {
        const sessionSeed = this.deriveSessionSeed(pvpId);
        const initSessionIx = this.buildInitPvpSessionIx(sessionSeed, playerA, playerB);
        const initRngIx = this.buildInitPvpRngIx(sessionSeed);
        const initTx = new Transaction().add(initSessionIx, initRngIx);
        initTx.feePayer = this.payer.publicKey;
        try {
            await sendAndConfirmTransaction(this.connection, initTx, [this.payer]);
        } catch (err) {
            await this.logSendTransactionError(err, this.connection, 'init_session', initTx, [this.payer]);
            throw err;
        }

        const delegateSessionIx = this.buildDelegatePvpSessionIx(sessionSeed, this.commitFrequencyMs);
        const delegateRngIx = this.buildDelegatePvpRngIx(sessionSeed, this.commitFrequencyMs);
        const delegateTx = new Transaction().add(delegateSessionIx, delegateRngIx);
        delegateTx.feePayer = this.payer.publicKey;
        try {
            await sendAndConfirmTransaction(this.connection, delegateTx, [this.payer]);
        } catch (err) {
            await this.logSendTransactionError(err, this.connection, 'delegate_session', delegateTx, [this.payer]);
            throw err;
        }
        await this.waitForDelegation(sessionSeed);

        if (PVP_DEBUG) {
            console.log(`✅ PvP ER session opened (pvpId: ${pvpId})`);
        }
        return { sessionSeed, ...this.getPvpPdas(sessionSeed) };
    }

    async requestSessionVrf(sessionSeed) {
        this.ensureRouter();
        const callerSeed = crypto.randomBytes(32);
        const oracleQueueWritable = (process.env.MAGICBLOCK_VRF_QUEUE_WRITABLE || 'true') === 'true';
        const requestIx = this.buildRequestPvpRootIx(sessionSeed, callerSeed, {
            oracleQueueWritable
        });
        const tx = new Transaction().add(requestIx);
        tx.feePayer = this.routerPayer.publicKey;
        if (process.env.MAGICBLOCK_DEBUG === '1') {
            console.log('request_vrf ix keys:', requestIx.keys.map((key, index) => ({
                index,
                pubkey: key.pubkey.toBase58(),
                isSigner: key.isSigner,
                isWritable: key.isWritable
            })));
            const includeFeePayer = process.env.MAGICBLOCK_EXCLUDE_FEEPAYER !== '1';
            const writable = getWritableAccountInfo(tx, { includeFeePayer });
            const statuses = await Promise.all(writable.map(async (entry) => {
                const status = await this.routerConnection.getDelegationStatus(entry.addr);
                return { ...entry, delegated: !!status?.isDelegated };
            }));
            console.log('Writable accounts:', statuses);
        }
        try {
            const sig = await this.routerConnection.sendAndConfirmTransaction(tx, [this.routerPayer]);
            if (PVP_DEBUG) {
                console.log(`✅ PvP ER VRF requested (sig: ${sig})`);
            }
            return { callerSeed, signature: sig };
        } catch (err) {
            await this.logSendTransactionError(err, this.routerConnection, 'request_vrf', tx, [this.routerPayer]);
            throw err;
        }
    }

    async recordEvent(sessionSeed, eventBytes) {
        this.ensureRouter();
        const ix = this.buildRecordEventIx(sessionSeed, eventBytes);
        const tx = new Transaction().add(ix);
        tx.feePayer = this.routerPayer.publicKey;
        try {
            await this.routerConnection.sendAndConfirmTransaction(tx, [this.routerPayer]);
        } catch (err) {
            await this.logSendTransactionError(err, this.routerConnection, 'record_event', tx, [this.routerPayer]);
            throw err;
        }
    }

    async ensurePvpRandomness(sessionSeed, minVersion) {
        const state = await this.fetchPvpRng(sessionSeed);
        const emptyRoot = !state || state.rootRandomness.every((b) => b === 0);
        if (!emptyRoot && state.rootVersion >= minVersion) return state;

        const prevVersion = state ? state.rootVersion : 0;
        await this.requestSessionVrf(sessionSeed);
        return this.waitForRngUpdate(sessionSeed, prevVersion);
    }

    async requestNextPvpRandomness(sessionSeed, prevVersion) {
        const baseline = Number.isFinite(prevVersion) ? prevVersion : 0;
        const { signature } = await this.requestSessionVrf(sessionSeed);
        const rngState = await this.waitForRngUpdate(sessionSeed, baseline);
        return { rngState, signature };
    }

    async commitAndUndelegate(sessionSeed) {
        this.ensureRouter();
        const closeIx = this.buildClosePvpSessionIx(sessionSeed);
        const tx = new Transaction().add(closeIx);
        tx.feePayer = this.routerPayer.publicKey;
        if (process.env.MAGICBLOCK_DEBUG === '1') {
            console.log('close_pvp_session ix keys:', closeIx.keys.map((key, index) => ({
                index,
                pubkey: key.pubkey.toBase58(),
                isSigner: key.isSigner,
                isWritable: key.isWritable
            })));
        }
        try {
            const sig = await this.routerConnection.sendAndConfirmTransaction(tx, [this.routerPayer]);
            if (PVP_DEBUG) {
                console.log(`✅ MagicBlock close_pvp_session confirmed: ${sig}`);
            }
            return sig;
        } catch (err) {
            await this.logSendTransactionError(err, this.routerConnection, 'close_pvp_session', tx, [this.routerPayer]);
            throw err;
        }
    }

    async logSendTransactionError(err, connection, label, tx = null, signers = null) {
        if (err instanceof SendTransactionError) {
            if (Array.isArray(err.logs) && err.logs.length) {
                console.error(`❌ MagicBlock ${label} failed (logs):`, err.logs);
                return;
            }
            try {
                const logs = await err.getLogs(connection);
                console.error(`❌ MagicBlock ${label} failed (logs):`, logs);
                return;
            } catch (logErr) {
                console.error(`❌ MagicBlock ${label} failed; unable to fetch logs:`, logErr?.message || logErr);
            }
            if (tx && Array.isArray(signers) && signers.length) {
                await this.simulateAndLog(tx, signers, connection, label);
            }
        } else {
            console.error(`❌ MagicBlock ${label} failed:`, err?.message || err);
            if (tx && Array.isArray(signers) && signers.length) {
                await this.simulateAndLog(tx, signers, connection, label);
            }
        }
    }

    async simulateAndLog(tx, signers, connection, label) {
        try {
            if (!tx.recentBlockhash) {
                const blockhash = await connection.getLatestBlockhash();
                tx.recentBlockhash = blockhash.blockhash;
                tx.lastValidBlockHeight = blockhash.lastValidBlockHeight;
            }
            tx.sign(...signers);
            const sim = await connection.simulateTransaction(tx, { sigVerify: false });
            if (sim?.value?.logs?.length) {
                console.error(`❌ MagicBlock ${label} simulate logs:`, sim.value.logs);
            } else if (sim?.value?.err) {
                console.error(`❌ MagicBlock ${label} simulate error:`, sim.value.err);
            }
        } catch (simErr) {
            console.error(`❌ MagicBlock ${label} simulate failed:`, simErr?.message || simErr);
        }
    }
}

module.exports = MagicblockERService;
